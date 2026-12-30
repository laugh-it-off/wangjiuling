import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readWebmDurationSeconds } from '../app/core/webm-meta.mjs'

describe('WebM duration parser', () => {
  it('reads durations from the built-in clips', () => {
    const file = path.join(process.cwd(), 'skins', 'INTP', 'webm', '被鼠标拖拽悬空反馈.webm')
    const duration = readWebmDurationSeconds(file)
    expect(duration).toBeTypeOf('number')
    expect(duration).toBeGreaterThan(1)
    expect(duration).toBeLessThanOrEqual(15)
  })

  it('returns null for non-WebM data', () => {
    expect(readWebmDurationSeconds(path.join(process.cwd(), 'package.json'))).toBeNull()
  })
})
