// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const mocks = vi.hoisted(() => ({
  api: {
    getChatHistory: vi.fn(),
    getTaskQueue: vi.fn(),
    onTaskEvent: vi.fn(),
    onChatSticker: vi.fn(),
    onChatMessage: vi.fn(),
    getPrompts: vi.fn(),
    setChatSpeakReply: vi.fn(),
    getVoiceState: vi.fn(),
    onVoiceState: vi.fn(),
    voiceCancel: vi.fn(async () => ({ ok: true })),
    voiceStart: vi.fn(async () => ({ ok: false, error: 'mock' })),
    voiceChunk: vi.fn(),
    voiceEnd: vi.fn(async () => ({ ok: false, error: 'mock' })),
    saveVoiceMessage: vi.fn(),
    getVoiceMessage: vi.fn()
  }
}))

vi.mock('../../../console/src/api', () => ({ api: mocks.api }))

import Chat from '../../../console/src/pages/Chat'

beforeEach(() => {
  for (const value of Object.values(mocks.api)) {
    if (typeof value === 'function') (value as any).mockReset?.()
  }
  mocks.api.getChatHistory.mockResolvedValue({ ok: true, items: [], pending: false })
  mocks.api.getTaskQueue.mockResolvedValue({ ok: true, running: null, queued: [] })
  mocks.api.getVoiceState.mockResolvedValue({ state: 'idle', ttsPlaying: false, modelReady: true })
  mocks.api.onVoiceState.mockReturnValue(() => {})
  mocks.api.getPrompts.mockResolvedValue({
    ok: true,
    prompts: {
      intent: '',
      chat: '',
      task: '',
      cua: '',
      memory: '',
      daily: '',
      monologue: '',
      interaction: '',
      sticker: '',
      research: ''
    },
    defaults: {
      intent: '',
      chat: '',
      task: '',
      cua: '',
      memory: '',
      daily: '',
      monologue: '',
      interaction: '',
      sticker: '',
      research: ''
    }
  })
  Element.prototype.scrollIntoView = vi.fn()
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

async function renderChat() {
  render(createElement(Chat, { active: true, personaName: '王久灵' }))
  await screen.findByText('在呢，想聊什么？也可以让我记点事、看看屏幕。')
}

describe('Chat layout and menus', () => {
  it('shows the persona title and puts chat options inside the three-dot menu', async () => {
    await renderChat()
    expect(screen.getByText('王久灵')).toBeTruthy()
    expect(screen.queryByText('显示模型调用详情')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    expect(screen.getByText('显示模型调用详情')).toBeTruthy()
    expect(screen.getByText('朗读回复')).toBeTruthy()
    expect(screen.getByText('聊天记录只保存在本机；让桌宠动手前会先征求你的同意。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '清空显示' })).toBeNull()

    const debugToggle = screen.getByRole('switch', { name: '显示模型调用详情' })
    fireEvent.click(debugToggle)
    expect((debugToggle as HTMLInputElement).checked).toBe(true)
    expect(localStorage.getItem('feiyu.showModelDebugDetails')).toBe('1')

    fireEvent.mouseDown(document.body)
    await waitFor(() => expect(screen.queryByText('显示模型调用详情')).toBeNull())
  })

  it('toggles the three-dot panel and keeps it open while changing options', async () => {
    await renderChat()
    const more = screen.getByRole('button', { name: '更多' })
    fireEvent.click(more)
    expect(screen.getByText('显示模型调用详情')).toBeTruthy()
    fireEvent.click(more)
    expect(screen.queryByText('显示模型调用详情')).toBeNull()

    fireEvent.click(more)
    const speakToggle = screen.getByRole('switch', { name: '朗读回复' })
    fireEvent.click(speakToggle)
    expect(mocks.api.setChatSpeakReply).toHaveBeenCalledWith(true)
    expect(screen.getByText('显示模型调用详情')).toBeTruthy()
  })

  it('opens the prompt editor and the chat history panel', async () => {
    mocks.api.getChatHistory.mockImplementation(async (options: any) => {
      if (!options || typeof options !== 'object') return { ok: true, items: [], pending: false }
      return {
        ok: true,
        items: [
          { id: 2, role: 'assistant', content: '主动说话测试', createdAt: 2000 },
          { id: 1, role: 'user', content: '（戳了戳你）', createdAt: 1000 }
        ],
        hasMore: false,
        pending: false
      }
    })
    await renderChat()

    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /编辑提示词/ }))
    expect(await screen.findByRole('dialog', { name: '编辑提示词' })).toBeTruthy()
    expect(screen.getByText('显示模型调用详情')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑提示词' })).toBeNull())
    expect(screen.getByText('显示模型调用详情')).toBeTruthy()
    fireEvent.mouseDown(document.body)
    await waitFor(() => expect(screen.queryByText('显示模型调用详情')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: '聊天记录' }))
    const dialog = await screen.findByRole('dialog', { name: '聊天记录' })
    expect(dialog.textContent).toContain('与“王久灵”的聊天记录')
    expect(dialog.textContent).toContain('主动说话测试')
    expect(dialog.textContent).toContain('（戳了戳你）')
    expect(dialog.textContent?.indexOf('主动说话测试')).toBeLessThan(
      dialog.textContent?.indexOf('（戳了戳你）') ?? -1
    )
    expect(mocks.api.getChatHistory).toHaveBeenCalledWith({ limit: 30, query: '' })
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '聊天记录' })).toBeNull())
  })

  it('loads older chat history when scrolling down and searches the full local history', async () => {
    mocks.api.getChatHistory.mockImplementation(async (options: any) => {
      if (!options || typeof options !== 'object') return { ok: true, items: [], pending: false }
      if (options.query) {
        return {
          ok: true,
          items: [{ id: 9, role: 'user', content: '今天天气不错', createdAt: 9000 }],
          hasMore: false,
          pending: false
        }
      }
      if (options.beforeId) {
        return {
          ok: true,
          items: [{ id: 7, role: 'assistant', content: '更早的聊天', createdAt: 7000 }],
          hasMore: false,
          pending: false
        }
      }
      return {
        ok: true,
        items: [
          { id: 9, role: 'user', content: '最新一条', createdAt: 9000 },
          { id: 8, role: 'assistant', content: '上一条', createdAt: 8000 }
        ],
        hasMore: true,
        pending: false
      }
    })
    await renderChat()
    fireEvent.click(screen.getByRole('button', { name: '聊天记录' }))
    const dialog = await screen.findByRole('dialog', { name: '聊天记录' })
    await screen.findByText('最新一条')
    const list = dialog.querySelector('.chat-history-list') as HTMLElement
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 1000 })
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 400 })
    Object.defineProperty(list, 'scrollTop', { configurable: true, writable: true, value: 600 })
    fireEvent.scroll(list)
    expect(await screen.findByText('更早的聊天')).toBeTruthy()
    expect(mocks.api.getChatHistory).toHaveBeenCalledWith({
      limit: 30,
      beforeId: 8,
      query: ''
    })

    const search = screen.getByLabelText('搜索聊天记录') as HTMLInputElement
    fireEvent.change(search, { target: { value: '天气' } })
    expect(await screen.findByText('今天天气不错')).toBeTruthy()
    expect(mocks.api.getChatHistory).toHaveBeenCalledWith({ limit: 30, query: '天气' })
    expect(screen.queryByText('更早的聊天')).toBeNull()
  })

  it('opens the call menu with future voice and video call entries', async () => {
    await renderChat()
    fireEvent.click(screen.getByRole('button', { name: '语音通话和视频通话' }))
    expect(screen.getByRole('menuitem', { name: /语音通话/ })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /视频通话/ })).toBeTruthy()
    fireEvent.mouseDown(document.body)
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: /语音通话/ })).toBeNull())
  })

  it('keeps the text input on its own row with both voice actions in the toolbar', async () => {
    await renderChat()
    expect(document.querySelector('.chat-composer-input')).toBeTruthy()
    expect(document.querySelector('.chat-composer-toolbar')).toBeTruthy()
    expect(screen.getByRole('button', { name: '开始语音输入' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '发送语音' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '发送' })).toBeTruthy()
  })
})
