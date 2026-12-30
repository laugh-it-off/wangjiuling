import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {},
  Menu: { buildFromTemplate: () => ({}) },
  Tray: class {},
  nativeImage: {}
}))

import { skinMenuLabel } from '../app/ui/tray.mjs'

describe('tray skin menu labels', () => {
  it('keeps short names unchanged and truncates long names', () => {
    expect(skinMenuLabel('王久灵')).toBe('王久灵')
    const long = skinMenuLabel('测试形象' + '2'.repeat(30))
    expect(long.endsWith('…')).toBe(true)
    expect(Array.from(long)).toHaveLength(15)
    expect(long.startsWith('测试形象')).toBe(true)
  })
})
