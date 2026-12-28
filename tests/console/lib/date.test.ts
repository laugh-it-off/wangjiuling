import { describe, expect, it } from 'vitest'
import { buildMonthCells, normalizeInput, parseDate, toDateStr } from '../../../console/src/lib/date'

describe('date helpers', () => {
  it('formats and parses local dates', () => {
    const d = new Date(2026, 11, 18)
    expect(toDateStr(d)).toBe('2026-12-18')
    expect(parseDate('2026-12-18')?.getDate()).toBe(18)
    expect(parseDate('2026-02-30')).toBeNull()
  })

  it('normalizes keyboard-entered dates', () => {
    expect(normalizeInput('2026/12/8')).toBe('2026-12-08')
    expect(normalizeInput('20261218')).toBe('2026-12-18')
    expect(normalizeInput('2026-02-30')).toBeNull()
    expect(normalizeInput('')).toBe('')
  })

  it('builds a Monday-first six-row calendar grid', () => {
    const cells = buildMonthCells(2026, 11)
    expect(cells).toHaveLength(42)
    expect(cells[0]).toMatchObject({ date: '2026-11-30', day: 30, outside: true })
    expect(cells[1]).toMatchObject({ date: '2026-12-01', day: 1, outside: false })
  })
})
