import { describe, expect, it } from 'vitest'
import { runChatMode } from '../app/core/chat-mode.mjs'

const searchTool = {
  name: 'web_search',
  description: '搜索',
  parameters: { type: 'object', properties: { query: { type: 'string' } } }
}

const baseMessages = [
  { role: 'system', content: '你是桌宠。' },
  { role: 'user', content: '今天有什么新闻' }
]

describe('agent chat mode', () => {
  it('returns a plain-text answer without a completion tool', async () => {
    const calls: any[] = []
    const result = await runChatMode({
      messages: baseMessages,
      tools: [],
      callModel: async (messages: any[], options: any, meta: any) => {
        calls.push({ messages, options, meta })
        return { ok: true, content: '今天的新闻是这样的', usage: { prompt_tokens: 10, completion_tokens: 4 } }
      },
      executeTool: async () => ({ ok: true, content: '' })
    })
    expect(result.status).toBe('completed')
    expect(result.finalMessage).toBe('今天的新闻是这样的')
    expect(result.rounds).toBe(1)
    expect(calls).toHaveLength(1)
    expect(JSON.stringify(result)).not.toContain('agent_finish')
  })

  it('runs a read-only tool through the shared kernel and continues to the final answer', async () => {
    const executed: any[] = []
    let turn = 0
    const result = await runChatMode({
      messages: baseMessages,
      tools: [searchTool],
      callModel: async (messages: any[], options: any) => {
        turn += 1
        if (turn === 1) {
          expect(options.tools).toHaveLength(1)
          return {
            ok: true,
            content: '',
            toolCalls: [{ id: 'c1', name: 'web_search', argsText: '{"query":"嘉兴天气"}' }]
          }
        }
        return { ok: true, content: '嘉兴今天晴' }
      },
      executeTool: async (name: string, args: any) => {
        executed.push({ name, args })
        return { ok: true, content: '外部资料：晴，20 度' }
      }
    })
    expect(result.status).toBe('completed')
    expect(result.finalMessage).toBe('嘉兴今天晴')
    expect(result.rounds).toBe(2)
    expect(result.toolCallsIssued).toBe(1)
    expect(executed).toEqual([{ name: 'web_search', args: { query: '嘉兴天气' } }])
    expect(result.messages.some((m: any) => m.role === 'tool' && m.name === 'web_search')).toBe(true)
  })

  it('forces a final no-tool answer after three tool rounds', async () => {
    const toolOptions: number[] = []
    let turn = 0
    const result = await runChatMode({
      messages: baseMessages,
      tools: [searchTool],
      callModel: async (messages: any[], options: any, meta: any) => {
        turn += 1
        toolOptions.push(Array.isArray(options.tools) ? options.tools.length : 0)
        if (turn <= 3) {
          expect(meta.toolsAllowed).toBe(true)
          return {
            ok: true,
            content: '',
            toolCalls: [{ name: 'web_search', argsText: '{"query":"测试"}' }]
          }
        }
        expect(meta.toolsAllowed).toBe(false)
        expect(options.tools).toBeUndefined()
        return { ok: true, content: '三轮工具后的最终回答' }
      },
      executeTool: async () => ({ ok: true, content: '结果' })
    })
    expect(result.status).toBe('completed')
    expect(result.finalMessage).toBe('三轮工具后的最终回答')
    expect(result.rounds).toBe(4)
    expect(result.toolCallsIssued).toBe(3)
    expect(toolOptions).toEqual([1, 1, 1, 0])
  })

  it('caps tool calls at six while still allowing the final answer', async () => {
    let turn = 0
    let executed = 0
    const result = await runChatMode({
      messages: baseMessages,
      tools: [searchTool],
      callModel: async (messages: any[], options: any, meta: any) => {
        turn += 1
        if (turn === 1) {
          return {
            ok: true,
            content: '',
            toolCalls: Array.from({ length: 4 }, (_, i) => ({
              name: 'web_search',
              argsText: JSON.stringify({ query: String(i) })
            }))
          }
        }
        if (turn === 2) {
          expect(meta.toolCallsUsed).toBe(4)
          return {
            ok: true,
            content: '',
            toolCalls: Array.from({ length: 4 }, (_, i) => ({
              name: 'web_search',
              argsText: JSON.stringify({ query: String(i + 4) })
            }))
          }
        }
        expect(meta.toolsAllowed).toBe(false)
        expect(options.tools).toBeUndefined()
        return { ok: true, content: '六次工具后的最终回答' }
      },
      executeTool: async () => {
        executed += 1
        return { ok: true, content: '结果' }
      }
    })
    expect(result.status).toBe('completed')
    expect(result.finalMessage).toBe('六次工具后的最终回答')
    expect(result.rounds).toBe(3)
    expect(result.toolCallsIssued).toBe(6)
    expect(executed).toBe(6)
  })

  it('keeps the offline fallback as the chat final answer', async () => {
    const result = await runChatMode({
      messages: baseMessages,
      tools: [searchTool],
      callModel: async () => ({
        ok: true,
        offline: true,
        content: '离线也能陪你',
        error: '没有可用模型'
      }),
      executeTool: async () => ({ ok: true, content: '' })
    })
    expect(result.status).toBe('completed')
    expect(result.finalMessage).toBe('离线也能陪你')
    expect(result.lastModelResult.offline).toBe(true)
  })
})
