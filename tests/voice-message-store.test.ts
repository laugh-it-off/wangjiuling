import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

let tmpDir = ''
let store: typeof import('../app/core/voice-message-store.mjs')
let closeDb: (() => void) | undefined

function wavBase64(samples: Int16Array, sampleRate = 16000): string {
  const dataSize = samples.length * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(samples[i], 44 + i * 2)
  return buf.toString('base64')
}

beforeAll(async () => {
  const root = path.join(process.cwd(), '.tmp')
  fs.mkdirSync(root, { recursive: true })
  tmpDir = fs.mkdtempSync(path.join(root, 'voice-message-test-'))
  process.env.WANGJIULING_DATA_DIR = tmpDir
  process.env.WANGJIULING_PROFILE = path.join(tmpDir, 'profile')
  vi.resetModules()
  store = await import('../app/core/voice-message-store.mjs')
  const data = await import('../app/core/data-store.mjs')
  closeDb = data.closeDb
})

afterAll(() => {
  try {
    closeDb?.()
  } catch {}
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('voice message store', () => {
  it('saves a 16kHz mono WAV locally and reads it back', () => {
    const samples = new Int16Array(3200).fill(1000)
    const audio = store.saveVoiceMessageAudio(wavBase64(samples))
    expect(audio.id).toMatch(/^[a-f0-9-]{36}$/)
    expect(audio.mime).toBe('audio/wav')
    expect(audio.durationMs).toBe(200)
    expect(store.voiceMessageFileExists(audio)).toBe(true)

    const loaded = store.readVoiceMessageAudio(audio.id)
    expect(loaded.mime).toBe('audio/wav')
    expect(loaded.base64).toBe(wavBase64(samples))
    expect(fs.existsSync(path.join(tmpDir, 'voice-messages', `${audio.id}.wav`))).toBe(true)
  })

  it('rejects invalid audio, missing files, and bad ids', () => {
    expect(() => store.saveVoiceMessageAudio('')).toThrow()
    expect(() => store.saveVoiceMessageAudio(Buffer.from('not a wav').toString('base64'))).toThrow()
    expect(() => store.readVoiceMessageAudio('../outside')).toThrow()
    expect(() => store.readVoiceMessageAudio('00000000-0000-4000-8000-000000000000')).toThrow()
    expect(store.normalizeVoiceAudio({ id: 'bad', mime: 'audio/wav', durationMs: 10 })).toBeNull()
  })

  it('rejects WAV files longer than 60 seconds', () => {
    const samples = new Int16Array(16000 * 61)
    expect(() => store.saveVoiceMessageAudio(wavBase64(samples))).toThrow('时长')
  })
})
