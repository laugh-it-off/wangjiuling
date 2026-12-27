import { describe, expect, it } from 'vitest'
import {
  decideObservationMode,
  hasUsableTextObservation
} from '../app/core/computer-use-vision.mjs'

describe('computer use observation mode', () => {
  const obs = { elements: [{ ref: 'e1' }], value: '', ocr: '', imageAllowed: true }

  it('keeps text mode when no vision model is available or vision is disabled', () => {
    expect(decideObservationMode({ targets: [], obs, visionAvailable: false })).toEqual({
      mode: 'text',
      reason: 'vision-unavailable'
    })
    expect(decideObservationMode({ targets: [], obs, visionAvailable: true, visionDisabled: true })).toEqual({
      mode: 'text',
      reason: 'vision-unavailable'
    })
  })

  it('never uses vision for a window that cannot send an image', () => {
    expect(
      decideObservationMode({
        targets: [{ type: 'game' }],
        obs: { ...obs, imageAllowed: false, imageBlockedReason: 'password-field' },
        visionAvailable: true
      })
    ).toEqual({ mode: 'text', reason: 'password-field' })
  })

  it('uses vision for a game target even when text is readable', () => {
    expect(
      decideObservationMode({
        targets: [{ type: 'game' }],
        obs,
        visionAvailable: true
      })
    ).toEqual({ mode: 'vision', reason: 'game-target' })
  })

  it('uses vision when the model requests a look or text observation is unusable', () => {
    expect(
      decideObservationMode({
        targets: [],
        obs,
        visionAvailable: true,
        lookRequested: true
      })
    ).toEqual({ mode: 'vision', reason: 'model-request' })
    expect(
      decideObservationMode({
        targets: [],
        obs: { elements: [], value: '', ocr: '', imageAllowed: true },
        visionAvailable: true
      })
    ).toEqual({ mode: 'vision', reason: 'text-insufficient' })
  })

  it('keeps text mode by default', () => {
    expect(decideObservationMode({ targets: [], obs, visionAvailable: true })).toEqual({
      mode: 'text',
      reason: 'text-default'
    })
  })

  it('recognizes usable UIA, value and OCR text', () => {
    expect(hasUsableTextObservation({ elements: [{ ref: 'e1' }] })).toBe(true)
    expect(hasUsableTextObservation({ elements: [], value: '内容' })).toBe(true)
    expect(hasUsableTextObservation({ elements: [], ocr: 'OCR 文字' })).toBe(true)
    expect(hasUsableTextObservation({ elements: [], value: '', ocr: '' })).toBe(false)
  })
})
