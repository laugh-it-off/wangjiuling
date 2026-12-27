/** 模型调用统一输入/输出上限（纯函数，不依赖 Electron 或配置文件）。 */

export const DEFAULT_MODEL_LIMITS = Object.freeze({
  inputTokens: 16384,
  outputTokens: 8192
})

export const MODEL_LIMIT_RANGES = Object.freeze({
  inputTokens: Object.freeze({ min: 256, max: 10_000_000 }),
  outputTokens: Object.freeze({ min: 1, max: 10_000_000 })
})

const CONTEXT_RESERVE_TOKENS = 64
const MIN_CONTEXT_INPUT_TOKENS = 256

function positiveInt(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.floor(n)
}

function integerInRange(value, range) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  const int = Math.floor(n)
  return int >= range.min && int <= range.max ? int : 0
}

/** 缺省或非法值回退默认；用于读取旧配置和迁移。 */
export function normalizeModelLimits(raw = {}) {
  const inputTokens = integerInRange(raw?.inputTokens, MODEL_LIMIT_RANGES.inputTokens)
  const outputTokens = integerInRange(raw?.outputTokens, MODEL_LIMIT_RANGES.outputTokens)
  return {
    inputTokens: inputTokens || DEFAULT_MODEL_LIMITS.inputTokens,
    outputTokens: outputTokens || DEFAULT_MODEL_LIMITS.outputTokens
  }
}

/** 控制台保存时严格校验，不静默改值。 */
export function validateModelLimits(raw = {}) {
  const inputTokens = Number(raw?.inputTokens)
  const outputTokens = Number(raw?.outputTokens)
  const inputRange = MODEL_LIMIT_RANGES.inputTokens
  const outputRange = MODEL_LIMIT_RANGES.outputTokens
  if (!Number.isInteger(inputTokens) || inputTokens < inputRange.min || inputTokens > inputRange.max) {
    return { ok: false, error: `单次输入上限必须是 ${inputRange.min}–${inputRange.max} 之间的整数` }
  }
  if (!Number.isInteger(outputTokens) || outputTokens < outputRange.min || outputTokens > outputRange.max) {
    return { ok: false, error: `单次输出上限必须是 ${outputRange.min}–${outputRange.max} 之间的整数` }
  }
  return { ok: true, limits: { inputTokens, outputTokens } }
}

/**
 * 计算实际可用预算：先受全局上限约束，再受所选模型链的上下文窗口和最大输出约束。
 * 上下文未知时只使用全局上限。
 */
export function resolveModelCallBudget({ limits, contextTokens, maxOutputTokens } = {}) {
  const cfg = normalizeModelLimits(limits)
  let outputTokens = cfg.outputTokens
  const modelCap = positiveInt(maxOutputTokens)
  if (modelCap > 0) outputTokens = Math.min(outputTokens, modelCap)

  let inputTokens = cfg.inputTokens
  const context = positiveInt(contextTokens)
  if (context > 0) {
    const usable = Math.max(2, context - CONTEXT_RESERVE_TOKENS)
    const minInput = Math.min(MIN_CONTEXT_INPUT_TOKENS, Math.max(1, usable - 1))
    outputTokens = Math.min(outputTokens, Math.max(1, usable - minInput))
    inputTokens = Math.min(inputTokens, Math.max(1, usable - outputTokens))
  }
  return { inputTokens, outputTokens }
}
