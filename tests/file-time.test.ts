import { describe, expect, it } from 'vitest'
import { formatFileTime, normalizeIsoTimeInName } from '../app/core/file-time.mjs'

describe('run file time format', () => {
  it('formats local time for filenames', () => {
    expect(formatFileTime(new Date(2026, 11, 16, 12, 36, 54, 737))).toBe('2026-12-16_12-36-54_737')
  })

  it('normalizes old ISO timestamps embedded in record ids', () => {
    expect(normalizeIsoTimeInName('learn-2026-12-12T19-37-26-252Z')).toBe('learn-2026-12-12_19-37-26_252')
  })
})
