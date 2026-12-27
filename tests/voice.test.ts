import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const ttsMock = vi.hoisted(() => ({ fail: true }))

vi.mock('msedge-tts', () => ({
  OUTPUT_FORMAT: { AUDIO_24KHZ_48KBITRATE_MONO_MP3: 'mp3' },
  MsEdgeTTS: class {
    async setMetadata() {
      if (ttsMock.fail) throw new Error('network down')
    }
    async toFile() {
      if (ttsMock.fail) throw new Error('network down')
      return { audioFilePath: 'audio.mp3' }
    }
    close() {}
  }
}))

import { edgeSpeak, edgeVoiceFor, initVoice, piperSynth } from '../app/features/voice.mjs'

const piperDir = path.join(process.cwd(), 'hands', 'piper')
const hasPiper = fs.existsSync(path.join(piperDir, 'piper.exe')) &&
  fs.existsSync(path.join(piperDir, 'voices', 'zh_CN-huayan-medium.onnx'))

describe('online voice fallback', () => {
  it('defaults the online voice to Xiaoxiao', () => {
    expect(edgeVoiceFor('')).toBe('zh-CN-XiaoxiaoNeural')
    expect(edgeVoiceFor('unknown')).toBe('zh-CN-XiaoxiaoNeural')
    expect(edgeVoiceFor('zh-CN-XiaoyiNeural')).toBe('zh-CN-XiaoyiNeural')
  })

  it('does not use local/system speech when edge-tts fails', async () => {
    const sent: any[] = []
    const logs: string[] = []
    const win = {
      isDestroyed: () => false,
      webContents: {
        send: (...args: any[]) => sent.push(args)
      }
    }
    initVoice({
      getWin: () => win,
      getConfig: () => ({ rate: 1, volume: 100, voice: 'zh-CN-XiaoyiNeural' }),
      log: (line: string) => logs.push(line)
    })

    await edgeSpeak('在线语音失败测试')

    expect(sent.some(([, cmd]) => cmd?.op === 'speak')).toBe(false)
    expect(sent.some(([, cmd]) => cmd?.op === 'playTtsFile')).toBe(false)
    expect(logs.some((line) => line.includes('edge tts failed after retries: no fallback'))).toBe(
      true
    )
  })

  it.skipIf(process.platform !== 'win32' || !hasPiper)('loads Piper through relative paths from a Chinese directory', async () => {
    const sent: any[] = []
    let played: (file: string) => void = () => {}
    const win = {
      isDestroyed: () => false,
      webContents: {
        send: (...args: any[]) => {
          sent.push(args)
          if (args[1]?.op === 'playTtsFile') played(args[1].file)
        }
      }
    }
    const filePromise = new Promise<string>((resolve) => {
      played = resolve
    })
    initVoice({
      getWin: () => win,
      getConfig: () => ({ rate: 1, volume: 100, voice: 'zh-CN-XiaoyiNeural' }),
      log: () => {}
    })
    expect(piperSynth('本地语音路径测试')).toBe(true)
    let timer: NodeJS.Timeout | null = null
    const file = await Promise.race([
      filePromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('piper timeout')), 12000)
      })
    ])
    if (timer) clearTimeout(timer)
    expect(sent.some(([, cmd]) => cmd?.op === 'playTtsFile')).toBe(true)
    expect(fs.existsSync(file)).toBe(true)
    expect(fs.statSync(file).size).toBeGreaterThan(100)
    try {
      fs.rmSync(file, { force: true })
    } catch {}
  })
})
