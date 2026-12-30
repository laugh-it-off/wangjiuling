// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  cacheHitSuffix,
  learnModelCalls,
  modelCallLayout,
  rawTextFilesForDisplay,
  sumModelCallCache,
  taskModelUsage,
  visionStatsSuffix
} from '../../../console/src/pages/Runs'

describe('run model call usage', () => {
  it('adds task model calls and computer-use model calls without hiding either', () => {
    const usage = taskModelUsage({
      planning: {
        debug: {
          calls: [
            { stage: 'task-agent', promptTokens: 100, completionTokens: 10 },
            { stage: 'task-question', promptTokens: 50, completionTokens: 5 }
          ]
        },
        agent: { questionFormatCalls: 1 }
      },
      computerUse: {
        stats: { modelCalls: 14, promptTokens: 200, completionTokens: 20 }
      }
    })
    expect(usage.taskCalls).toBe(2)
    expect(usage.questionFormatCalls).toBe(1)
    expect(usage.cuaCalls).toBe(14)
    expect(usage.totalCalls).toBe(16)
    expect(usage.totalPrompt).toBe(350)
    expect(usage.totalCompletion).toBe(35)
  })

  it('keeps task-only counts when there is no computer use', () => {
    const usage = taskModelUsage({
      planning: {
        debug: { calls: [{ promptTokens: 120, completionTokens: 8 }] }
      }
    })
    expect(usage.taskCalls).toBe(1)
    expect(usage.cuaCalls).toBe(0)
    expect(usage.totalCalls).toBe(1)
    expect(usage.totalPrompt).toBe(120)
  })

  it('sums cached prompt tokens across task and computer-use calls', () => {
    const usage = taskModelUsage({
      planning: {
        debug: {
          calls: [
            {
              promptTokens: 100,
              completionTokens: 10,
              response: {
                usage: {
                  prompt_tokens: 100,
                  completion_tokens: 10,
                  prompt_cache_hit_tokens: 60
                }
              }
            },
            {
              promptTokens: 50,
              completionTokens: 5,
              response: {
                usage: {
                  prompt_tokens: 50,
                  completion_tokens: 5,
                  prompt_tokens_details: { cached_tokens: 20 }
                }
              }
            }
          ]
        }
      },
      computerUse: {
        stats: { modelCalls: 2, promptTokens: 200, completionTokens: 20 },
        modelCallsDebug: [
          {
            promptTokens: 100,
            completionTokens: 10,
            response: {
              usage: {
                prompt_tokens: 100,
                completion_tokens: 10,
                prompt_cache_hit_tokens: 30
              }
            }
          },
          {
            promptTokens: 100,
            completionTokens: 10,
            response: {
              usage: {
                prompt_tokens: 100,
                completion_tokens: 10,
                prompt_cache_hit_tokens: 40
              }
            }
          }
        ]
      }
    })
    expect(usage.taskCachedTokens).toBe(80)
    expect(usage.cuaCachedTokens).toBe(70)
    expect(usage.totalCachedTokens).toBe(150)
    expect(usage.totalCacheKnown).toBe(true)
    expect(usage.totalPrompt).toBe(350)
  })

  it('only adds the call-kind group layer when both kinds are present', () => {
    expect(modelCallLayout({ taskCalls: 2, cuaCalls: 0 })).toBe('task')
    expect(modelCallLayout({ taskCalls: 0, cuaCalls: 3 })).toBe('cua')
    expect(modelCallLayout({ taskCalls: 2, cuaCalls: 3 })).toBe('grouped')
    expect(modelCallLayout({ taskCalls: 0, cuaCalls: 0 })).toBe('empty')
  })

  it('formats cache hit as a percentage only', () => {
    expect(cacheHitSuffix(14336, 19225)).toBe(' · 缓存命中 74.6%')
    expect(cacheHitSuffix(5120, 9693)).toBe(' · 缓存命中 52.8%')
    expect(cacheHitSuffix(0, 0)).toBe('')
  })

  it('formats vision call and fallback counts', () => {
    expect(visionStatsSuffix({ visionCalls: 3 })).toBe('（视觉 3 次）')
    expect(visionStatsSuffix({ visionCalls: 3, visionFallbacks: 1 })).toBe('（视觉 3 次，回退 1 次）')
    expect(visionStatsSuffix({})).toBe('')
  })

  it('keeps prompt tokens for monologue records', () => {
    const calls = learnModelCalls({
      kind: 'monologue',
      usage: { prompt_tokens: 918, completion_tokens: 73, total_tokens: 991 },
      text: '精神这么好，今天想干点啥呢'
    } as any)
    expect(calls[0].promptTokens).toBe(918)
    expect(calls[0].completionTokens).toBe(73)
  })

  it('keeps prompt tokens for each learn-summary attempt', () => {
    const calls = learnModelCalls({
      kind: 'learn-summary',
      attempts: [
        {
          usage: { prompt_tokens: 500, completion_tokens: 20, total_tokens: 520 },
          latencyMs: 100,
          content: 'draft'
        }
      ]
    } as any)
    expect(calls).toHaveLength(1)
    expect(calls[0].promptTokens).toBe(500)
    expect(calls[0].completionTokens).toBe(20)
  })

  it('shows every action-line batch call with its prompt and response', () => {
    const calls = learnModelCalls({
      kind: 'action-lines',
      skinName: '演示形象',
      modelLabel: '测试模型',
      calls: [
        {
          batch: 1,
          attempt: 1,
          modelLabel: '测试模型',
          prompt: { system: '系统提示', user: '动作列表' },
          response: '{"lines":[]}',
          usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
          latencyMs: 800
        }
      ]
    } as any)
    expect(calls).toHaveLength(1)
    expect(calls[0].stage).toContain('动作台词')
    expect(calls[0].messages?.map((m) => m.content)).toEqual(['系统提示', '动作列表'])
    expect(calls[0].response?.content).toContain('lines')
  })

  it('reads cache hit tokens for a monologue record', () => {
    const calls = learnModelCalls({
      kind: 'monologue',
      usage: {
        prompt_tokens: 669,
        completion_tokens: 76,
        total_tokens: 745,
        prompt_cache_hit_tokens: 576,
        prompt_tokens_details: { cached_tokens: 576 }
      },
      text: '精神这么好，今天想干点啥呢'
    } as any)
    expect(sumModelCallCache(calls)).toEqual({ cachedTokens: 576, known: true })
  })
})

describe('run raw files', () => {
  it('uses the raw-file list instead of a duplicate raw JSON entry', () => {
    const files = [
      { name: 'monologue-1/monologue.json', kind: 'text' },
      { name: 'monologue-1/note.txt', kind: 'text' },
      { name: 'monologue-1/screen.png', kind: 'image' }
    ] as any
    expect(rawTextFilesForDisplay(files).map((f) => f.name)).toEqual([
      'monologue-1/monologue.json',
      'monologue-1/note.txt'
    ])
  })

  it('keeps task.json out of non-task raw-file lists', () => {
    const files = [
      { name: 'task-1/task.json', kind: 'text' },
      { name: 'task-1/computer-use.json', kind: 'text' }
    ] as any
    expect(rawTextFilesForDisplay(files).map((f) => f.name)).toEqual(['task-1/computer-use.json'])
    expect(rawTextFilesForDisplay(files, true).map((f) => f.name)).toContain('task-1/task.json')
  })
})
