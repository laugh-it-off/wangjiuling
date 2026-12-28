import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ipcMain } from 'electron'
import { createAsrClient } from '../core/asr-client.mjs'
import { createVoiceSession } from '../core/voice-input.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const WORKER_PATH = path.join(__dirname, '..', 'workers', 'asr-worker.mjs')
const MODEL_DIR =
  process.env.WANGJIULING_ASR_DIR ||
  path.join(__dirname, '..', '..', 'hands', 'asr-models', 'sensevoice-small-int8')

function toInt16(payload) {
  if (payload instanceof Int16Array) return payload
  if (payload instanceof ArrayBuffer) return new Int16Array(payload)
  if (ArrayBuffer.isView(payload)) {
    return new Int16Array(payload.buffer, payload.byteOffset, Math.floor(payload.byteLength / 2))
  }
  if (typeof payload === 'string') {
    try {
      const buf = Buffer.from(payload, 'base64')
      const len = Math.floor(buf.length / 2)
      const out = new Int16Array(len)
      for (let i = 0; i < len; i++) out[i] = buf.readInt16LE(i * 2)
      return out
    } catch {
      return null
    }
  }
  return null
}

/**
 * P5 半双工语音输入主进程入口。
 * 音频只在主进程内存里累积，交给 ASR worker 后丢弃；不写磁盘、不写日志、不上传。
 */
export function initVoiceInput(hooks = {}) {
  const {
    log = () => {},
    getConsoleWin = () => null,
    getPetWin = () => null,
    getTtsBusy = () => false,
    stopTts = () => {}
  } = hooks

  let client = null
  let watchedConsole = null
  let petMicOn = false

  function modelReady() {
    return (
      fs.existsSync(path.join(MODEL_DIR, 'model.int8.onnx')) &&
      fs.existsSync(path.join(MODEL_DIR, 'tokens.txt'))
    )
  }

  function ensureClient() {
    if (!client) {
      client = createAsrClient({
        workerPath: WORKER_PATH,
        workerData: { modelDir: MODEL_DIR },
        log: (message) => log('voice asr: ' + message),
        initTimeoutMs: 90000,
        requestTimeoutMs: 60000
      })
    }
    return client
  }

  function consoleWindow() {
    const win = getConsoleWin()
    return win && !win.isDestroyed() ? win : null
  }

  function sendConsoleState(state) {
    const win = consoleWindow()
    if (!win) return
    try {
      win.webContents.send('console:voice:state', state)
    } catch {}
  }

  function sendConsolePartial(text) {
    const win = consoleWindow()
    if (!win) return
    try {
      win.webContents.send('console:voice:partial', String(text || ''))
    } catch {}
  }

  function setPetMic(on) {
    if (petMicOn === on) return
    petMicOn = on
    try {
      const win = getPetWin()
      if (win && !win.isDestroyed()) {
        win.webContents.send('pet:do', { op: 'micState', on })
      }
    } catch {}
  }

  function isConsoleSender(event) {
    const win = consoleWindow()
    return !!(win && event && event.sender === win.webContents)
  }

  const session = createVoiceSession({
    transcribe: (samples, sampleRate) => ensureClient().transcribe(samples, sampleRate),
    transcribePartial: (samples, sampleRate) => ensureClient().transcribe(samples, sampleRate),
    onPartial: (text) => sendConsolePartial(text),
    isTtsPlaying: () => !!getTtsBusy(),
    modelReady,
    onState: (state) => {
      setPetMic(state.state === 'recording')
      sendConsoleState(state)
    }
  })

  function watchConsole() {
    const win = consoleWindow()
    if (!win || watchedConsole === win) return
    watchedConsole = win
    win.once('closed', () => {
      if (watchedConsole === win) watchedConsole = null
      session.cancel()
      setPetMic(false)
    })
  }

  ipcMain.handle('console:voice:start', (event, options) => {
    if (!isConsoleSender(event)) return { ok: false, error: '无效的控制台来源' }
    watchConsole()
    // 开始说话就先停掉当前/排队中的朗读；录音开始后 settings 会抑制新的 TTS。
    try {
      stopTts()
    } catch {}
    const result = session.start({ partial: options?.partial === true })
    if (result.ok) {
      ensureClient()
        .warmup()
        .catch((error) => log('voice asr warmup failed: ' + (error?.message || error)))
    }
    return result
  })

  ipcMain.on('console:voice:chunk', (event, payload) => {
    if (!isConsoleSender(event)) return
    const chunk = toInt16(payload)
    if (!chunk || chunk.length > 32000) return
    session.pushChunk(chunk)
  })

  ipcMain.handle('console:voice:end', async (event) => {
    if (!isConsoleSender(event)) return { ok: false, error: '无效的控制台来源' }
    const startedAt = Date.now()
    const result = await session.end()
    if (result.ok) {
      log(`voice input: transcribed chars=${result.text.length} +${Date.now() - startedAt}ms`)
    } else if (!result.canceled) {
      log(`voice input: failed (${result.error || 'unknown'}) +${Date.now() - startedAt}ms`)
    }
    return result
  })

  ipcMain.handle('console:voice:cancel', (event) => {
    if (!isConsoleSender(event)) return { ok: false, error: '无效的控制台来源' }
    return session.cancel()
  })

  ipcMain.handle('console:voice:state', (event) => {
    if (!isConsoleSender(event)) return { state: 'idle', ttsPlaying: false, modelReady: false }
    return session.getState()
  })

  return {
    broadcastState: () => sendConsoleState(session.getState()),
    isRecording: () => session.isRecording(),
    shutdown: () => {
      try {
        session.cancel()
      } catch {}
      try {
        setPetMic(false)
      } catch {}
      client?.dispose()
      client = null
    }
  }
}
