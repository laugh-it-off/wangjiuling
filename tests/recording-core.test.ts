import { describe, expect, it } from 'vitest'
import { checkRecordingStart, mergeRecording, normalizeRecording } from '../app/core/recording-core.mjs'

describe('automatic recording rules', () => {
  it('defaults to off, full screen, system audio on and mic off', () => {
    expect(normalizeRecording({})).toEqual({
      enabled: false,
      mode: 'screen',
      systemAudio: true,
      microphone: false
    })
  })

  it('only records when the switch is on and the task has a GUI target', () => {
    const notepad = { id: 'notepad', name: '记事本' }
    const calc = { id: 'calc', name: '计算器' }
    expect(checkRecordingStart({}, [notepad]).start).toBe(false)
    expect(checkRecordingStart({ enabled: true }, [notepad]).start).toBe(true)
    expect(checkRecordingStart({ enabled: true }, [notepad, calc]).start).toBe(true)
    expect(checkRecordingStart({ enabled: true }, []).start).toBe(false)
  })

  it('merges patches without dropping unrelated recording settings', () => {
    const base = mergeRecording({}, { enabled: true })
    expect(base.systemAudio).toBe(true)
    expect(mergeRecording(base, { microphone: true })).toMatchObject({ enabled: true, microphone: true })
    expect(mergeRecording(base, { mode: 'target', systemAudio: false })).toMatchObject({
      mode: 'target',
      systemAudio: false
    })
  })
})
