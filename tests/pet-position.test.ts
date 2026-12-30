import { describe, expect, it } from 'vitest'
import { anchorAfterResize, anchorCenterBottom } from '../app/ui/pet-position.mjs'

const workArea = { x: 0, y: 0, width: 1707, height: 1019 }

describe('pet window anchoring after aspect change', () => {
  it('keeps the dropped position when the aspect changes by 1px near the bottom', () => {
    // 2026-12-24 13:00 日志：窗口在 1485,795，离工作区底边 23px，宽高比从 182x201 变到 181x200
    const next = anchorAfterResize(
      { x: 1485, y: 795, width: 182, height: 201 },
      { width: 181, height: 200 },
      workArea,
      { gap: 3, near: 24 }
    )
    expect(next).toEqual({ x: 1485, y: 796 })
  })

  it('leaves a window far from all edges alone', () => {
    const next = anchorAfterResize(
      { x: 500, y: 400, width: 182, height: 201 },
      { width: 181, height: 200 },
      workArea,
      { gap: 3, near: 24 }
    )
    expect(next).toEqual({ x: 500, y: 400 })
  })

  it('keeps the old right gap when resizing near the right edge without overflow', () => {
    const next = anchorAfterResize(
      { x: 1515, y: 300, width: 182, height: 201 },
      { width: 170, height: 200 },
      workArea,
      { gap: 3, near: 24 }
    )
    expect(next).toEqual({ x: 1527, y: 300 })
  })

  it('keeps the old left and top gaps when resizing near those edges', () => {
    const next = anchorAfterResize(
      { x: 5, y: 5, width: 182, height: 201 },
      { width: 170, height: 180 },
      workArea,
      { gap: 3, near: 24 }
    )
    expect(next).toEqual({ x: 5, y: 5 })
  })

  it('pulls an overflowing window back inside with the configured gap', () => {
    const next = anchorAfterResize(
      { x: 1600, y: 900, width: 182, height: 201 },
      { width: 200, height: 250 },
      workArea,
      { gap: 3, near: 24 }
    )
    expect(next).toEqual({ x: 1504, y: 766 })
  })

  it('keeps the visual center and bottom when a shape switch changes the width', () => {
    const next = anchorCenterBottom(
      { x: 1488, y: 779, width: 218, height: 240 },
      { width: 98, height: 240 }
    )
    expect(next).toEqual({ x: 1548, y: 779 })
    expect(next.x + 98 / 2).toBe(1488 + 218 / 2)
    expect(next.y + 240).toBe(779 + 240)
  })
})
