import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { TMP_DIR } from '../core/data-store.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PIPER_STORE = path.join(__dirname, '..', '..', 'hands', 'piper')
const PIPER_DIR =
  process.env.WANGJIULING_PIPER_DIR || PIPER_STORE

let hooks = {
  getWin: () => null,
  getConfig: () => ({ rate: 1, volume: 50, voice: '' }),
  log: () => {}
}
let edgeTtsSeq = 0
let piperProc = null
let piperSeq = 0

export function initVoice(nextHooks = {}) {
  hooks = { ...hooks, ...nextHooks }
}

export function ensurePiperLink() {
  try {
    if (!fs.existsSync(path.join(PIPER_STORE, 'piper.exe'))) return
    let ok = false
    try {
      ok = fs.realpathSync(PIPER_DIR) === fs.realpathSync(PIPER_STORE)
    } catch {}
    if (ok) return
    try {
      const st = fs.lstatSync(PIPER_DIR)
      if (!st.isSymbolicLink()) return
      spawnSync('cmd.exe', ['/c', 'rmdir', PIPER_DIR], { windowsHide: true })
    } catch {}
    fs.mkdirSync(path.dirname(PIPER_DIR), { recursive: true })
    const r = spawnSync('cmd.exe', ['/c', 'mklink', '/J', PIPER_DIR, PIPER_STORE], { windowsHide: true })
    if (r.status === 0) hooks.log('piper link recreated: ' + PIPER_DIR)
    else hooks.log('piper link failed: ' + String(r.stderr || r.status))
  } catch (e) {
    hooks.log('piper link failed: ' + (e && e.message ? e.message : e))
  }
}

export function piperSynth(text) {
  const t = String(text || '').trim()
  if (!t) return false
  const exe = path.join(PIPER_DIR, 'piper.exe')
  const model = path.join(PIPER_DIR, 'voices', 'zh_CN-huayan-medium.onnx')
  if (!fs.existsSync(exe) || !fs.existsSync(model)) return false
  if (piperProc) {
    try {
      piperProc.kill()
    } catch {}
    piperProc = null
  }
  const seq = ++piperSeq
  const startedAt = Date.now()
  const dir = path.join(TMP_DIR, 'tts', 'piper', String(seq))
  const wav = path.join(dir, 'audio.wav')
  try {
    fs.mkdirSync(dir, { recursive: true })
    hooks.log(`piper start seq=${seq}`)
    // onnxruntime 打开带中文的绝对模型路径会崩；切到 piper 目录并用相对资源路径，
    // 输出文件仍可放在用户数据目录（Piper 写 WAV 路径正常）。
    const modelRelative = path.join('voices', 'zh_CN-huayan-medium.onnx')
    const ps = spawn(
      exe,
      [
        '-m',
        modelRelative,
        '-c',
        modelRelative + '.json',
        '-f',
        wav,
        '--espeak_data',
        'espeak-ng-data',
        '--length_scale',
        String(Math.max(0.5, Math.min(2, 1 / (Number(hooks.getConfig().rate) || 1))))
      ],
      { cwd: PIPER_DIR, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }
    )
    piperProc = ps
    let err = ''
    ps.stderr.on('data', (d) => {
      err += String(d)
    })
    ps.on('error', (e) => {
      if (seq === piperSeq) {
        hooks.log('piper spawn failed: ' + e.message)
        void edgeSpeak(t)
      }
    })
    ps.on('close', (code) => {
      if (seq !== piperSeq) return
      piperProc = null
      let size = 0
      try {
        size = fs.statSync(wav).size
      } catch {}
      hooks.log(`piper exit code=${code} size=${size} +${Date.now() - startedAt}ms`)
      if (code === 0 && size > 100) {
        hooks.log(`piper offline: ${wav} +${Date.now() - startedAt}ms`)
        const win = hooks.getWin()
        if (win && !win.isDestroyed()) {
          win.webContents.send('pet:do', { op: 'playTtsFile', file: wav, volume: hooks.getConfig().volume })
        }
        return
      }
      if (err) hooks.log('piper error: ' + err.slice(0, 200))
      void edgeSpeak(t)
    })
    ps.stdin.write(t.slice(0, 200) + '\n')
    ps.stdin.end()
    return true
  } catch (e) {
    hooks.log('piper synth failed: ' + (e && e.message ? e.message : e))
    return false
  }
}

