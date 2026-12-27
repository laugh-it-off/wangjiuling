import { describe, expect, it } from 'vitest'
import { researchTaskBlocker } from '../app/core/task-blocker-research.mjs'

const modelTools = [
  { name: 'web_search', label: '网页搜索', parameters: { type: 'object' } },
  { name: 'web_fetch', label: '读取网页', parameters: { type: 'object' } },
  { name: 'app_launch', label: '启动应用', parameters: { type: 'object' } }
]

describe('task blocker research', () => {
  it('caps web search queries and returns research notes', async () => {
    let calls = 0
    const options: any[] = []
    const executed: Array<{ name: string; args: any }> = []
    const chat = {
      getModelEnabled: () => true,
      callModel: async (_messages: any, opts: any) => {
        options.push(opts)
        calls += 1
        if (calls === 1) {
          return {
            offline: false,
            content: '',
            toolCalls: [
              {
                id: 'call_1',
                name: 'web_search',
                argsText: JSON.stringify({ queries: ['one', 'two', 'three'] })
              }
            ]
          }
        }
        return { offline: false, content: '可能原因是窗口未激活，建议先激活再重试。' }
      }
    }
    const result = await researchTaskBlocker({
      chat,
      task: '打开应用',
      failedStep: { skillId: 'app.open', name: '打开应用' },
      failure: '操作失败',
      observation: { windowTitle: '测试', process: 'demo', sensitive: false },
      modelTools,
      executeWebTool: async (name: string, args: any) => {
        executed.push({ name, args })
        return { ok: true, text: '搜索结果' }
      },
      log: () => {}
    })
    expect(result.ok).toBe(true)
    expect(result.queries).toHaveLength(2)
    expect(executed).toHaveLength(1)
    expect(executed[0].name).toBe('web_search')
    expect(executed[0].args.queries).toHaveLength(2)
    expect(options[0].toolChoice).toBe('required')
    expect(options[0].tools.map((t: any) => t.function.name).sort()).toEqual(['web_fetch', 'web_search'])
    expect(options[1].toolChoice).toBe('none')
    expect(result.notes).toContain('窗口未激活')
    expect(calls).toBe(2)
    expect(result.calls.map((c: any) => c.stage)).toEqual([
      'task-blocker-research',
      'task-blocker-research-summary'
    ])
  })

  it('skips sensitive windows and never executes local tools', async () => {
    let calls = 0
    const executed: string[] = []
    const sensitive = await researchTaskBlocker({
      chat: {
        getModelEnabled: () => true,
        callModel: async () => {
          calls += 1
          return { offline: false, content: '' }
        }
      },
      task: '测试',
      failedStep: { name: '步骤' },
      failure: '失败',
      observation: { sensitive: true },
      modelTools,
      executeWebTool: async (name: string) => {
        executed.push(name)
        return { ok: true, text: '' }
      },
      log: () => {}
    })
    expect(sensitive.skipped).toBe('sensitive')
    expect(calls).toBe(0)

    calls = 0
    const chat = {
      getModelEnabled: () => true,
      callModel: async () => {
        calls += 1
        if (calls === 1) {
          return {
            offline: false,
            content: '',
            toolCalls: [
              { id: 'call_1', name: 'app_launch', argsText: JSON.stringify({ name: 'notepad' }) }
            ]
          }
        }
        return { offline: false, content: '没有可用的联网结果。' }
      }
    }
    const result = await researchTaskBlocker({
      chat,
      task: '测试',
      failedStep: { name: '步骤' },
      failure: '失败',
      observation: { sensitive: false },
      modelTools,
      executeWebTool: async (name: string) => {
        executed.push(name)
        return { ok: true, text: '' }
      },
      log: () => {}
    })
    expect(executed).toEqual([])
    expect(result.notes).toContain('没有可用')
  })

  it('does not research when the model is disabled', async () => {
    const result = await researchTaskBlocker({
      chat: { getModelEnabled: () => false, callModel: async () => ({ offline: false, content: '' }) },
      task: '测试',
      failedStep: {},
      failure: '失败',
      observation: { sensitive: false },
      modelTools,
      executeWebTool: async () => ({ ok: true, text: '' })
    })
    expect(result.skipped).toBe('model-disabled')
  })

  it('fills limits in the editable research prompt', async () => {
    let seenMessages: any = null
    const result = await researchTaskBlocker({
      chat: {
        getModelEnabled: () => true,
        callModel: async (messages: any) => {
          seenMessages = messages
          return { offline: false, content: '参考结论' }
        }
      },
      task: '测试',
      failedStep: { name: '步骤' },
      failure: '失败',
      observation: { sensitive: false },
      modelTools,
      executeWebTool: async () => ({ ok: true, text: '' }),
      basePrompt: 'CUSTOM {{maxQueries}} / {{maxFetches}}',
      log: () => {}
    })
    expect(result.ok).toBe(true)
    expect(seenMessages[0]).toMatchObject({ role: 'system', content: 'CUSTOM 2 / 1' })
  })
})
