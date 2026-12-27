/** 设置页的“动作频率”档位；频率越高，动作等待时间越短。 */
export const ACTION_FREQUENCIES = Object.freeze([0.1, 0.2, 0.3, 0.5, 1, 2, 3, 4, 5])
export const DEFAULT_ACTION_FREQUENCY = 1
export const ACTION_DELAY_MIN_MS = 20000
export const ACTION_DELAY_MAX_MS = 600000
export const ACTION_SLOW_DELAY_MAX_MS = 6 * 60 * 60 * 1000

/** 自主动作的基础等待范围（毫秒），精力越高越快；全局基础范围 4–8 分钟。 */
export function actionBaseDelayBounds(energy) {
  const e = Number(energy)
  if (Number.isFinite(e) && e >= 80) return { lo: 240000, hi: 360000 }
  if (Number.isFinite(e) && e >= 60) return { lo: 270000, hi: 390000 }
  if (Number.isFinite(e) && e >= 40) return { lo: 300000, hi: 420000 }
  if (Number.isFinite(e) && e >= 25) return { lo: 330000, hi: 450000 }
  return { lo: 360000, hi: 480000 }
}

export function snapActionFrequency(frequency) {
  const value = Number(frequency)
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_ACTION_FREQUENCY
  let best = ACTION_FREQUENCIES[0]
  let bestDiff = Math.abs(best - value)
  for (const candidate of ACTION_FREQUENCIES.slice(1)) {
    const diff = Math.abs(candidate - value)
    if (diff < bestDiff) {
      best = candidate
      bestDiff = diff
    }
  }
  return best
}

/** 旧配置的 actionIntervalScale 只用于迁移：旧 1× 间隔对应新 1× 频率。 */
export function actionFrequencyForIntervalScale(scale) {
  const value = Number(scale)
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_ACTION_FREQUENCY
  let best = ACTION_FREQUENCIES[0]
  let bestDiff = Math.abs(1 / best - value)
  for (const candidate of ACTION_FREQUENCIES.slice(1)) {
    const diff = Math.abs(1 / candidate - value)
    if (diff < bestDiff) {
      best = candidate
      bestDiff = diff
    }
  }
  return best
}

export function clampActionDelay(ms, frequency) {
  const value = Math.max(ACTION_DELAY_MIN_MS, Math.round(Number(ms) || 0))
  const f = Number(frequency)
  // 低于 1× 的慢档放开原来的 10 分钟上限，否则 0.1/0.2/0.3 会被压成同一间隔。
  if (Number.isFinite(f) && f > 0 && f < 1) {
    return Math.min(ACTION_SLOW_DELAY_MAX_MS, value)
  }
  return Math.min(ACTION_DELAY_MAX_MS, value)
}
