// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const mocks = vi.hoisted(() => ({
  api: {
    getChatHistory: vi.fn(),
    getTaskQueue: vi.fn(),
    taskStop: vi.fn(),
    onTaskEvent: vi.fn(),
    onChatSticker: vi.fn(),
    onChatMessage: vi.fn()
  },
  live: null as null | ((message: any) => void)
}))

vi.mock('../../../console/src/api', () => ({ api: mocks.api }))

import Chat from '../../../console/src/pages/Chat'

beforeEach(() => {
  mocks.api.getChatHistory.mockReset()
  mocks.api.getTaskQueue.mockReset()
  mocks.api.taskStop.mockReset()
  mocks.api.onTaskEvent.mockReset()
  mocks.api.onChatSticker.mockReset()
  mocks.api.onChatMessage.mockReset()
  mocks.live = null
  mocks.api.getChatHistory.mockResolvedValue({ ok: true, items: [], pending: false })
  mocks.api.getTaskQueue.mockResolvedValue({ ok: true, running: null, queued: [] })
  mocks.api.onChatMessage.mockImplementation((cb: (message: any) => void) => {
    mocks.live = cb
  })
  Element.prototype.scrollIntoView = vi.fn()
  localStorage.setItem('feiyu.showModelDebugDetails', '1')
})

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('Chat live messages from bubbles and voice', () => {
  it('shows the pending question inline with only a cancel button on the task card', async () => {
    mocks.api.getTaskQueue.mockResolvedValue({
      ok: true,
      running: { owner: 'task' },
      queued: [],
      pendingQuestion: { taskId: 'task-1', question: '要在记事本里写什么呢？' }
    })
    const { container } = render(createElement(Chat, { active: true }))

    expect(await screen.findByText('任务在等你的回答')).toBeTruthy()
    const card = container.querySelector('.task-answer')
    expect(card?.textContent).toContain('要在记事本里写什么呢？')
    expect(card?.querySelector('textarea')).toBeNull()
    expect(screen.queryByRole('button', { name: '展开' })).toBeNull()
    expect(screen.queryByRole('button', { name: '收起' })).toBeNull()
    expect(screen.getByRole('button', { name: '取消' })).toBeTruthy()
  })

  it('appends the user message and assistant reply with model details and sources', async () => {
    render(createElement(Chat, { active: true }))
    await screen.findByText('在呢，想聊什么？也可以让我记点事、看看屏幕。')
    await waitFor(() => expect(mocks.api.onChatMessage).toHaveBeenCalled())

    const result = {
      ok: true,
      name: '测试模型',
      modelId: 'mock',
      model: 'mock-model',
      content: '气泡里发来的模型回复',
      debug: {
        calls: [{ stage: 'chat-reply', completionTokens: 5, latencyMs: 100 }]
      },
      knowledgeRefs: [{ docId: 'doc-1', title: '测试知识', version: 1 }],
      webRefs: []
    }

    act(() => {
      mocks.live?.({ type: 'user', content: '气泡里发来的问题' })
      mocks.live?.({ type: 'assistant', result })
    })

    expect(await screen.findByText('气泡里发来的问题')).toBeTruthy()
    expect(await screen.findByText('气泡里发来的模型回复')).toBeTruthy()
    expect(screen.getByText('测试模型 · mock-model · 100 ms · 50.0 tok/s · 回复 5 tok')).toBeTruthy()
    expect(screen.getByText(/模型调用 1 次/)).toBeTruthy()
    expect(screen.getByText(/测试知识/)).toBeTruthy()
  })

  it('does not render an empty assistant message', async () => {
    render(createElement(Chat, { active: true }))
    await screen.findByText('在呢，想聊什么？也可以让我记点事、看看屏幕。')
    await waitFor(() => expect(mocks.api.onChatMessage).toHaveBeenCalled())

    act(() => {
      mocks.live?.({ type: 'assistant', result: { ok: true, content: '' } })
    })

    expect(screen.queryByText(/模型调用 1 次/)).toBeNull()
  })

  it('shows the intent judgment under the user message and not under the reply', async () => {
    render(createElement(Chat, { active: true }))
    await screen.findByText('在呢，想聊什么？也可以让我记点事、看看屏幕。')
    await waitFor(() => expect(mocks.api.onChatMessage).toHaveBeenCalled())

    const intentCall = {
      stage: 'chat-intent',
      modelLabel: '百炼 Token Plan · deepseek-v4.1-flash-1214',
      model: 'deepseek-v4.1-flash-1214',
      messages: [{ role: 'user', content: '意图判断测试用户消息' }],
      response: { content: 'chat' },
      completionTokens: 93,
      latencyMs: 1711
    }
    const replyCall = {
      stage: 'chat-reply',
      messages: [{ role: 'user', content: '意图判断测试用户消息' }],
      response: { content: '意图判断测试回复' },
      completionTokens: 5,
      latencyMs: 100
    }

    act(() => {
      mocks.live?.({ type: 'user', content: '意图判断测试用户消息' })
      mocks.live?.({
        type: 'intent',
        content: '意图判断测试用户消息',
        debug: { calls: [intentCall] }
      })
    })
    expect(await screen.findByText('意图判断测试用户消息')).toBeTruthy()
    expect(await screen.findByText('意图判断')).toBeTruthy()
    expect(
      screen.getByText(
        '百炼 Token Plan · deepseek-v4.1-flash-1214 · deepseek-v4.1-flash-1214 · 1711 ms · 54.4 tok/s · 回复 93 tok'
      )
    ).toBeTruthy()

    act(() => {
      mocks.live?.({
        type: 'assistant',
        result: {
          ok: true,
          name: '测试模型',
          modelId: 'mock',
          model: 'mock-model',
          content: '意图判断测试回复',
          debug: { calls: [intentCall, replyCall] }
        }
      })
    })

    expect(await screen.findByText('意图判断测试回复')).toBeTruthy()
    expect(screen.getAllByText('意图判断')).toHaveLength(1)
    expect(screen.getByText('聊天回复')).toBeTruthy()
    expect(
      screen.getByText('测试模型 · mock-model · 100 ms · 50.0 tok/s · 回复 5 tok')
    ).toBeTruthy()
  })

  it('hides model meta and the hover hint when call details are off', async () => {
    localStorage.setItem('feiyu.showModelDebugDetails', '0')
    render(createElement(Chat, { active: true }))
    await screen.findByText('在呢，想聊什么？也可以让我记点事、看看屏幕。')
    await waitFor(() => expect(mocks.api.onChatMessage).toHaveBeenCalled())

    const intentCall = {
      stage: 'chat-intent',
      modelLabel: '测试模型',
      model: 'mock-model',
      completionTokens: 10,
      latencyMs: 100
    }
    const replyCall = {
      stage: 'chat-reply',
      completionTokens: 5,
      latencyMs: 100
    }
    act(() => {
      mocks.live?.({ type: 'user', content: '问一下' })
      mocks.live?.({ type: 'intent', content: '问一下', debug: { calls: [intentCall] } })
      mocks.live?.({
        type: 'assistant',
        result: {
          ok: true,
          name: '测试模型',
          modelId: 'mock',
          model: 'mock-model',
          content: '回复',
          debug: { calls: [intentCall, replyCall] }
        }
      })
    })

    expect(await screen.findByText('回复')).toBeTruthy()
    expect(document.querySelectorAll('.chat-meta')).toHaveLength(0)
    expect(screen.queryByText('显示消息详情')).toBeNull()
  })

  it('shows content sources only when message details are on', async () => {
    localStorage.setItem('feiyu.showModelDebugDetails', '0')
    render(createElement(Chat, { active: true }))
    await screen.findByText('在呢，想聊什么？也可以让我记点事、看看屏幕。')
    await waitFor(() => expect(mocks.api.onChatMessage).toHaveBeenCalled())

    act(() => {
      mocks.live?.({
        type: 'assistant',
        result: {
          ok: true,
          name: '测试模型',
          modelId: 'mock',
          content: '带来源的回复',
          knowledgeRefs: [{ docId: 'doc-1', title: '测试知识', version: 1 }],
          webRefs: []
        }
      })
    })

    expect(await screen.findByText('带来源的回复')).toBeTruthy()
    expect(screen.queryByText('内容来源（1）')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('switch', { name: '显示消息详情' }))
    expect(await screen.findByText('内容来源（1）')).toBeTruthy()
    expect(screen.getByText(/测试知识/)).toBeTruthy()
  })
})
