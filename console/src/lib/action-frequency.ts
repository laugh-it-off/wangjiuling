// 与 app/core/action-frequency.mjs 保持同一组档位。
export const ACTION_FREQUENCIES = [0.1, 0.2, 0.3, 0.5, 1, 2, 3, 4, 5] as const
export const DEFAULT_ACTION_FREQUENCY = 1
export const ACTION_FREQUENCY_MIN = ACTION_FREQUENCIES[0]
export const ACTION_FREQUENCY_MAX = ACTION_FREQUENCIES[ACTION_FREQUENCIES.length - 1]

export function snapActionFrequency(frequency: number): number {
  const value = Number(frequency)
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_ACTION_FREQUENCY
  let best: number = ACTION_FREQUENCIES[0]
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

/** 拖动条按频率数值线性定位，档位之间不平均分配。 */
export function actionFrequencyPercent(frequency: number): number {
  const value = snapActionFrequency(frequency)
  return ((value - ACTION_FREQUENCY_MIN) / (ACTION_FREQUENCY_MAX - ACTION_FREQUENCY_MIN)) * 100
}
