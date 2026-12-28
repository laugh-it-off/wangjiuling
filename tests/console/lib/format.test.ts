import { describe, expect, it } from 'vitest'
import { formatBytes, moodFace } from '../../../console/src/lib/format'

describe('format', () => {
  it('maps mood to face', () => {
    expect(moodFace(80)).toBe('开心')
    expect(moodFace(55)).toBe('不错')
    expect(moodFace(30)).toBe('一般')
    expect(moodFace(10)).toBe('不太高兴')
  })

  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
  })
})
