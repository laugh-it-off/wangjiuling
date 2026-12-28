import { describe, expect, it } from 'vitest'
import {
  ACTION_FREQUENCIES,
  DEFAULT_ACTION_FREQUENCY,
  actionFrequencyPercent,
  snapActionFrequency
} from '../../../console/src/lib/action-frequency'

describe('console action frequency gears', () => {
  it('shows the same frequency levels as the backend', () => {
    expect(ACTION_FREQUENCIES).toEqual([0.1, 0.2, 0.3, 0.5, 1, 2, 3, 4, 5])
    expect(DEFAULT_ACTION_FREQUENCY).toBe(1)
  })

  it('snaps values to the nearest gear', () => {
    expect(snapActionFrequency(1)).toBe(1)
    expect(snapActionFrequency(0.6)).toBe(0.5)
    expect(snapActionFrequency(1.2)).toBe(1)
    expect(snapActionFrequency(8)).toBe(5)
    expect(snapActionFrequency(0)).toBe(1)
  })

  it('positions gears by their actual frequency value, not evenly', () => {
    expect(actionFrequencyPercent(0.1)).toBe(0)
    expect(actionFrequencyPercent(0.2)).toBeCloseTo(2.0408, 3)
    expect(actionFrequencyPercent(0.5)).toBeCloseTo(8.1633, 3)
    expect(actionFrequencyPercent(1)).toBeCloseTo(18.3673, 3)
    expect(actionFrequencyPercent(5)).toBe(100)
  })
})
