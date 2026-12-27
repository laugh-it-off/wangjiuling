export const CUA_BUDGET_DEFAULTS = Object.freeze({
  actions: 30,
  minutes: 5,
  modelCalls: 50,
  noProgress: 3
})

const LIMITS = {
  actions: { min: 1, max: 200 },
  minutes: { min: 1, max: 60 },
  modelCalls: { min: 1, max: 300 },
  noProgress: { min: 1, max: 20 }
}

function pick(value, fallback, key) {
  const limits = LIMITS[key]
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(limits.min, Math.min(limits.max, Math.round(n)))
}

export function normalizeCuaBudget(raw = {}) {
  return {
    actions: pick(raw.actions, CUA_BUDGET_DEFAULTS.actions, 'actions'),
    minutes: pick(raw.minutes, CUA_BUDGET_DEFAULTS.minutes, 'minutes'),
    modelCalls: pick(raw.modelCalls, CUA_BUDGET_DEFAULTS.modelCalls, 'modelCalls'),
    noProgress: pick(raw.noProgress, CUA_BUDGET_DEFAULTS.noProgress, 'noProgress')
  }
}

/**
 * 配置可按任务类型覆盖：config.computerUse.defaults / config.computerUse.profiles[taskType]。
 * 阶段 1 的 GUI 任务类型为 gui；不传 profile 时使用默认值。
 */
export function resolveCuaBudget(config = {}, taskType = 'gui') {
  const src = config && typeof config === 'object' ? config : {}
  const defaults = normalizeCuaBudget({ ...CUA_BUDGET_DEFAULTS, ...(src.defaults || src) })
  const profile = src.profiles && src.profiles[taskType] && typeof src.profiles[taskType] === 'object'
    ? src.profiles[taskType]
    : {}
  return normalizeCuaBudget({ ...defaults, ...profile })
}

export function cuaBudgetSummary(budget = {}) {
  const b = normalizeCuaBudget(budget)
  return `动作 ${b.actions} / 时间 ${b.minutes} 分钟 / 模型调用 ${b.modelCalls} / 连续无进展 ${b.noProgress} 次`
}
