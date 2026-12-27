import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MODEL_LIMITS,
  normalizeModelLimits,
  resolveModelCallBudget,
  validateModelLimits
} from '../app/core/model-limits.mjs'

describe('unified model call limits', () => {
  it('uses the agreed defaults', () => {
    expect(DEFAULT_MODEL_LIMITS).toEqual({ inputTokens: 16384, outputTokens: 8192 })
    expect(normalizeModelLimits({})).toEqual(DEFAULT_MODEL_LIMITS)
  })

  it('falls back to defaults for invalid stored values', () => {
    expect(normalizeModelLimits({ inputTokens: 1, outputTokens: 0 })).toEqual(DEFAULT_MODEL_LIMITS)
    expect(normalizeModelLimits({ inputTokens: 20000, outputTokens: 6000 })).toEqual({
      inputTokens: 20000,
      outputTokens: 6000
    })
  })

  it('validates values saved from the console', () => {
    expect(validateModelLimits({ inputTokens: 16384, outputTokens: 8192 })).toEqual({
      ok: true,
      limits: { inputTokens: 16384, outputTokens: 8192 }
    })
    expect(validateModelLimits({ inputTokens: 0, outputTokens: 8192 }).ok).toBe(false)
    expect(validateModelLimits({ inputTokens: 16384, outputTokens: 0 }).ok).toBe(false)
  })

  it('resolves global limits against model context and output capability', () => {
    expect(resolveModelCallBudget({ limits: DEFAULT_MODEL_LIMITS })).toEqual(DEFAULT_MODEL_LIMITS)
    expect(
      resolveModelCallBudget({
        limits: DEFAULT_MODEL_LIMITS,
        contextTokens: 32768,
        maxOutputTokens: 128000
      })
    ).toEqual({ inputTokens: 16384, outputTokens: 8192 })
    expect(
      resolveModelCallBudget({
        limits: DEFAULT_MODEL_LIMITS,
        contextTokens: 32768,
        maxOutputTokens: 2048
      })
    ).toEqual({ inputTokens: 16384, outputTokens: 2048 })
    expect(
      resolveModelCallBudget({
        limits: { inputTokens: 30000, outputTokens: 8192 },
        contextTokens: 32768
      })
    ).toEqual({ inputTokens: 24512, outputTokens: 8192 })
    expect(resolveModelCallBudget({ limits: DEFAULT_MODEL_LIMITS, contextTokens: 4096 })).toEqual({
      inputTokens: 256,
      outputTokens: 3776
    })
  })
})
