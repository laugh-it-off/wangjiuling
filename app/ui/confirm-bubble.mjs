import { BrowserWindow, ipcMain, screen } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { toDipPoint } from './screen-point.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CONFIRM_W = 260
const CONFIRM_H = 190

/**
 * 头顶确认气泡：独立、focusable:false、不抢前台焦点。
 * 样式/位置/透明度参数全部从普通气泡传入，不再在内部重复维护。
 */
export function initConfirmBubble(hooks = {}) {
  const {
    log = () => {},
    getPetWindow = () => null,
    getAnchor = () => ({ x: 0.5, top: 0.04 }),
    getOffset = () => ({ x: 0, y: 0 }),
    getOpacity = () => 0.3,
    getBubbleScale = () => 1,
    beforeShow = () => {}
  } = hooks

  let confirmWin = null
  let confirmBelow = false
  let confirmH = CONFIRM_H
  let confirmW = CONFIRM_W
  let confirmBaseH = CONFIRM_H
  let confirmBaseW = CONFIRM_W
  let confirmZoom = 1
  let confirmFollowTimer = null
  let confirmCurrent = null

  function createConfirmWindow() {
    if (confirmWin && !confirmWin.isDestroyed()) return confirmWin
    confirmWin = new BrowserWindow({
      width: CONFIRM_W,
      height: CONFIRM_H,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false,
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '..', 'confirm-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    try {
      confirmWin.setAlwaysOnTop(true, 'screen-saver')
    } catch {}
    confirmZoom = 1
    confirmWin.loadFile(path.join(__dirname, '..', 'confirm-bubble.html')).catch((e) => log('confirm bubble load: ' + e.message))
    confirmWin.webContents.on('console-message', () => {})
    return confirmWin
  }

  function applyOpacity() {
    try {
      if (!confirmWin || confirmWin.isDestroyed()) return
      const js = 'document.documentElement.style.setProperty("--bbg", "' + getOpacity() + '")'
      confirmWin.webContents.executeJavaScript(js).catch(() => {})
    } catch {}
  }

  function placeConfirm() {
    const win = getPetWindow()
    if (!win || win.isDestroyed() || !confirmWin || confirmWin.isDestroyed()) return
    const scale = Math.max(0.2, Math.min(2, Number(getBubbleScale()) || 1))
    confirmW = Math.max(1, Math.round(confirmBaseW * scale))
    confirmH = Math.max(1, Math.round(confirmBaseH * scale))
    if (Math.abs(confirmZoom - scale) > 0.001) {
      try {
        confirmWin.webContents.setZoomFactor(scale)
        confirmZoom = scale
      } catch {}
    }
    const pb = win.getBounds()
    const d = screen.getDisplayNearestPoint({ x: pb.x + Math.round(pb.width / 2), y: pb.y }).workArea
    const anchor = getAnchor() || {}
    const offset = getOffset() || {}
    const anchorTop = Math.max(0, Math.min(0.5, Number(anchor.top) || 0.04))
    let x = Math.round(pb.x + pb.width * (Number(anchor.x) || 0.5) - confirmW / 2 + (Number(offset.x) || 0))
    const gapAbove = Math.round(12 * scale)
    const gapBelow = Math.round(10 * scale)
    const aboveY = Math.round(pb.y + pb.height * anchorTop - confirmH - gapAbove + (Number(offset.y) || 0))
    const below = aboveY < d.y + 4
    let y = below ? Math.round(pb.y + pb.height + gapBelow + (Number(offset.y) || 0)) : aboveY
    x = Math.max(d.x + 4, Math.min(d.x + d.width - confirmW - 4, x))
    y = Math.max(d.y + 4, Math.min(y, d.y + d.height - confirmH - 4))
    if (below !== confirmBelow) {
      confirmWin.webContents
        .executeJavaScript(`document.body.classList.toggle('below', ${below ? 'true' : 'false'})`)
        .catch(() => {})
      confirmBelow = below
    }
    confirmWin.setBounds({ x, y, width: confirmW, height: confirmH }, false)
  }

  function hideConfirm(id) {
    if (!confirmCurrent) return
    if (id && String(id) !== confirmCurrent.id) return
    const curId = confirmCurrent.id
    confirmCurrent = null
    clearInterval(confirmFollowTimer)
    confirmFollowTimer = null
    log('confirm hide ' + curId)
    hideConfirmWindow()
    scheduleHideCheck()
    try {
      if (confirmWin && !confirmWin.isDestroyed()) confirmWin.setFocusable(false)
    } catch {}
  }

  function hideConfirmWindow() {
    try {
      if (confirmWin && !confirmWin.isDestroyed()) confirmWin.hide()
    } catch {}
  }

  /**
   * 部分 Windows 合成/录屏时序下，紧跟着 hide 的那一帧仍可能保留上一张确认卡。
   * 确认已经结束且没有新确认接管时，再补一次隐藏，避免旧卡和普通气泡同时出现。
   */
  function scheduleHideCheck() {
    setTimeout(() => {
      if (confirmCurrent) return
      let wasVisible = false
      try {
        wasVisible = !!(confirmWin && !confirmWin.isDestroyed() && confirmWin.isVisible())
      } catch {}
      hideConfirmWindow()
      if (wasVisible) log('confirm hide retry (window still visible)')
    }, 80)
  }

  /** 普通气泡即将显示前调用：确认已结束但窗口还挂着时，把它收掉。 */
  function hideIdleWindow() {
    if (confirmCurrent) return
    hideConfirmWindow()
  }

  function finishConfirm(decision, extra = null) {
    const cur = confirmCurrent
    if (!cur) return
    confirmCurrent = null
    clearInterval(confirmFollowTimer)
    confirmFollowTimer = null
    log('confirm finish ' + cur.id + ' -> ' + decision)
    hideConfirmWindow()
    scheduleHideCheck()
    try {
      if (confirmWin && !confirmWin.isDestroyed()) confirmWin.setFocusable(false)
    } catch {}
    try {
      if (typeof cur.onDecision === 'function') cur.onDecision(decision, extra)
    } catch {}
  }

  function showConfirm(req, onDecision) {
    try {
      if (confirmCurrent) finishConfirm('cancel')
      beforeShow(req)
      // 先收起旧窗口再改内容/尺寸；窗口在改内容期间保持隐藏，避免旧确认卡被裁成新尺寸闪出来。
      hideConfirmWindow()
      const id = String(req && req.id ? req.id : '')
      if (!id) return false
      confirmCurrent = { id, onDecision, compact: !!req.compact }
      const win = createConfirmWindow()
      const doShow = () => {
        if (!confirmCurrent || confirmCurrent.id !== id || !win || win.isDestroyed()) return
        const noteText = String(req.note || '')
        const input = req.input && typeof req.input === 'object' ? req.input : req.input ? {} : null
        confirmBaseW = input
          ? CONFIRM_W
          : req.compact
            ? Math.max(176, Math.min(320, noteText ? noteText.length * 12 + 48 : 176))
            : CONFIRM_W
        if (input) confirmBaseH = Math.max(confirmBaseH, 160)
        else if (req.compact) confirmBaseH = Math.max(confirmBaseH, 84)
        placeConfirm()
        try {
          win.setFocusable(!!input)
        } catch {}
        const payload = {
          id,
          question: String(req.question || ''),
          details: String(req.details || ''),
          risk: String(req.risk || 'yellow'),
          badge: req.badge ? String(req.badge) : '',
          compact: !!req.compact,
          note: req.note ? String(req.note) : '',
          options: Array.isArray(req.options) ? req.options : [],
          ...(input ? { input: { ...input } } : {})
        }
        const showNow = (measured) => {
          if (!confirmCurrent || confirmCurrent.id !== id || !win || win.isDestroyed()) return
          confirmBaseH = Math.max(
            input ? 160 : req.compact ? 52 : 120,
            Math.min(640, Number(measured) || CONFIRM_H)
          )
          applyOpacity()
          placeConfirm()
          win.webContents.invalidate()
          win.showInactive()
          try {
            // 与桌宠窗口同层级后抬到最上，避免确认/暂停气泡被桌宠窗口盖住。
            win.setAlwaysOnTop(true, 'screen-saver')
            win.moveTop()
          } catch {}
          win.webContents.invalidate()
          log(`confirm show ${id} ${req.compact ? 'compact' : 'full'} ${confirmW}x${confirmH}`)
          clearInterval(confirmFollowTimer)
          confirmFollowTimer = setInterval(placeConfirm, 250)
        }
        win.webContents
          .executeJavaScript('window.setConfirm(' + JSON.stringify(payload) + ')')
          .then((h) => showNow(h))
          .catch(() => showNow(CONFIRM_H))
      }
      if (win.webContents.isLoading()) {
        let fired = false
        const fire = () => {
          if (fired) return
          fired = true
          doShow()
        }
        win.webContents.once('did-finish-load', fire)
        setTimeout(fire, 1200)
      } else {
        doShow()
      }
      return true
    } catch (e) {
      log('confirm bubble: ' + (e && e.message ? e.message : e))
      return false
    }
  }

  ipcMain.on('confirm-bubble:choice', (_e, payload) => {
    const id = String(payload && payload.id ? payload.id : '')
    const decision = String(payload && payload.decision ? payload.decision : '')
    const extra =
      payload && payload.text != null
        ? { text: String(payload.text) }
        : null
    if (!confirmCurrent || confirmCurrent.id !== id) return
    finishConfirm(decision, extra)
  })

  function isPointInside(x, y) {
    if (!confirmCurrent || !confirmWin || confirmWin.isDestroyed()) return false
    const b = confirmWin.getBounds()
    const p = toDipPoint(x, y)
    return p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height
  }

  function isCompactActive() {
    return !!(confirmCurrent && confirmCurrent.compact && confirmWin && !confirmWin.isDestroyed() && confirmWin.isVisible())
  }

  function getWindowBounds() {
    try {
      if (!confirmWin || confirmWin.isDestroyed()) return null
      return confirmWin.getBounds()
    } catch {
      return null
    }
  }

  return {
    showConfirm,
    hideConfirm,
    hideIdleWindow,
    applyOpacity,
    placeConfirm,
    isPointInside,
    isActive: () => !!confirmCurrent,
    isBlocking: () => !!(confirmCurrent && !confirmCurrent.compact),
    isCompactActive,
    getWindowBounds
  }
}
