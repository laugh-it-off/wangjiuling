import { describe, expect, it, vi } from 'vitest'
import {
  AGENT_ASK_USER_TOOL,
  AGENT_FINISH_TOOL,
  createAgentKernel,
  looksLikeAgentFailure,
  looksLikeUserQuestion
} from '../app/core/agent-kernel.mjs'

const directTools = [
  {
    name: 'file_write',
    label: '写入文件',
    description: '写文件',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content']
    }
  },
  {
    name: 'file_read',
    label: '读取文件',
    description: '读文件',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path']
    }
  }
]

const initialMessages = [
  { role: 'system', content: '你是受控 Agent 内核的测试任务模式。' },
  { role: 'user', content: '写入文件' }
]

function call(id: string, name: string, args: any = {}) {
  return { id, name, argsText: JSON.stringify(args) }
}

function modelResponse(toolCalls: any[] = [], content = '', usage: any = null) {
  return { content, toolCalls, usage, modelId: 'test-model', latencyMs: 10 }
}

describe('agent kernel', () => {
  it('recognizes unpunctuated questions but not plain failure text', () => {
    expect(
      looksLikeUserQuestion('记事本打开了，里面好像有点原来的内容哦\n\n主人想让我写点啥呀，说给我听嘛')
    ).toBe(true)
    expect(
      looksLikeUserQuestion('那要写点啥呀，主人说具体内容，我照着写，不敢乱编')
    ).toBe(true)
    expect(looksLikeUserQuestion('请告诉我要写什么')).toBe(true)
    expect(looksLikeUserQuestion('我做完了')).toBe(false)
    expect(looksLikeUserQuestion('文件打不开呀')).toBe(false)
  })

  it('recognizes explicit inability text but not ordinary completion text', () => {
    expect(looksLikeAgentFailure('无法读取这个文件')).toBe(true)
    expect(looksLikeAgentFailure('任务没有完成，找不到目标窗口')).toBe(true)
    expect(looksLikeAgentFailure('已写入完成，没有失败')).toBe(false)
    expect(looksLikeAgentFailure('前两行是：第一行：A，第二行：B')).toBe(false)
  })

  it('executes direct tools and accepts agent_finish only after verification', async () => {
    const responses = [
      modelResponse([call('c1', 'file_write', { path: 'E:\\x.txt', content: 'ok' })], '', {
        prompt_tokens: 100,
        completion_tokens: 20,
        total_tokens: 120
      }),
      modelResponse([call('c2', 'agent_finish', { summary: '文件已写入并核对' })], '', {
        prompt_tokens: 150,
        completion_tokens: 15,
        total_tokens: 165
      })
    ]
    const callModel = vi.fn(async (_messages: any[], _options: any) => responses.shift())
    const executeTool = vi.fn(async () => ({ ok: true, content: '写入成功' }))
    const verifyFinish = vi.fn(async () => ({ ok: true }))
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool,
      verifyFinish
    })
    const result = await kernel.run()
    expect(result.ok).toBe(true)
    expect(result.status).toBe('completed')
    expect(result.finalMessage).toBe('文件已写入并核对')
    expect(result.finishVerified).toBe(true)
    expect(result.modelCalls).toBe(2)
    expect(result.toolCalls).toBe(1)
    expect(result.usage.total_tokens).toBe(285)
    expect(executeTool).toHaveBeenCalledTimes(1)
    expect(executeTool).toHaveBeenCalledWith(
      'file_write',
      { path: 'E:\\x.txt', content: 'ok' },
      expect.objectContaining({ callId: 'c1', round: 1 })
    )
    expect(verifyFinish).toHaveBeenCalledTimes(1)
    expect(verifyFinish).toHaveBeenCalledWith(expect.objectContaining({ summary: '文件已写入并核对' }))
    expect(callModel.mock.calls[0][1].tools.some((t: any) => t.function.name === 'agent_finish')).toBe(true)
    const secondCallMessages = callModel.mock.calls[1][0]
    expect(secondCallMessages.some((m: any) => m.role === 'assistant' && m.toolCalls?.[0]?.name === 'file_write')).toBe(true)
    expect(secondCallMessages.some((m: any) => m.role === 'tool' && m.name === 'file_write' && m.content === '写入成功')).toBe(true)
  })

  it('does not treat plain text as success when agent_finish is required', async () => {
    const callModel = vi.fn(async () => modelResponse([], '我做完了'))
    const executeTool = vi.fn()
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool
    })
    const result = await kernel.run()
    expect(result.ok).toBe(false)
    expect(result.status).toBe('failed')
    expect(result.error).toContain('agent_finish')
    expect(result.finalMessage).toBe('我做完了')
    expect(executeTool).not.toHaveBeenCalled()
  })

  it('accepts a plain-text final answer only after a successful tool and still verifies it', async () => {
    const responses = [
      modelResponse([call('c1', 'file_read', { path: 'E:\\x.txt' })], ''),
      modelResponse([], '前两行是这个：\n第一行：A\n第二行：B')
    ]
    const callModel = vi.fn(async () => responses.shift())
    const executeTool = vi.fn(async () => ({ ok: true, content: '第一行：A\n第二行：B' }))
    const verifyFinish = vi.fn(async () => ({ ok: true }))
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool,
      verifyFinish
    })
    const result = await kernel.run()
    expect(result.ok).toBe(true)
    expect(result.status).toBe('completed')
    expect(result.finishSummary).toContain('第一行：A')
    expect(result.finishVerified).toBe(true)
    expect(result.finishViaText).toBe(true)
    expect(result.modelCalls).toBe(2)
    expect(verifyFinish).toHaveBeenCalledTimes(1)
  })

  it('does not accept an inability statement as a plain-text finish', async () => {
    const responses = [
      modelResponse([call('c1', 'file_read', { path: 'E:\\x.txt' })], ''),
      modelResponse([], '无法读取这个文件：目标路径没有权限')
    ]
    const callModel = vi.fn(async () => responses.shift())
    const executeTool = vi.fn(async () => ({ ok: true, content: '' }))
    const verifyFinish = vi.fn(async () => ({ ok: true }))
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool,
      verifyFinish
    })
    const result = await kernel.run()
    expect(result.ok).toBe(false)
    expect(result.status).toBe('failed')
    expect(result.finishViaText).toBeFalsy()
    expect(verifyFinish).not.toHaveBeenCalled()
  })

  it('does not accept plain text completion when the last tool failed', async () => {
    const responses = [
      modelResponse([call('c1', 'file_read', { path: 'E:\\x.txt' })], ''),
      modelResponse([], '前两行是这个：\n第一行：A\n第二行：B')
    ]
    const callModel = vi.fn(async () => responses.shift())
    const executeTool = vi.fn(async () => ({ ok: false, error: '文件不存在' }))
    const verifyFinish = vi.fn(async () => ({ ok: true }))
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool,
      verifyFinish
    })
    const result = await kernel.run()
    expect(result.ok).toBe(false)
    expect(result.status).toBe('failed')
    expect(result.finishViaText).toBeFalsy()
    expect(verifyFinish).not.toHaveBeenCalled()
  })

  it('pauses on a plain-text question and continues after the user answers', async () => {
    const responses = [
      modelResponse([], '你想把这个文件写到哪里？'),
      modelResponse([call('f1', 'agent_finish', { summary: '已按回答处理' })])
    ]
    const callModel = vi.fn(async () => responses.shift())
    const askUser = vi.fn(async () => '写到 E:\\x.txt')
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool: vi.fn(),
      askUser
    })
    const result = await kernel.run()
    expect(result.ok).toBe(true)
    expect(result.status).toBe('completed')
    expect(askUser).toHaveBeenCalledWith('你想把这个文件写到哪里？')
    expect(result.modelCalls).toBe(2)
    const secondCallMessages = callModel.mock.calls[1][0]
    expect(
      secondCallMessages.some(
        (m: any) => m.role === 'assistant' && m.content === '你想把这个文件写到哪里？'
      )
    ).toBe(true)
    expect(
      secondCallMessages.some(
        (m: any) => m.role === 'user' && m.content === '写到 E:\\x.txt'
      )
    ).toBe(true)
  })

  it('pauses through the explicit ask_user tool and keeps waiting until a usable answer', async () => {
    const responses = [
      modelResponse([call('q1', 'ask_user', { question: '要写什么内容？' })]),
      modelResponse([call('q2', 'ask_user', { question: '不急，想好了告诉我。' })]),
      modelResponse([call('q3', 'ask_user', { question: '现在想好了吗？' })]),
      modelResponse([call('t1', 'file_read', { path: 'E:\\x.txt' })]),
      modelResponse([call('f1', 'agent_finish', { summary: '已按回答处理' })])
    ]
    const callModel = vi.fn(async () => responses.shift())
    const askUser = vi
      .fn()
      .mockResolvedValueOnce('等我想想吧')
      .mockResolvedValueOnce('嗯，还没想好')
      .mockResolvedValueOnce('就写 Hello')
    const executeTool = vi.fn(async () => ({ ok: true, content: '文件内容' }))
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool,
      askUser
    })
    const result = await kernel.run()
    expect(result.ok).toBe(true)
    expect(result.toolCalls).toBe(1)
    expect(result.steps.map((s: any) => s.name)).toEqual(['file_read'])
    expect(result.trace.filter((x: any) => x.type === 'question')).toHaveLength(3)
    expect(askUser.mock.calls.map((x: any) => x[0])).toEqual([
      '要写什么内容？',
      '不急，想好了告诉我。',
      '现在想好了吗？'
    ])
    const firstOptions = callModel.mock.calls[0][1]
    expect(firstOptions.tools.some((t: any) => t.function?.name === AGENT_ASK_USER_TOOL.name)).toBe(true)
    const secondMessages = callModel.mock.calls[1][0]
    expect(
      secondMessages.some(
        (m: any) =>
          m.role === 'tool' &&
          m.name === AGENT_ASK_USER_TOOL.name &&
          m.content === '用户回答：等我想想吧'
      )
    ).toBe(true)
  })

  it('rejects ask_user mixed with other tools in the same round', async () => {
    const callModel = vi.fn(async () =>
      modelResponse([
        call('q1', 'ask_user', { question: '要写什么？' }),
        call('t1', 'file_read', { path: 'E:\\x.txt' })
      ])
    )
    const askUser = vi.fn()
    const executeTool = vi.fn()
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool,
      askUser
    })
    const result = await kernel.run()
    expect(result.status).toBe('failed')
    expect(result.error).toContain('必须单独调用')
    expect(askUser).not.toHaveBeenCalled()
    expect(executeTool).not.toHaveBeenCalled()
  })

  it('continues after a failed finish verification', async () => {
    const responses = [
      modelResponse([call('f1', 'agent_finish', { summary: '已完成' })]),
      modelResponse([call('f2', 'agent_finish', { summary: '文件已写入并核对' })])
    ]
    const callModel = vi.fn(async () => responses.shift())
    const verifyFinish = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: '文件不存在' })
      .mockResolvedValueOnce({ ok: true })
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool: vi.fn(),
      verifyFinish
    })
    const result = await kernel.run()
    expect(result.ok).toBe(true)
    expect(result.finalMessage).toBe('文件已写入并核对')
    expect(verifyFinish).toHaveBeenCalledTimes(2)
    expect(result.modelCalls).toBe(2)
    expect(callModel).toHaveBeenCalledTimes(2)
    const secondCallMessages = callModel.mock.calls[1][0]
    expect(
      secondCallMessages.some(
        (m: any) =>
          m.role === 'tool' &&
          m.name === 'agent_finish' &&
          String(m.content).includes('完成校验未通过')
      )
    ).toBe(true)
  })

  it('stops at the model-call budget', async () => {
    const responses = [
      modelResponse([call('t1', 'file_read', { path: 'E:\\x.txt' })]),
      modelResponse([call('f1', 'agent_finish', { summary: '完成' })])
    ]
    const callModel = vi.fn(async () => responses.shift())
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool: vi.fn(async () => ({ ok: true, content: '文件内容' })),
      maxModelCalls: 1
    })
    const result = await kernel.run()
    expect(result.status).toBe('budget')
    expect(result.error).toContain('模型调用预算')
    expect(callModel).toHaveBeenCalledTimes(1)
  })

  it('stops after the current tool when shouldStop becomes true', async () => {
    let stopped = false
    const callModel = vi.fn(async () =>
      modelResponse([call('t1', 'file_read', { path: 'E:\\x.txt' })])
    )
    const executeTool = vi.fn(async () => {
      stopped = true
      return { ok: true, content: '文件内容' }
    })
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool,
      shouldStop: () => stopped
    })
    const result = await kernel.run()
    expect(result.status).toBe('stopped')
    expect(callModel).toHaveBeenCalledTimes(1)
    expect(executeTool).toHaveBeenCalledTimes(1)
  })

  it('runs multiple direct tool calls in one model turn in order', async () => {
    const responses = [
      modelResponse([
        call('t1', 'file_write', { path: 'E:\\x.txt', content: 'x' }),
        call('t2', 'file_read', { path: 'E:\\x.txt' })
      ]),
      modelResponse([call('f1', 'agent_finish', { summary: '写入并读取' })])
    ]
    const callModel = vi.fn(async () => responses.shift())
    const executeTool = vi.fn(async (name: string) => ({ ok: true, content: `${name} ok` }))
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool
    })
    const result = await kernel.run()
    expect(result.ok).toBe(true)
    expect(executeTool.mock.calls.map((x: any) => x[0])).toEqual(['file_write', 'file_read'])
    expect(result.toolCalls).toBe(2)
  })

  it('rejects an exclusive tool mixed with other calls', async () => {
    const callModel = vi.fn(async () =>
      modelResponse([
        call('t1', 'file_read', { path: 'E:\\x.txt' }),
        call('c1', 'computer_use', { goal: '看屏幕' })
      ])
    )
    const executeTool = vi.fn()
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: [
        ...directTools,
        {
          name: 'computer_use',
          label: '操作电脑',
          description: '看屏幕',
          parameters: {
            type: 'object',
            properties: { goal: { type: 'string' } },
            required: ['goal']
          }
        }
      ],
      callModel,
      executeTool,
      exclusiveTools: ['computer_use']
    })
    const result = await kernel.run()
    expect(result.status).toBe('failed')
    expect(result.error).toContain('必须单独调用')
    expect(executeTool).not.toHaveBeenCalled()
  })

  it('returns a failure for malformed tool arguments but lets the model retry', async () => {
    const responses = [
      modelResponse([{ id: 'bad', name: 'file_read', argsText: '{bad json' }]),
      modelResponse([call('f1', 'agent_finish', { summary: '完成' })])
    ]
    const callModel = vi.fn(async () => responses.shift())
    const executeTool = vi.fn()
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool,
      verifyFinish: async () => ({ ok: true })
    })
    const result = await kernel.run()
    expect(result.ok).toBe(true)
    expect(executeTool).not.toHaveBeenCalled()
    expect(result.steps[0].ok).toBe(false)
    expect(result.steps[0].error).toContain('JSON')
  })

  it('supports a no-finish mode for later non-task modes', async () => {
    const callModel = vi.fn(async () => modelResponse([], '直接回答'))
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool: vi.fn(),
      finishTool: null
    })
    const result = await kernel.run()
    expect(result.ok).toBe(true)
    expect(result.status).toBe('completed')
    expect(result.finalMessage).toBe('直接回答')
    expect(callModel.mock.calls[0][1].tools.some((t: any) => t.function.name === AGENT_FINISH_TOOL.name)).toBe(false)
  })

  it('ends immediately when a tool reports a fatal authorization-style failure', async () => {
    const callModel = vi.fn(async () =>
      modelResponse([call('t1', 'file_read', { path: 'E:\\secret.txt' })])
    )
    const executeTool = vi.fn(async () => ({ ok: false, fatal: true, error: '用户拒绝了本次工具权限' }))
    const verifyFinish = vi.fn()
    const kernel = createAgentKernel({
      messages: initialMessages,
      tools: directTools,
      callModel,
      executeTool,
      verifyFinish
    })
    const result = await kernel.run()
    expect(result.status).toBe('failed')
    expect(result.error).toBe('用户拒绝了本次工具权限')
    expect(callModel).toHaveBeenCalledTimes(1)
    expect(verifyFinish).not.toHaveBeenCalled()
    expect(result.steps[0].fatal).toBe(true)
  })
})
