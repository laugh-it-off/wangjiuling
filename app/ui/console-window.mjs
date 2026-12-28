import { BrowserWindow } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { consoleWindowConfigFromBounds, consoleWindowPositionFromConfig } from './console-position.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_WIDTH = 980
const CONSOLE_HEIGHT = 680
const CONSOLE_ICON = path.join(__dirname, '..', '..', 'assets', 'wangjiuling.ico')

export function initConsoleWindow(hooks = {}) {
  const {
    log = () => {},
    getState = () => ({}),
    readConfig = () => ({}),
    writeConfig = () => {},
    getDisplays = () => [],
    clampPosition = (x, y) => ({ x, y })
  } = hooks

  let consoleWin = null
  let consoleStateTimer = null

  // 只允许控制台窗口申请麦克风（P5 语音输入）；摄像头一律拒绝，其他窗口的 media 也拒绝。
  function setupMediaPermissions(win) {
    try {
      const ses = win.webContents.session
      const allowed = (wc) => !!wc && wc === win.webContents
      ses.setPermissionCheckHandler((wc, permission, _origin, details) => {
        if (permission !== 'media') return true
        if (!allowed(wc)) return false
        return details?.mediaType !== 'video'
      })
      ses.setPermissionRequestHandler((wc, permission, callback, details) => {
        if (permission !== 'media') {
          callback(true)
          return
        }
        if (!allowed(wc)) {
          callback(false)
          return
        }
        const types = Array.isArray(details?.mediaTypes) ? details.mediaTypes : []
        callback(!types.includes('video'))
      })
    } catch (e) {
      log('console media permission setup failed: ' + (e && e.message ? e.message : e))
    }
  }

  function savePosition() {
    if (!consoleWin || consoleWin.isDestroyed()) return
    try {
      const saved = consoleWindowConfigFromBounds(consoleWin.getBounds(), getDisplays())
      if (saved) writeConfig({ consoleWindow: saved })
    } catch (e) {
      log('console position save failed: ' + (e && e.message ? e.message : e))
    }
  }

  function restorePosition() {
    try {
      const cfg = readConfig()
      const pos = consoleWindowPositionFromConfig(
        cfg?.consoleWindow,
        getDisplays(),
        CONSOLE_WIDTH,
        CONSOLE_HEIGHT
      )
      if (!pos) return null
      const clamped = clampPosition(pos.x, pos.y, CONSOLE_WIDTH, CONSOLE_HEIGHT)
      return { x: Math.round(clamped.x), y: Math.round(clamped.y) }
    } catch {
      return null
    }
  }

  function openConsole(tab = 'home') {
    if (consoleWin && !consoleWin.isDestroyed()) {
      if (consoleWin.isMinimized()) consoleWin.restore()
      consoleWin.show()
      consoleWin.focus()
      consoleWin.webContents.send('console:tab', tab)
      return
    }
    const initialPosition = restorePosition()
    consoleWin = new BrowserWindow({
      width: CONSOLE_WIDTH,
      height: CONSOLE_HEIGHT,
      ...(initialPosition || {}),
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      maximizable: false,
      minimizable: true,
      hasShadow: false,
      title: '王久灵控制台',
      icon: CONSOLE_ICON,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '..', 'console-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    setupMediaPermissions(consoleWin)
    const dist = path.join(__dirname, '..', 'console-dist', 'index.html')
    const dev = process.env.WANGJIULING_CONSOLE_DEV === '1'
    const load = dev
      ? consoleWin.loadURL(`http://127.0.0.1:5173/?tab=${encodeURIComponent(tab)}`)
      : consoleWin.loadFile(dist, { query: { tab } })
    load.catch((e) => log('console load: ' + e.message))
    consoleWin.webContents.on('console-message', (_e, level, message) => {
      if (level >= 2) log(`[console:${level}] ${message}`)
    })
    consoleWin.webContents.on('render-process-gone', (_e, d) => {
      log('console render gone: ' + JSON.stringify(d))
      if (d && d.reason !== 'clean-exit' && consoleWin && !consoleWin.isDestroyed()) {
        setTimeout(() => {
          if (consoleWin && !consoleWin.isDestroyed()) {
            try {
              consoleWin.reload()
            } catch {}
          }
        }, 500)
      }
    })
    consoleWin.webContents.on('did-fail-load', (_e, code, desc) => log(`console load fail ${code} ${desc}`))
    consoleWin.on('app-command', (_event, command) => {
      if (command !== 'browser-backward') return
      if (consoleWin && !consoleWin.isDestroyed()) consoleWin.webContents.send('console:back')
    })
    consoleWin.once('ready-to-show', () => {
      if (consoleWin && !consoleWin.isDestroyed()) consoleWin.show()
    })
    consoleWin.on('close', () => {
      savePosition()
    })
    consoleWin.on('closed', () => {
      log('console closed')
      consoleWin = null
    })
  }

  function closeConsole() {
    if (consoleWin && !consoleWin.isDestroyed()) consoleWin.close()
  }

  function minimizeConsole() {
    if (consoleWin && !consoleWin.isDestroyed()) consoleWin.minimize()
  }

  function getConsoleWin() {
    return consoleWin
  }

  function broadcastConsoleState() {
    if (!consoleWin || consoleWin.isDestroyed()) return
    if (consoleStateTimer) return
    consoleStateTimer = setTimeout(() => {
      consoleStateTimer = null
      if (!consoleWin || consoleWin.isDestroyed()) return
      try {
        consoleWin.webContents.send('console:update', getState())
      } catch {}
    }, 120)
  }

  return { openConsole, closeConsole, minimizeConsole, getConsoleWin, broadcastConsoleState, savePosition }
}
