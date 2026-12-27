import { describe, expect, it } from 'vitest'
import {
  ACTION_FREQUENCIES,
  DEFAULT_ACTION_FREQUENCY,
  actionBaseDelayBounds,
  actionFrequencyForIntervalScale,
  clampActionDelay,
  snapActionFrequency
} from '../app/core/action-frequency.mjs'

describe('action frequency gears', () => {
  it('exposes the requested frequency levels and defaults to 1x', () => {
    expect(ACTION_FREQUENCIES).toEqual([0.1, 0.2, 0.3, 0.5, 1, 2, 3, 4, 5])
    expect(DEFAULT_ACTION_FREQUENCY).toBe(1)
  })

  it('snaps arbitrary frequencies to the nearest gear', () => {
    expect(snapActionFrequency(1)).toBe(1)
    expect(snapActionFrequency(0.6)).toBe(0.5)
    expect(snapActionFrequency(1.2)).toBe(1)
    expect(snapActionFrequency(8)).toBe(5)
    expect(snapActionFrequency(0)).toBe(1)
    expect(snapActionFrequency(Number.NaN)).toBe(1)
  })

  it('migrates old interval multipliers using old 1x interval = new 1x frequency', () => {
    expect(actionFrequencyForIntervalScale(1)).toBe(1)
    expect(actionFrequencyForIntervalScale(2)).toBe(0.5)
    expect(actionFrequencyForIntervalScale(2.5)).toBe(0.5)
    expect(actionFrequencyForIntervalScale(3)).toBe(0.3)
    expect(actionFrequencyForIntervalScale(4)).toBe(0.3)
    expect(actionFrequencyForIntervalScale(0.5)).toBe(2)
    expect(actionFrequencyForIntervalScale(0)).toBe(1)
    expect(actionFrequencyForIntervalScale(Number.NaN)).toBe(1)
  })

  it('raises the minimum base delay to 4 minutes while keeping the maximum at 8 minutes', () => {
    expect(actionBaseDelayBounds(100)).toEqual({ lo: 240000, hi: 360000 })
    expect(actionBaseDelayBounds(70)).toEqual({ lo: 270000, hi: 390000 })
    expect(actionBaseDelayBounds(50)).toEqual({ lo: 300000, hi: 420000 })
    expect(actionBaseDelayBounds(30)).toEqual({ lo: 330000, hi: 450000 })
    expect(actionBaseDelayBounds(10)).toEqual({ lo: 360000, hi: 480000 })
    const bounds = [100, 70, 50, 30, 10].map((energy) => actionBaseDelayBounds(energy))
    expect(Math.min(...bounds.map((item) => item.lo))).toBe(240000)
    expect(Math.max(...bounds.map((item) => item.hi))).toBe(480000)
  })

  it('keeps the 10 minute cap for 1x and faster but lets slower gears really slow down', () => {
    expect(clampActionDelay(600000, 1)).toBe(600000)
    expect(clampActionDelay(900000, 1)).toBe(600000)
    expect(clampActionDelay(900000, 2)).toBe(600000)
    expect(clampActionDelay(900000, 0.5)).toBe(900000)
    expect(clampActionDelay(12144000, 0.1)).toBe(12144000)
    expect(clampActionDelay(30000000, 0.1)).toBe(21600000)
    expect(clampActionDelay(5000, 5)).toBe(20000)
  })
})
