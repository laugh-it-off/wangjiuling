import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from './data-store.mjs'

const VOICE_DIR = path.join(DATA_DIR, 'voice-messages')
const ID_RE = /^[a-f0-9-]{36}$/i
const SAMPLE_RATE = 16000
const MAX_DURATION_MS = 60000

export function normalizeVoiceAudio(audio) {
  if (!audio || typeof audio !== 'object') return null
  const id = String(audio.id || '')
  const mime = String(audio.mime || '')
  const durationMs = Number(audio.durationMs)
  if (!ID_RE.test(id) || mime !== 'audio/wav') return null
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > MAX_DURATION_MS) return null
  return { id, mime, durationMs: Math.round(durationMs) }
}

function wavDurationMs(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) throw new Error('WAV 文件过短')
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('不是有效的 WAV 文件')
  }
  const channels = buf.readUInt16LE(22)
  const sampleRate = buf.readUInt32LE(24)
  const bits = buf.readUInt16LE(34)
  const dataSize = buf.readUInt32LE(40)
  if (channels !== 1 || sampleRate !== SAMPLE_RATE || bits !== 16) {
    throw new Error('WAV 必须是 16kHz 单声道 16 位')
  }
  if (dataSize <= 0 || dataSize !== buf.length - 44) throw new Error('WAV 数据长度不符')
  const durationMs = Math.round((dataSize / 2 / SAMPLE_RATE) * 1000)
  if (durationMs <= 0 || durationMs > MAX_DURATION_MS) throw new Error('语音消息时长超出范围')
  return durationMs
}

export function saveVoiceMessageAudio(base64) {
  const clean = String(base64 || '').replace(/^data:audio\/wav;base64,/, '')
  if (!clean || clean.length > 3_200_000) throw new Error('语音消息为空或过大')
  const buf = Buffer.from(clean, 'base64')
  const durationMs = wavDurationMs(buf)
  fs.mkdirSync(VOICE_DIR, { recursive: true })
  const id = crypto.randomUUID()
  fs.writeFileSync(path.join(VOICE_DIR, `${id}.wav`), buf)
  return { id, mime: 'audio/wav', durationMs }
}

export function readVoiceMessageAudio(id) {
  const cleanId = String(id || '')
  if (!ID_RE.test(cleanId)) throw new Error('语音消息编号无效')
  const file = path.join(VOICE_DIR, `${cleanId}.wav`)
  if (!fs.existsSync(file)) throw new Error('语音消息文件不存在')
  return { mime: 'audio/wav', base64: fs.readFileSync(file).toString('base64') }
}

export function voiceMessageFileExists(audio) {
  const clean = normalizeVoiceAudio(audio)
  if (!clean) return false
  return fs.existsSync(path.join(VOICE_DIR, `${clean.id}.wav`))
}
