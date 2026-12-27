import { describe, expect, it } from 'vitest'
import { avoidCompactBubble } from '../app/ui/bubble-layout.mjs'

const workArea = { x: 0, y: 0, width: 2560, height: 1392 }

describe('normal bubble vs compact control bubble', () => {
  it('moves the chat bubble above the compact task control bubble when they overlap', () => {
    expect(
      avoidCompactBubble({
        y: 995,
        height: 100,
        compact: { x: 2256, y: 1011, width: 300, height: 84 },
        workArea
      })
    ).toBe(903)
  })

  it('leaves the bubble alone when it does not overlap the compact bubble', () => {
    expect(
      avoidCompactBubble({
        y: 995,
        height: 100,
        compact: { x: 2256, y: 700, width: 300, height: 84 },
        workArea
      })
    ).toBe(995)
  })

  it('places the bubble below the compact bubble when the top has no room', () => {
    expect(
      avoidCompactBubble({
        y: 80,
        height: 100,
        compact: { x: 100, y: 60, width: 300, height: 84 },
        workArea: { x: 0, y: 0, width: 1280, height: 600 }
      })
    ).toBe(152)
  })

  it('returns the original position when there is no compact bubble', () => {
    expect(avoidCompactBubble({ y: 995, height: 100, compact: null, workArea })).toBe(995)
  })

  it('moves the chat bubble to the pet feet instead of covering the pet head', () => {
    expect(
      avoidCompactBubble({
        y: 93,
        height: 100,
        compact: { x: 0, y: 61, width: 260, height: 132 },
        workArea,
        petHeadTop: 205,
        petBottom: 397
      })
    ).toBe(407)
  })

  it('never puts the chat bubble above a task bubble that sits below the pet', () => {
    expect(
      avoidCompactBubble({
        y: 213,
        height: 100,
        compact: { x: 0, y: 213, width: 260, height: 132 },
        workArea,
        petHeadTop: 11,
        petBottom: 203
      })
    ).toBe(353)
  })

  it('keeps the original position when neither above nor below has room', () => {
    expect(
      avoidCompactBubble({
        y: 20,
        height: 100,
        compact: { x: 0, y: 10, width: 260, height: 84 },
        workArea: { x: 0, y: 0, width: 1280, height: 200 },
        petHeadTop: 110,
        petBottom: 190
      })
    ).toBe(20)
  })
})
