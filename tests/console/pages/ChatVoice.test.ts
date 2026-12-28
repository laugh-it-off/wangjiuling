// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const mocks = vi.hoisted(() => ({
  api: {
    getChatHistory: vi.fn(),
    getTaskQueue: vi.fn(),
    onTaskEvent: vi.fn(),
    onChatSticker: vi.fn(),
    onChatMessage: vi.fn(),
    voiceStart: vi.fn(),
    voiceChunk: vi.fn(),
    voiceEnd: vi.fn(),
    voiceCancel: vi.fn(),
    saveVoiceMessage: vi.fn(),
    getVoiceMessage: vi.fn(),
    getVoiceState: vi.fn(),
    onVoiceState: vi.fn(),
    onVoicePartial: vi.fn(),
    chatSend: vi.fn(),
    speak: vi.fn(),
    stopSpeak: vi.fn(),
    setChatSpeakReply: vi.fn()
  },
  startVoiceCapture: vi.fn(),
  voiceListeners: [] as Array<(state: any) => void>,
  voicePartialListeners: [] as Array<(text: string) => void>,
  onChunk: null as null | ((chunk: Int16Array) => void),
  captureStop: vi.fn()
}))

vi.mock('../../../console/src/api', () => ({ api: mocks.api }))
vi.mock('../../../console/src/lib/voice-capture', () => ({ startVoiceCapture: mocks.startVoiceCapture }))

import Chat from '../../../console/src/pages/Chat'

function voicedChunk() {
  return new Int16Array(1600).fill(2000)
}

function silentChunk() {
  return new Int16Array(1600)
}

