import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createAsrClient } from '../app/core/asr-client.mjs'

const root = process.cwd()
const modelDir = path.join(root, 'hands', 'asr-models', 'sensevoice-small-int8')
const piperDir = path.join(root, 'hands', 'piper')
const piperExe = path.join(piperDir, 'piper.exe')
const piperVoice = path.join(piperDir, 'voices', 'zh_CN-huayan-medium.onnx')
const hasModels = ['model.int8.onnx', 'tokens.txt'].every((file) => fs.existsSync(path.join(modelDir, file)))
const hasPiper =
  process.platform === 'win32' && fs.existsSync(piperExe) && fs.existsSync(piperVoice)
const tempDir = fs.mkdtempSync(path.join(root, '.tmp', 'asr-engine-test-'))

afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true })
})

function readWavPcm(filePath: string) {
  const buf = fs.readFileSync(filePath)
  const dataAt = buf.indexOf(Buffer.from('data'))
  if (dataAt < 0) throw new Error('WAV 缺少 data 段')
  const sampleRate = buf.readUInt32LE(24)
  const channels = buf.readUInt16LE(22)
  const bits = buf.readUInt16LE(34)
  const size = buf.readUInt32LE(dataAt + 4)
  if (bits !== 16 || channels !== 1) throw new Error('测试音频格式不符')
  const count = Math.floor(size / 2)
  const samples = new Float32Array(count)
  for (let i = 0; i < count; i++) samples[i] = buf.readInt16LE(dataAt + 8 + i * 2) / 32768
  return { samples, sampleRate }
}

describe('local SenseVoice ASR worker', () => {
  it.skipIf(!hasModels || !hasPiper)(
    'transcribes a short Chinese sentence synthesized by the local Huayan voice',
    async () => {
      const wavPath = path.join(tempDir, 'speech.wav')
      const synth = spawnSync(
        piperExe,
        [
          '-m',
          path.join('voices', 'zh_CN-huayan-medium.onnx'),
          '-c',
          path.join('voices', 'zh_CN-huayan-medium.onnx.json'),
          '-f',
          wavPath,
          '--espeak_data',
          'espeak-ng-data'
        ],
        {
          cwd: piperDir,
          input: '你好，今天天气怎么样？\n',
          windowsHide: true,
          timeout: 60000,
          encoding: 'utf8'
        }
      )
      expect(synth.status).toBe(0)
      const { samples, sampleRate } = readWavPcm(wavPath)
      const client = createAsrClient({
        workerPath: path.join(root, 'app', 'workers', 'asr-worker.mjs'),
        workerData: { modelDir },
        log: () => {},
        initTimeoutMs: 30000,
        requestTimeoutMs: 30000
      })
      try {
        const text = await client.transcribe(samples, sampleRate)
        expect(text).toContain('今天天气怎么样')
      } finally {
        client.dispose()
      }
    },
    60000
  )
})
