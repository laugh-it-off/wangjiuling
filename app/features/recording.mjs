import { BrowserWindow, desktopCapturer, ipcMain, screen, session } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  RECORDING_FILE,
  checkRecordingStart,
  mergeRecording,
  normalizeRecording
} from '../core/recording-core.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PARTITION = 'persist:feiyu-recorder'

/**
 * 自动录屏：Electron desktopCapturer 选源，隐藏渲染窗口用 MediaRecorder 录 MP4，
 * 分片回传主进程直接落盘。不依赖 ffmpeg；录屏失败只记日志，不影响任务。
 */
export function initRecording({ log = () => {}, consoleCtl, writeConfig = () => {} } = {}) {
  let config = normalizeRecording({})
  let active = null
  let recorderWin = null
  let recorderSession = null
  let desiredSource = null
  let pendingStartResolve = null
  let pendingStopResolve = null
  let startTimer = null
  let stopTimer = null
  let ipcReady = false

  function broadcast() {
    try {
      consoleCtl?.broadcastConsoleState?.()
    } catch {}
  }

  function clearTimers() {
    if (startTimer) {
      clearTimeout(startTimer)
      startTimer = null
    }
    if (stopTimer) {
      clearTimeout(stopTimer)
      stopTimer = null
    }
  }

  function resolvePendingStart(payload) {
    const fn = pendingStartResolve
    pendingStartResolve = null
    if (startTimer) {
      clearTimeout(startTimer)
      startTimer = null
    }
    if (fn) fn(payload || { ok: false, error: '录屏启动已结束' })
  }

  function resolvePendingStop(payload) {
    const fn = pendingStopResolve
    pendingStopResolve = null
    if (stopTimer) {
      clearTimeout(stopTimer)
      stopTimer = null
    }
    if (fn) fn(payload || { ok: false, error: '停止录屏已结束' })
  }

  function isRecorderSender(event) {
    try {
      return !!recorderWin && !recorderWin.isDestroyed() && event.sender === recorderWin.webContents
    } catch {
      return false
    }
  }

  function ensureRecorderSession() {
    if (recorderSession) return recorderSession
    recorderSession = session.fromPartition(PARTITION)
    recorderSession.setDisplayMediaRequestHandler(
      async (_request, callback) => {
        if (!desiredSource || !desiredSource.source) {
          callback(null)
          return
        }
        try {
          callback({
            video: desiredSource.source,
            ...(desiredSource.systemAudio ? { audio: 'loopback' } : {})
          })
        } catch (e) {
          log('recording source callback failed: ' + (e && e.message ? e.message : String(e)))
          callback(null)
        }
      },
      { useSystemPicker: false }
    )
    try {
      recorderSession.setPermissionRequestHandler((_wc, permission, callback) => {
        callback(permission === 'media' || permission === 'display-capture')
      })
      recorderSession.setPermissionCheckHandler(
        (_wc, permission) => permission === 'media' || permission === 'display-capture'
      )
    } catch {}
    return recorderSession
  }

  function sourceHwnd(id) {
    const m = /^window:([^:]+):/.exec(String(id || ''))
    if (!m) return 0
    const raw = m[1]
    const dec = Number(raw)
    if (Number.isFinite(dec)) return dec
    const hex = Number.parseInt(raw, 16)
    return Number.isFinite(hex) ? hex : 0
  }

  async function chooseSource(cfg, targets, targetHwnd) {
    if (cfg.mode === 'target') {
      let sources = []
      try {
        sources = await desktopCapturer.getSources({
          types: ['window'],
          thumbnailSize: { width: 1, height: 1 },
          fetchWindowIcons: false
        })
      } catch (e) {
        return {
          picked: null,
          debug: `枚举窗口失败：${e && e.message ? e.message : String(e)}`
        }
      }
      if (targetHwnd) {
        const byHwnd = sources.find((s) => sourceHwnd(s.id) === Number(targetHwnd))
        if (byHwnd) return { picked: { source: byHwnd, title: byHwnd.name || '' }, debug: '' }
      }
      const tokens = []
      for (const t of targets || []) {
        for (const token of [t.name, ...(t.aliases || []), ...(t.windows || [])]) {
          const s = String(token || '').trim()
          if (s) tokens.push(s.toLowerCase())
        }
      }
      const source = sources.find((s) => {
        const name = String(s.name || '').toLowerCase()
        return name && tokens.some((token) => name.includes(token))
      })
      if (source) return { picked: { source, title: source.name || '' }, debug: '' }
      // 目标窗口模式失败时把候选窗口记进日志，便于分辨“窗口未打开/最小化”和“标题对不上”。
      const available = sources
        .slice(0, 30)
        .map((s) => `${String(s.id || '?')}=${String(s.name || '(无标题)').slice(0, 60)}`)
        .join(' | ')
      return {
        picked: null,
        debug: `targetHwnd=${targetHwnd || 0} tokens=${tokens.join(',') || '-'} windows=${available || '空'}`
      }
    }
    let sources = []
    try {
      sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1, height: 1 },
        fetchWindowIcons: false
      })
    } catch (e) {
      return {
        picked: null,
        debug: `枚举屏幕失败：${e && e.message ? e.message : String(e)}`
      }
    }
    let primaryId = ''
    try {
      primaryId = String(screen.getPrimaryDisplay().id)
    } catch {}
    const source = sources.find((s) => s.display_id && String(s.display_id) === primaryId) || sources[0]
    return { picked: source ? { source, title: source.name || '主屏' } : null, debug: '' }
  }

  async function createRecorderWindow() {
    if (recorderWin && !recorderWin.isDestroyed()) return recorderWin
    ensureRecorderSession()
    const win = new BrowserWindow({
      show: false,
      width: 320,
      height: 240,
      skipTaskbar: true,
      focusable: false,
      webPreferences: {
        preload: path.join(__dirname, '..', 'recorder-preload.cjs'),
        partition: PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    recorderWin = win
    win.on('closed', () => {
      if (recorderWin === win) recorderWin = null
      if (active && !pendingStartResolve) active.rendererDone = true
      if (pendingStartResolve) resolvePendingStart({ ok: false, error: '录屏窗口已关闭' })
      if (pendingStopResolve) resolvePendingStop({ ok: false, error: '录屏窗口已关闭' })
    })
    await win.loadFile(path.join(__dirname, '..', 'recorder.html'))
    return win
  }

  function waitForStart(win, payload) {
    return new Promise((resolve) => {
      pendingStartResolve = resolve
      startTimer = setTimeout(() => {
        resolvePendingStart({ ok: false, error: '录屏启动超时' })
      }, 20000)
      try {
        // getDisplayMedia 需要瞬时用户手势；用 executeJavaScript 的 userGesture 触发，
        // 隐藏窗口里也能从内部启动录屏。
        win.webContents
          .executeJavaScript(`window.__startRecorder(${JSON.stringify(payload)})`, true)
          .catch((e) => {
            resolvePendingStart({ ok: false, error: e && e.message ? e.message : String(e) })
          })
      } catch (e) {
        resolvePendingStart({ ok: false, error: e && e.message ? e.message : String(e) })
      }
    })
  }

  function waitForStop(win) {
    return new Promise((resolve) => {
      pendingStopResolve = resolve
      stopTimer = setTimeout(() => {
        resolvePendingStop({ ok: false, error: '停止录屏超时' })
      }, 12000)
      try {
        win.webContents.send('recorder:stop')
      } catch (e) {
        resolvePendingStop({ ok: false, error: e && e.message ? e.message : String(e) })
      }
    })
  }

  function closeRecorderWindow() {
    const win = recorderWin
    recorderWin = null
    try {
      if (win && !win.isDestroyed()) win.destroy()
    } catch {}
  }

  function finishActiveError(message) {
    if (active && !active.writeError) active.writeError = message
    if (pendingStartResolve) resolvePendingStart({ ok: false, error: message })
    if (pendingStopResolve) resolvePendingStop({ ok: false, error: message })
  }

  if (!ipcReady) {
    ipcReady = true
    ipcMain.on('recorder:started', (event, payload) => {
      if (!isRecorderSender(event)) return
      resolvePendingStart(payload && typeof payload === 'object' ? payload : { ok: false, error: '录屏没有返回结果' })
    })
    ipcMain.on('recorder:chunk', (event, data) => {
      if (!isRecorderSender(event) || !active) return
      try {
        const buf = Buffer.from(data)
        if (!buf.length) return
        fs.appendFileSync(active.file, buf)
        active.bytes = (active.bytes || 0) + buf.length
      } catch (e) {
        finishActiveError('录屏写文件失败：' + (e && e.message ? e.message : String(e)))
      }
    })
    ipcMain.on('recorder:done', (event, payload) => {
      if (!isRecorderSender(event)) return
      const hadStop = !!pendingStopResolve
      resolvePendingStop(payload && typeof payload === 'object' ? payload : { ok: true })
      if (!hadStop && !pendingStartResolve && active) {
        active.rendererDone = true
        finishActiveError('录屏渲染进程提前结束')
      }
    })
    ipcMain.on('recorder:error', (event, message) => {
      if (!isRecorderSender(event)) return
      const text = String(message || '录屏失败').slice(0, 300)
      log('recording renderer error: ' + text)
      finishActiveError(text)
    })
    ipcMain.handle('console:recording:set', (_e, patch) => {
      config = mergeRecording(config, patch)
      writeConfig({ recording: config })
      broadcast()
      return { ok: true, recording: getState() }
    })
  }

  async function startForTask({ taskId = '', runsDir = '', targets = [], targetHwnd = 0 } = {}) {
    if (active) {
      return { started: false, reason: '已经有一次录屏在运行' }
    }
    const allowed = checkRecordingStart(config, targets)
    if (!allowed.start) {
      log(`recording skipped: ${allowed.reason}`)
      return { started: false, reason: allowed.reason }
    }
    if (!runsDir) {
      log('recording skipped: 没有任务运行目录')
      return { started: false, reason: '没有任务运行目录' }
    }
    let picked = null
    let pickDebug = ''
    const attempts = config.mode === 'target' && targetHwnd ? 3 : 1
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const chosen = await chooseSource(config, targets, targetHwnd)
        picked = chosen?.picked || null
        pickDebug = chosen?.debug || ''
      } catch (e) {
        log('recording choose source failed: ' + (e && e.message ? e.message : String(e)))
      }
      if (picked) break
      if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 300))
    }
    if (!picked) {
      const reason = config.mode === 'target' ? '目标窗口未找到，未录屏' : '找不到可录制的屏幕，未录屏'
      log('recording skipped: ' + reason + (pickDebug ? ` (${pickDebug})` : ''))
      return { started: false, reason }
    }
    let file = ''
    try {
      fs.mkdirSync(runsDir, { recursive: true })
      file = path.join(runsDir, RECORDING_FILE)
      fs.writeFileSync(file, Buffer.alloc(0))
    } catch (e) {
      const reason = '无法创建录屏文件：' + (e && e.message ? e.message : String(e))
      log(reason)
      return { started: false, reason }
    }
    let win = null
    try {
      win = await createRecorderWindow()
    } catch (e) {
      log('recording window failed: ' + (e && e.message ? e.message : String(e)))
      return { started: false, reason: '录屏窗口创建失败' }
    }
    const startedAt = new Date().toISOString()
    active = {
      taskId,
      file,
      startedAt,
      startedMs: Date.now(),
      bytes: 0,
      mode: config.mode,
      sourceTitle: picked.title || '',
      writeError: ''
    }
    desiredSource = { source: picked.source, systemAudio: config.systemAudio }
    broadcast()
    const started = await waitForStart(win, {
      systemAudio: config.systemAudio,
      microphone: config.microphone
    })
    if (!started || started.ok === false) {
      const reason = String(started?.error || '录屏启动失败').slice(0, 300)
      log('recording start failed: ' + reason)
      active = null
      desiredSource = null
      closeRecorderWindow()
      try {
        fs.rmSync(file, { force: true })
      } catch {}
      broadcast()
      return { started: false, reason }
    }
    active.warning = String(started.warning || '')
    active.hasVideo = started.hasVideo !== false
    active.hasAudio = !!started.hasAudio
    active.hasMic = !!started.hasMic
    active.mime = String(started.mime || '')
    log(
      `recording start: task=${taskId} source=${config.mode}/${active.sourceTitle || '-'} audio=${active.hasAudio ? 'system' : '-'} mic=${active.hasMic ? 'on' : 'off'} mime=${active.mime || '-'}`
    )
    broadcast()
    return {
      started: true,
      file,
      relativeFile: RECORDING_FILE,
      startedAt: active.startedAt,
      mode: active.mode,
      sourceTitle: active.sourceTitle,
      warning: active.warning
    }
  }

  async function stopForTask() {
    const rec = active
    if (!rec) return null
    let payload = { ok: true }
    if (recorderWin && !recorderWin.isDestroyed() && !rec.rendererDone) {
      payload = await waitForStop(recorderWin)
    } else {
      payload = { ok: false, error: rec.rendererDone ? rec.writeError || '录屏渲染进程提前结束' : '录屏窗口已关闭' }
    }
    const finishedAt = new Date().toISOString()
    const durationMs = Math.max(0, Date.now() - (rec.startedMs || Date.now()))
    let size = 0
    try {
      size = fs.statSync(rec.file).size
    } catch {}
    let error = ''
    if (payload?.ok === false) error = String(payload.error || '停止录屏失败')
    else if (rec.writeError) error = String(rec.writeError)
    else if (!size) error = '录屏文件为空'
    const result = {
      ok: !error,
      file: rec.file,
      relativeFile: RECORDING_FILE,
      size,
      startedAt: rec.startedAt,
      finishedAt,
      durationMs,
      mode: rec.mode,
      sourceTitle: rec.sourceTitle,
      hasAudio: !!rec.hasAudio,
      hasMic: !!rec.hasMic,
      mime: rec.mime || '',
      warning: String(payload?.warning || rec.warning || ''),
      error
    }
    if (error) log(`recording stop error: ${error}`)
    else log(`recording saved: ${path.basename(rec.file)} size=${size} duration=${durationMs}ms`)
    active = null
    desiredSource = null
    clearTimers()
    closeRecorderWindow()
    broadcast()
    return result
  }

  function getState() {
    return {
      ...config,
          active: active
            ? {
                taskId: active.taskId,
                startedAt: active.startedAt,
                file: RECORDING_FILE,
            mode: active.mode,
            sourceTitle: active.sourceTitle
          }
        : null
    }
  }

  function applyConfig(cfg = {}) {
    config = normalizeRecording(cfg && typeof cfg === 'object' ? cfg.recording : {})
  }

  function setConfig(patch) {
    config = mergeRecording(config, patch)
    log(
      `recording config: enabled=${config.enabled} mode=${config.mode} systemAudio=${config.systemAudio} microphone=${config.microphone} active=${active ? 'yes' : 'no'}`
    )
    writeConfig({ recording: config })
    broadcast()
    return { ok: true, recording: getState() }
  }

  async function shutdown() {
    if (!active) return
    try {
      await stopForTask()
    } catch (e) {
      log('recording shutdown failed: ' + (e && e.message ? e.message : String(e)))
    }
  }

  return {
    applyConfig,
    getState,
    setConfig,
    startForTask,
    stopForTask,
    shutdown,
    isActive: () => !!active
  }
}