beforeEach(() => {
  for (const value of Object.values(mocks.api)) {
    if (typeof value === 'function') (value as any).mockReset?.()
  }
  mocks.startVoiceCapture.mockReset()
  mocks.captureStop.mockReset()
  mocks.voiceListeners = []
  mocks.voicePartialListeners = []
  mocks.onChunk = null
  mocks.api.getChatHistory.mockResolvedValue({ ok: true, items: [], pending: false })
  mocks.api.getTaskQueue.mockResolvedValue({ ok: true, running: null, queued: [] })
  mocks.api.getVoiceState.mockResolvedValue({ state: 'idle', ttsPlaying: false, modelReady: true })
  mocks.api.onVoiceState.mockImplementation((cb: (state: any) => void) => {
    mocks.voiceListeners.push(cb)
    return () => {
      const index = mocks.voiceListeners.indexOf(cb)
      if (index >= 0) mocks.voiceListeners.splice(index, 1)
    }
  })
  mocks.api.onVoicePartial.mockImplementation((cb: (text: string) => void) => {
    mocks.voicePartialListeners.push(cb)
    return () => {
      const index = mocks.voicePartialListeners.indexOf(cb)
      if (index >= 0) mocks.voicePartialListeners.splice(index, 1)
    }
  })
  mocks.api.voiceStart.mockResolvedValue({ ok: true })
  mocks.api.voiceEnd.mockResolvedValue({ ok: true, text: '你好' })
  mocks.api.voiceCancel.mockResolvedValue({ ok: true })
  mocks.api.saveVoiceMessage.mockResolvedValue({
    ok: true,
    audio: {
      id: '11111111-1111-4111-8111-111111111111',
      mime: 'audio/wav',
      durationMs: 100
    }
  })
  mocks.api.getVoiceMessage.mockResolvedValue({ ok: false, error: 'mock' })
  mocks.startVoiceCapture.mockImplementation(async ({ onChunk }: { onChunk: (c: Int16Array) => void }) => {
    mocks.onChunk = onChunk
    return { stop: mocks.captureStop }
  })
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.setPointerCapture = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function renderChat() {
  const view = render(createElement(Chat, { active: true }))
  await screen.findByText('在呢，想聊什么？也可以让我记点事、看看屏幕。')
  return view
}

function voiceButton() {
  return screen.getByRole('button', { name: /开始语音输入|停止录音并转写|正在打开麦克风|正在转写/ })
}

function toastText() {
  return document.querySelector('.toast')?.textContent || ''
}

function emitVoiceState(state: any) {
  act(() => {
    for (const listener of [...mocks.voiceListeners]) listener(state)
  })
}

function emitVoicePartial(text: string) {
  act(() => {
    for (const listener of [...mocks.voicePartialListeners]) listener(text)
  })
}

describe('Chat voice input', () => {
  it('toggles recording with a click, appends the transcript, and never auto-sends', async () => {
    await renderChat()
    const button = voiceButton()
    expect(button.getAttribute('aria-label')).toBe('开始语音输入')
    expect(button.textContent).toBe('')
    expect(button.querySelector('svg')).toBeTruthy()

    fireEvent.click(button)
    await waitFor(() => expect(mocks.api.voiceStart).toHaveBeenCalled())
    await waitFor(() => expect(button.getAttribute('aria-label')).toBe('停止录音并转写'))
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.classList.contains('recording')).toBe(true)
    expect(document.querySelector('.chat-voice-bar')).toBeNull()

    fireEvent.click(button)
    await waitFor(() => expect(mocks.api.voiceEnd).toHaveBeenCalled())
    await waitFor(() => expect(button.getAttribute('aria-label')).toBe('开始语音输入'))
    const textarea = document.querySelector('textarea') as HTMLTextAreaElement
    expect(textarea.value).toBe('你好')
    expect(textarea.disabled).toBe(false)
    expect(mocks.api.chatSend).not.toHaveBeenCalled()
    expect(screen.queryByText(/已转写/)).toBeNull()
    expect(toastText()).toBe('')
    expect(button.classList.contains('recording')).toBe(false)
  })

  it('shows live partial text while recording and replaces it with the final result', async () => {
    mocks.api.voiceEnd.mockResolvedValue({ ok: true, text: '你好世界' })
    await renderChat()
    const button = voiceButton()
    fireEvent.click(button)
    await waitFor(() => expect(button.getAttribute('aria-label')).toBe('停止录音并转写'))
    expect(mocks.api.voiceStart).toHaveBeenCalledWith({ partial: true })

    emitVoicePartial('你好')
    const textarea = document.querySelector('textarea') as HTMLTextAreaElement
    await waitFor(() => expect(textarea.value).toBe('你好'))
    expect(textarea.readOnly).toBe(true)

    fireEvent.click(button)
    await waitFor(() => expect(textarea.value).toBe('你好世界'))
    expect(textarea.readOnly).toBe(false)
    expect(mocks.api.chatSend).not.toHaveBeenCalled()
  })

  it('appends to existing text without overwriting it', async () => {
    await renderChat()
    const textarea = document.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '已有内容' } })
    mocks.api.voiceEnd.mockResolvedValue({ ok: true, text: '后面说的' })
    fireEvent.click(voiceButton())
    await waitFor(() => expect(voiceButton().getAttribute('aria-label')).toBe('停止录音并转写'))
    fireEvent.click(voiceButton())
    await waitFor(() => expect(textarea.value).toBe('已有内容后面说的'))
    expect(mocks.api.chatSend).not.toHaveBeenCalled()
  })

  it('keeps recording through silence until the microphone icon is clicked again', async () => {
    await renderChat()
    const button = voiceButton()
    fireEvent.click(button)
    await waitFor(() => expect(button.getAttribute('aria-label')).toBe('停止录音并转写'))
    act(() => {
      mocks.onChunk?.(voicedChunk())
      for (let i = 0; i < 20; i++) mocks.onChunk?.(silentChunk())
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.api.voiceEnd).not.toHaveBeenCalled()
    expect(button.getAttribute('aria-label')).toBe('停止录音并转写')

    fireEvent.click(button)
    await waitFor(() => expect(mocks.api.voiceEnd).toHaveBeenCalled())
    await waitFor(() => expect(mocks.api.voiceChunk).toHaveBeenCalled())
    await waitFor(() => expect(button.getAttribute('aria-label')).toBe('开始语音输入'))
  })

  it('keeps the talk button available while TTS is playing and interrupts on press', async () => {
    mocks.api.getVoiceState.mockResolvedValue({ state: 'idle', ttsPlaying: true, modelReady: true })
    await renderChat()
    const button = voiceButton() as HTMLButtonElement
    await waitFor(() => expect(button.disabled).toBe(false))
    expect(button.getAttribute('aria-label')).toBe('开始语音输入')
    expect(button.getAttribute('data-tooltip')).toBe('语音输入文字')
    expect(button.title).toBe('')

    fireEvent.click(button)
    await waitFor(() => expect(mocks.api.stopSpeak).toHaveBeenCalled())
    await waitFor(() => expect(mocks.api.voiceStart).toHaveBeenCalled())
  })

  it('records and sends a real voice message from the right-hand button', async () => {
    mocks.api.chatSend.mockResolvedValue({
      ok: true,
      content: '收到语音',
      name: '测试模型',
      modelId: 'mock'
    })
    await renderChat()
    const sendVoice = screen.getByRole('button', { name: '发送语音' }) as HTMLButtonElement
    expect(sendVoice.getAttribute('data-tooltip')).toBe('发语音')
    expect(sendVoice.title).toBe('')
    fireEvent.click(sendVoice)
    await waitFor(() => expect(mocks.api.voiceStart).toHaveBeenCalled())
    expect(mocks.api.voiceStart).toHaveBeenLastCalledWith({ partial: false })
    const bar = await screen.findByRole('group', { name: '语音消息录音' })
    expect(document.querySelector('textarea')).toBeTruthy()
    expect(screen.getByRole('button', { name: '开始语音输入' })).toBeTruthy()

    act(() => {
      mocks.onChunk?.(voicedChunk())
    })
    fireEvent.click(within(bar).getByRole('button', { name: '发送' }))
    await waitFor(() => expect(mocks.api.voiceEnd).toHaveBeenCalled())
    await waitFor(() => expect(mocks.api.saveVoiceMessage).toHaveBeenCalled())
    await waitFor(() => expect(mocks.api.chatSend).toHaveBeenCalled())

    const history = mocks.api.chatSend.mock.calls.at(-1)?.[0] as any[]
    const last = history?.[history.length - 1]
    expect(last).toMatchObject({ role: 'user', content: '你好' })
    expect(last.audio).toMatchObject({
      id: '11111111-1111-4111-8111-111111111111',
      mime: 'audio/wav',
      durationMs: 100
    })
    await waitFor(() => expect(document.querySelector('.chat-voice-bubble')).toBeTruthy())
    expect(await screen.findByText('收到语音')).toBeTruthy()
  })

  it('can convert a voice recording to text without sending a voice message', async () => {
    mocks.api.voiceEnd.mockResolvedValue({ ok: true, text: '转成文字' })
    await renderChat()
    fireEvent.click(screen.getByRole('button', { name: '发送语音' }))
    await waitFor(() => expect(mocks.api.voiceStart).toHaveBeenCalled())
    const bar = await screen.findByRole('group', { name: '语音消息录音' })
    act(() => {
      mocks.onChunk?.(voicedChunk())
    })
    fireEvent.click(within(bar).getByRole('button', { name: '转文字' }))
    await waitFor(() => expect(mocks.api.voiceEnd).toHaveBeenCalled())
    await waitFor(() =>
      expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toBe('转成文字')
    )
    expect(mocks.api.saveVoiceMessage).not.toHaveBeenCalled()
    expect(mocks.api.chatSend).not.toHaveBeenCalled()
  })

  it('cancels a voice message from the recording bar', async () => {
    await renderChat()
    fireEvent.click(screen.getByRole('button', { name: '发送语音' }))
    await waitFor(() => expect(mocks.api.voiceStart).toHaveBeenCalled())
    const bar = await screen.findByRole('group', { name: '语音消息录音' })
    fireEvent.click(within(bar).getByRole('button', { name: '取消录音' }))
    await waitFor(() => expect(mocks.api.voiceCancel).toHaveBeenCalled())
    expect(mocks.api.voiceEnd).not.toHaveBeenCalled()
    expect(mocks.api.saveVoiceMessage).not.toHaveBeenCalled()
    await waitFor(() => expect(document.querySelector('textarea')).toBeTruthy())
  })

  it('ignores a transient idle broadcast caused by interrupting TTS', async () => {
    mocks.api.getVoiceState.mockResolvedValue({ state: 'idle', ttsPlaying: true, modelReady: true })
    await renderChat()
    fireEvent.click(voiceButton())
    await waitFor(() => expect(voiceButton().getAttribute('aria-label')).toBe('停止录音并转写'))

    emitVoiceState({ state: 'idle', ttsPlaying: false, modelReady: true })

    expect(voiceButton().getAttribute('aria-label')).toBe('停止录音并转写')
    expect(toastText()).toBe('')
    expect(document.querySelector('.chat-voice-bar')).toBeNull()
  })

  it('still stops locally when the main process cancels an established recording', async () => {
    await renderChat()
    fireEvent.click(voiceButton())
    await waitFor(() => expect(voiceButton().getAttribute('aria-label')).toBe('停止录音并转写'))
    emitVoiceState({ state: 'recording', ttsPlaying: false, modelReady: true })
    expect(voiceButton().getAttribute('aria-label')).toBe('停止录音并转写')

    emitVoiceState({
        state: 'idle',
        ttsPlaying: false,
        modelReady: true,
        error: '录音超过 60 秒，已停止'
    })
    await waitFor(() => expect(voiceButton().getAttribute('aria-label')).toBe('开始语音输入'))
    await waitFor(() => expect(toastText()).toContain('录音超过 60 秒'))
    expect(mocks.captureStop).toHaveBeenCalled()
  })

  it('shows the recognition error and keeps the typing entry available', async () => {
    mocks.api.voiceEnd.mockResolvedValue({ ok: false, error: '语音识别超时，请重试' })
    await renderChat()
    fireEvent.click(voiceButton())
    await waitFor(() => expect(voiceButton().getAttribute('aria-label')).toBe('停止录音并转写'))
    fireEvent.click(voiceButton())
    await waitFor(() => expect(toastText()).toContain('语音识别超时'))
    const textarea = document.querySelector('textarea') as HTMLTextAreaElement
    expect(textarea.disabled).toBe(false)
    expect(textarea.value).toBe('')
    expect((voiceButton() as HTMLButtonElement).disabled).toBe(false)
  })

  it('cancels an active recording and releases the capture', async () => {
    await renderChat()
    fireEvent.click(voiceButton())
    await waitFor(() => expect(voiceButton().getAttribute('aria-label')).toBe('停止录音并转写'))
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(mocks.api.voiceCancel).toHaveBeenCalled())
    expect(mocks.captureStop).toHaveBeenCalled()
    await waitFor(() => expect(voiceButton().getAttribute('aria-label')).toBe('开始语音输入'))
    expect(mocks.api.voiceEnd).not.toHaveBeenCalled()
  })

  it('disables voice input when the local model is missing', async () => {
    mocks.api.getVoiceState.mockResolvedValue({ state: 'idle', ttsPlaying: false, modelReady: false })
    await renderChat()
    await waitFor(() => expect((voiceButton() as HTMLButtonElement).disabled).toBe(true))
    await waitFor(() => expect(toastText()).toContain('本地语音识别模型未安装'))
  })

  it('shows microphone permission errors and allows typing', async () => {
    mocks.startVoiceCapture.mockRejectedValue(
      Object.assign(new Error('denied'), { name: 'NotAllowedError' })
    )
    await renderChat()
    fireEvent.click(voiceButton())
    await waitFor(() => expect(toastText()).toContain('权限被拒绝'))
    expect(mocks.api.voiceStart).not.toHaveBeenCalled()
    expect(document.querySelector('textarea')).toBeTruthy()
  })
})
