import { describe, expect, it } from 'vitest'
import {
  avoidCompactBubble,
  bubbleScaleForPet,
  bubbleScaleForState
} from '../app/ui/bubble-layout.mjs'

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

describe('bubble size follows pet scale', () => {
  it('uses 60% appearance as the 100% bubble baseline', () => {
    expect(bubbleScaleForPet(0.45)).toBeCloseTo(0.75, 3)
    expect(bubbleScaleForPet(0.5)).toBeCloseTo(0.8333, 3)
    expect(bubbleScaleForPet(0.6)).toBe(1)
    expect(bubbleScaleForPet(0.8)).toBeCloseTo(1.3333, 3)
    expect(bubbleScaleForPet(0.9)).toBe(1.5)
    expect(bubbleScaleForPet(1.2)).toBe(1.5)
  })

  it('shrinks the bubble when the pet gets smaller', () => {
    expect(bubbleScaleForPet(0.5)).toBeCloseTo(0.8333, 3)
    expect(bubbleScaleForPet(0.3)).toBeCloseTo(0.75, 3)
  })

  it('grows the bubble when the pet gets bigger, with a readable lower bound', () => {
    expect(bubbleScaleForPet(1.2)).toBeCloseTo(1.5, 3)
    expect(bubbleScaleForPet(0.1)).toBe(0.75)
    expect(bubbleScaleForPet(5)).toBe(1.5)
  })

  it('falls back to the normal size for invalid input', () => {
    expect(bubbleScaleForPet(0)).toBe(1)
    expect(bubbleScaleForPet(Number.NaN)).toBe(1)
  })

  it('uses the current pet scale in follow mode and the manual percentage in manual mode', () => {
    expect(bubbleScaleForState('follow', 0.6, 140)).toBe(1)
    expect(bubbleScaleForState('manual', 0.3, 100)).toBe(1)
    expect(bubbleScaleForState('manual', 0.3, 60)).toBeCloseTo(0.6, 3)
    expect(bubbleScaleForState('manual', 1.2, 200)).toBe(1.5)
  })
})