export function edgeVoiceFor(sel) {
  const s = String(sel || '')
  if (/^zh-CN-[A-Za-z]+Neural$/.test(s)) return s
  const low = s.toLowerCase()
  if (low.includes('yaoyao')) return 'zh-CN-XiaoyiNeural'
  if (low.includes('kangkang')) return 'zh-CN-YunxiNeural'
  return 'zh-CN-XiaoxiaoNeural'
}

export function edgeRate(rate) {
  const pct = Math.round((Math.max(0.5, Math.min(2, Number(rate) || 1)) - 1) * 100)
  return (pct >= 0 ? '+' : '') + pct + '%'
}

const ENTITY_MAP = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodeSpeechEntities(text) {
  return String(text || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : match
    }
    return ENTITY_MAP[name.toLowerCase()] ?? match
  })
}

/**
 * 语音只读可读文本：去掉 HTML 标签/脚本/样式并解码常见实体。
 * msedge-tts 会把输入直接拼进 SSML；原始 HTML 里的 <>& 会让合成流断开。
 * 在线合成失败时现在直接不朗读，不再退回系统语音/本地音色。
 */
export function sanitizeSpeechText(raw) {
  let s = String(raw ?? '')
  s = s.replace(/<script\b[^>]*>[\s\S]*?(?:<\/script>|$)/gi, ' ')
  s = s.replace(/<style\b[^>]*>[\s\S]*?(?:<\/style>|$)/gi, ' ')
  s = s.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
  s = s.replace(/<[^>]*>/g, ' ')
  s = decodeSpeechEntities(s)
  return s.replace(/\s+/g, ' ').trim()
}

export function escapeSsmlText(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

export async function edgeSpeak(text) {
  const t = String(text || '').trim()
  if (!t) return
  const seq = ++edgeTtsSeq
  const cfg = hooks.getConfig()
  const maxAttempts = 2
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (seq !== edgeTtsSeq) return
    const startedAt = Date.now()
    const attemptLog = (label) =>
      hooks.log(`edge tts ${label} +${Date.now() - startedAt}ms (attempt=${attempt})`)
    const dir = path.join(TMP_DIR, 'tts', attempt === 1 ? String(seq) : `${seq}-retry`)
    let tts = null
    try {
      hooks.log(`edge tts start seq=${seq} attempt=${attempt} voice=${edgeVoiceFor(cfg.voice)}`)
      fs.mkdirSync(dir, { recursive: true })
      const { MsEdgeTTS, OUTPUT_FORMAT } = await import('msedge-tts')
      attemptLog('module ready')
      tts = new MsEdgeTTS()
      await tts.setMetadata(edgeVoiceFor(cfg.voice), OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3)
      attemptLog('metadata ready')
      const { audioFilePath } = await withTimeout(
        tts.toFile(dir, escapeSsmlText(t.slice(0, 200)), { rate: edgeRate(cfg.rate) }),
        15000,
        'edge tts timeout (15s)'
      )
      attemptLog('file ready')
      if (seq !== edgeTtsSeq) return
      hooks.log('edge tts: ' + audioFilePath)
      const win = hooks.getWin()
      if (win && !win.isDestroyed()) {
        win.webContents.send('pet:do', { op: 'playTtsFile', file: audioFilePath, volume: cfg.volume })
        attemptLog('sent')
      }
      return
    } catch (e) {
      if (seq !== edgeTtsSeq) return
      const msg = e && e.message ? e.message : String(e)
      hooks.log(`edge tts failed${attempt < maxAttempts ? ' (retry)' : ''}: ${msg}`)
    } finally {
      try {
        tts?.close?.()
      } catch {}
    }
    if (attempt < maxAttempts && seq === edgeTtsSeq) {
      await new Promise((resolve) => setTimeout(resolve, 350))
    }
  }
  if (seq === edgeTtsSeq) {
    hooks.log('edge tts failed after retries: no fallback')
    try {
      hooks.onTtsUnavailable?.()
    } catch {}
  }
}

export function stopVoiceEngine() {
  piperSeq++
  if (piperProc) {
    try {
      piperProc.kill()
    } catch {}
    piperProc = null
  }
  edgeTtsSeq++
}
