import { describe, expect, it } from 'vitest'
import {
  consoleWindowConfigFromBounds,
  consoleWindowPositionFromConfig
} from '../app/ui/console-position.mjs'

const displays = [
  { id: '1', primary: true, workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
  { id: '2', primary: false, workArea: { x: 1920, y: 0, width: 1920, height: 1080 } }
]

describe('console window position persistence', () => {
  it('saves and restores bounds relative to the current display', () => {
    const bounds = { x: 2500, y: 120, width: 980, height: 680 }
    const saved = consoleWindowConfigFromBounds(bounds, displays)
    expect(saved).toEqual({ displayId: '2', dx: -360, dy: -280 })
    expect(consoleWindowPositionFromConfig(saved, displays, 980, 680)).toEqual({ x: 2500, y: 120 })
  })

  it('falls back to the primary display when the saved monitor is gone', () => {
    const saved = { displayId: '2', dx: -360, dy: -280 }
    expect(consoleWindowPositionFromConfig(saved, [displays[0]], 980, 680)).toEqual({ x: 580, y: 120 })
  })

  it('returns no position when there is no saved config or no display', () => {
    expect(consoleWindowPositionFromConfig(null, displays, 980, 680)).toBeNull()
    expect(consoleWindowPositionFromConfig({ displayId: '1', dx: 0, dy: 0 }, [], 980, 680)).toBeNull()
    expect(consoleWindowConfigFromBounds(null, displays)).toBeNull()
  })
})
