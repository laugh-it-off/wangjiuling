import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PcmResampler,
  appendTranscript,
  createSilenceGate,
  describeVoiceError,
  encodeWavBase64,
  float32ToInt16,
  int16ToBase64,
  rmsOfInt16
} from '../../../console/src/lib/voice'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('PCM helpers', () => {
  it('clips float samples to int16', () => {
    const out = float32ToInt16(new Float32Array([0, 0.5, -0.5, 2, -2]))
    expect(Array.from(out)).toEqual([0, 16384, -16384, 32767, -32768])
  })

  it('keeps resampling continuous across chunks', () => {
    const input = new Float32Array(4800)
    for (let i = 0; i < input.length; i++) input[i] = Math.sin(i / 20)
    const single = new PcmResampler(48000, 16000).process(input)
    const streamed = new PcmResampler(48000, 16000)
    const parts: number[] = []
    for (let offset = 0; offset < input.length; offset += 1024) {
      parts.push(...streamed.process(input.subarray(offset, offset + 1024)))
    }
    expect(single.length).toBeGreaterThan(1500)
    expect(parts.length).toBeGreaterThanOrEqual(single.length - 1)
    for (let i = 0; i < Math.min(single.length, parts.length) - 1; i++) {
      expect(parts[i]).toBeCloseTo(single[i], 5)
    }
  })

  it('round-trips int16 bytes through base64', () => {
    const samples = new Int16Array([1, -2, 16384, -32768, 32767])
    const raw = atob(int16ToBase64(samples))
    const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
    expect(raw.length).toBe(bytes.length)
    for (let i = 0; i < bytes.length; i++) expect(raw.charCodeAt(i)).toBe(bytes[i])
  })

  it('encodes 16kHz mono int16 chunks as a WAV voice message', () => {
    const wav = encodeWavBase64([new Int16Array([0, 1200, -1200])], 16000)
    const binary = atob(wav)
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
    const view = new DataView(bytes.buffer)
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF')
    expect(String.fromCharCode(...bytes.subarray(8, 12))).toBe('WAVE')
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint16(34, true)).toBe(16)
    expect(view.getUint32(40, true)).toBe(6)
    expect(bytes.length).toBe(50)
    expect(view.getInt16(48, true)).toBe(-1200)
  })

  it('computes RMS ignoring sign', () => {
    expect(rmsOfInt16(new Int16Array([-16384, 16384]))).toBeCloseTo(0.5, 5)
    expect(rmsOfInt16(new Int16Array([]))).toBe(0)
  })
})

describe('transcript and errors', () => {
  it('appends without overwriting existing text', () => {
    expect(appendTranscript('', '你好')).toBe('你好')
    expect(appendTranscript('已有', '你好')).toBe('已有你好')
    expect(appendTranscript('hello', 'world')).toBe('hello world')
    expect(appendTranscript('hello ', 'world')).toBe('hello world')
    expect(appendTranscript('已有', '  ')).toBe('已有')
  })

  it('maps common microphone errors to Chinese guidance', () => {
    expect(describeVoiceError(Object.assign(new Error('x'), { name: 'NotAllowedError' }))).toContain(
      '权限被拒绝'
    )
    expect(describeVoiceError(Object.assign(new Error('x'), { name: 'NotFoundError' }))).toContain(
      '没有检测到麦克风'
    )
    expect(describeVoiceError(new Error('custom failure'))).toBe('custom failure')
  })
})

describe('click-mode silence gate', () => {
  it('stops 700ms after speech turns silent', () => {
    const onStop = vi.fn()
    const gate = createSilenceGate({ onStop })
    gate.feed(0.05, 100)
    for (let i = 0; i < 6; i++) gate.feed(0.001, 100)
    expect(onStop).not.toHaveBeenCalled()
    gate.feed(0.001, 100)
    expect(onStop).toHaveBeenCalledTimes(1)
    expect(onStop).toHaveBeenCalledWith('silence')
    gate.feed(0.001, 100)
    expect(onStop).toHaveBeenCalledTimes(1)
  })

  it('stops after 8s without any speech', () => {
    const onStop = vi.fn()
    const gate = createSilenceGate({ onStop })
    for (let i = 0; i < 79; i++) gate.feed(0.001, 100)
    expect(onStop).not.toHaveBeenCalled()
    gate.feed(0.001, 100)
    expect(onStop).toHaveBeenCalledWith('no-speech')
  })
})
