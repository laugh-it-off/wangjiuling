import { describe, expect, it } from 'vitest'
import {
  getActiveFestivals,
  getCalendarParts,
  localDateKey
} from '../app/core/festival-calendar.mjs'

describe('built-in festival calendar', () => {
  it('matches solar festivals in Asia/Shanghai', () => {
    expect(getActiveFestivals(new Date('2026-01-01T04:00:00Z')).map((f: any) => f.id)).toEqual([
      'new-year'
    ])
    expect(getActiveFestivals(new Date('2026-10-01T04:00:00Z')).map((f: any) => f.id)).toEqual([
      'national-day'
    ])
    expect(getActiveFestivals(new Date('2026-12-25T04:00:00Z')).map((f: any) => f.id)).toEqual([
      'christmas'
    ])
  })

  it('matches lunar festivals with the built-in lunar calendar', () => {
    expect(getActiveFestivals(new Date('2026-02-17T04:00:00Z')).map((f: any) => f.id)).toContain(
      'spring-festival'
    )
    expect(getActiveFestivals(new Date('2026-09-25T04:00:00Z')).map((f: any) => f.id)).toContain(
      'mid-autumn'
    )
    expect(getActiveFestivals(new Date('2027-02-06T04:00:00Z')).map((f: any) => f.id)).toContain(
      'spring-festival'
    )
    expect(getActiveFestivals(new Date('2027-02-07T04:00:00Z')).map((f: any) => f.id)).not.toContain(
      'spring-festival'
    )
  })

  it('returns local date parts and date key in Asia/Shanghai', () => {
    const d = new Date('2026-09-25T04:00:00Z')
    const parts: any = getCalendarParts(d)
    expect(parts.solar).toMatchObject({ year: 2026, month: 9, day: 25 })
    expect(parts.lunar).toMatchObject({ month: 8, day: 15, leap: false })
    expect(localDateKey(d)).toBe('2026-09-25')
  })

  it('returns empty on ordinary days', () => {
    expect(getActiveFestivals(new Date('2026-03-18T04:00:00Z'))).toEqual([])
  })
})
