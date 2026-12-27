import { describe, expect, it } from 'vitest'
import { isFinalStepFailure } from '../app/core/task-final-step.mjs'

describe('final task step failures', () => {
  it('stops on deterministic HTTP 4xx but still allows retryable codes', () => {
    expect(isFinalStepFailure({ tool: 'http_request' }, { ok: false, error: 'HTTP 404 Not Found' })).toBe(true)
    expect(isFinalStepFailure({ tool: 'http_request' }, { ok: false, error: 'HTTP 408 timeout' })).toBe(false)
    expect(isFinalStepFailure({ tool: 'http_request' }, { ok: false, error: 'HTTP 500 error' })).toBe(false)
  })

  it('stops when web_search says the results are irrelevant', () => {
    expect(isFinalStepFailure({ tool: 'web_search' }, { ok: false, error: '搜索结果不相关' })).toBe(true)
    expect(
      isFinalStepFailure({ tool: 'web_search' }, { ok: false, error: '没有读到「嘉兴」的天气预报数据' })
    ).toBe(true)
  })
})
