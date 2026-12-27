import { ipcMain, screen } from 'electron'
import { MARGIN_RIGHT } from './display.mjs'
import { anchorAfterResize } from './pet-position.mjs'

export const SCALE_MIN = 0.3
export const SCALE_MAX = 1.2
const BASE_H = 400

export function initPetTransform(hooks = {}) {
  const {
    log = () => {},
    getWin = () => null,
    displayCtl,
    readConfig = () => ({}),
    trayCtl,
    consoleCtl,
    getCurrentSkin = () => null,
    hasAnim = () => false,
  petPlay = () => {},
  replyInteraction = async () => {},
  onDragInteract = () => {},
  maybeBubbleFor = () => {},
    getBehavior = () => ({}),
    getCurrentSem = () => 'state.idle',
    getInteractionModelEnabled = () => true
  } = hooks

  let modelRatio = 463 / 400
  let petScale = 0.8
  let scaleDragBase = null
  let scaleAnchor = null
  let scaleAnchorTimer = null
  let WIN_W = 344
  let WIN_H = 400
  let startupLayout = false
  let aspectTransitionAnchor = null
  let userDragging = false
  let dragTimer = null
let dragOffset = null
let dragStartedAt = 0
let dragMoved = 0
let mouseWatch = null
  let mouseHelper = null

  function getSize() {
    return { width: WIN_W, height: WIN_H }
  }

  function setSize(w, h) {
    if (Number.isFinite(Number(w))) WIN_W = Math.round(Number(w))
    if (Number.isFinite(Number(h))) WIN_H = Math.round(Number(h))
  }

  function getScale() {
    return petScale
  }

  function setScale(v) {
    const s = Number(v)
    if (Number.isFinite(s)) petScale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, s))
  }

  function setRatio(v) {
    const r = Number(v)
    if (Number.isFinite(r) && r > 0) modelRatio = r
  }

  function setStartupLayout(v) {
    startupLayout = !!v
  }

  // 切形象/重载时渲染层会先报临时宽高比（如视频未裁边时 640x360），
  // 过渡期间固定窗口左上角，等最终尺寸稳定后再解除，避免窗口来回漂移。
  function beginAspectTransition() {
    const win = getWin()
    if (!win || win.isDestroyed()) return
    const [x, y] = win.getPosition()
    aspectTransitionAnchor = { x, y }
  }

  function endAspectTransition() {
    if (!aspectTransitionAnchor) return
    aspectTransitionAnchor = null
    const win = getWin()
    if (!win || win.isDestroyed()) return
    const b = win.getBounds()
    const p = displayCtl.clampPosition(b.x, b.y, b.width, b.height)
    if (p.x !== b.x || p.y !== b.y) {
      win.setBounds({ x: p.x, y: p.y, width: b.width, height: b.height }, false)
    }
  }

  // 允许的窗口尺寸范围：按缩放上下限算，不能锁成"启动时的尺寸"
  function updateSizeLimits() {
    const win = getWin()
    if (!win || win.isDestroyed()) return
    const minH = Math.round(BASE_H * SCALE_MIN)
    const maxH = Math.round(BASE_H * SCALE_MAX)
    win.setMinimumSize(Math.round(minH * modelRatio), minH)
    win.setMaximumSize(Math.round(maxH * modelRatio), maxH)
  }

  function applyScale(next, keepOrigin = false, persist = true) {
    const s = Math.min(SCALE_MAX, Math.max(SCALE_MIN, next))
    petScale = s
    const win = getWin()
    if (!win || win.isDestroyed()) return
    const h = Math.round(BASE_H * s)
    const w = Math.max(90, Math.round(h * modelRatio))

    if (keepOrigin && aspectTransitionAnchor) {
      WIN_H = h
      WIN_W = w
      try {
        win.setBounds({ x: aspectTransitionAnchor.x, y: aspectTransitionAnchor.y, width: w, height: h }, false)
      } catch {}
      if (persist) displayCtl.schedulePersist()
      if (trayCtl) trayCtl.scheduleTrayMenu()
      if (consoleCtl) consoleCtl.broadcastConsoleState()
      log(`scale -> ${Math.round(s * 100)}% (${w}x${h}) transition anchor`)
      return
    }

    const b = win.getBounds()
    const { display } = displayCtl.displayFor(b)
    const wa = display ? display.workArea : screen.getPrimaryDisplay().workArea
    const gapRight = wa.x + wa.width - (b.x + b.width)
    const gapBottom = wa.y + wa.height - (b.y + b.height)
    const gapLeft = b.x - wa.x
    const gapTop = b.y - wa.y

    // 贴边距离跟着缩放走：缩小后边距也变小，不然看着"离边很远"
    const gap = Math.max(2, Math.round(MARGIN_RIGHT * s))
    const near = Math.max(24, MARGIN_RIGHT * 4)

    let x = b.x
    let y = b.y
    if (keepOrigin && startupLayout) {
      // 启动时渲染层会先报一个临时宽高比，别按临时窗口贴右边；
      // 用配置里的 dx/dy 保持用户上次拖到的位置。
      const saved = readConfig()?.window || {}
      const sdx = Number.isFinite(saved.dx) ? saved.dx : -gap
      const sdy = Number.isFinite(saved.dy) ? saved.dy : -gap
      x = wa.x + wa.width - w + sdx
      y = wa.y + wa.height - h + sdy
    } else if (keepOrigin) {
      // 切形象/渲染层回报宽高比：贴边时保持原来的边缘距离，避免 Windows 在扩宽时
      // 把窗口自动往左推；不能把原本离边还有一段距离的窗口吸到固定边距，否则
      // 拖动放下后会被拉走一截。
      scaleAnchor = null
      if (scaleAnchorTimer) {
        clearTimeout(scaleAnchorTimer)
        scaleAnchorTimer = null
      }
      const anchored = anchorAfterResize(
        { x: b.x, y: b.y, width: b.width, height: b.height },
        { width: w, height: h },
        wa,
        { gap, near }
      )
      x = anchored.x
      y = anchored.y
    } else {
      // 一次连续缩放（滚轮/滑块）用同一个锚点，避免每 1% 都按新窗口重算导致漂移
      if (!scaleAnchor) {
        scaleAnchor = { cx: b.x + b.width / 2, bottom: b.y + b.height }
      }
      if (scaleAnchorTimer) clearTimeout(scaleAnchorTimer)
      scaleAnchorTimer = setTimeout(() => {
        scaleAnchor = null
        scaleAnchorTimer = null
      }, 350)

      if (gapRight <= near) x = wa.x + wa.width - w - gap
      else if (gapLeft <= near) x = wa.x + gap
      else x = Math.round(scaleAnchor.cx - w / 2)

      if (gapBottom <= near) y = wa.y + wa.height - h - gap
      else if (gapTop <= near) y = wa.y + gap
      // 以本次缩放的脚底为锚点，人物向上/向下长，脚底不跑
      else y = Math.round(scaleAnchor.bottom - h)
    }

    WIN_H = h
    WIN_W = w
    const p = displayCtl.clampPosition(x, y, w, h)
    win.setBounds({ x: p.x, y: p.y, width: w, height: h }, false)
    if (persist) displayCtl.schedulePersist()
    if (trayCtl) trayCtl.scheduleTrayMenu()
    if (consoleCtl) consoleCtl.broadcastConsoleState()
    log(`scale -> ${Math.round(s * 100)}% (${w}x${h}) gap=${gap}`)
  }

  ipcMain.on('scale:by', (_e, delta) => {
    const d = Number(delta)
    if (!isFinite(d) || d === 0) return
    applyScale(petScale + (d < 0 ? 0.01 : -0.01))
  })

  ipcMain.on('scale:drag:start', () => {
    scaleDragBase = petScale
  })

  ipcMain.on('scale:drag', (_e, dy) => {
    const d = Number(dy)
    if (scaleDragBase === null || !isFinite(d)) return
    // 每 5px 变化 1%
    applyScale(scaleDragBase - d * 0.002)
  })

  ipcMain.on('scale:drag:end', () => {
    scaleDragBase = null
  })

  ipcMain.on('scale:set', (_e, v) => {
    const n = Number(v)
    if (Number.isFinite(n)) applyScale(n / 100)
  })

  ipcMain.on('resize:aspect', (_e, ratio) => {
    const r = Number(ratio)
    if (!isFinite(r) || r <= 0) return
    modelRatio = r
    updateSizeLimits()
    applyScale(petScale, true, false)
  })

  async function ensureMouseHelper() {
    if (mouseHelper) return mouseHelper
    const mod = await import('../../dist/hands/helper.js')
    const h = new mod.Helper()
    await h.start()
    mouseHelper = h
    return h
  }

  function stopMouseWatch() {
    const token = mouseWatch
    if (!token) return
    mouseWatch = null
    token.stopped = true
    if (token.timer) {
      clearTimeout(token.timer)
      token.timer = null
    }
  }

  // pointerup 可能被截图工具/其他全局热键抢走；拖拽期间用系统鼠标按键状态兜底，
  // 发现左键已经松开就结束拖拽，不让窗口继续跟着光标走。
  async function startMouseWatch() {
    if (mouseWatch) return
    const token = { stopped: false, misses: 0, timer: null }
    mouseWatch = token
    try {
      const helper = await ensureMouseHelper()
      if (token.stopped) return
      const poll = async () => {
        if (token.stopped) return
        let state
        try {
          state = await helper.call({ cmd: 'mouseState' }, 2000)
        } catch (e) {
          if (!token.stopped) log('drag mouse watch stopped: ' + (e && e.message ? e.message : e))
          if (mouseWatch === token) mouseWatch = null
          token.stopped = true
          return
        }
        if (token.stopped) return
        if (state && state.leftDown) {
          token.misses = 0
        } else {
          token.misses += 1
          if (token.misses >= 2) {
            if (mouseWatch === token) mouseWatch = null
            token.stopped = true
            log('drag end: mouse button released (watchdog)')
            finishDrag('mouse-up-lost')
            return
          }
        }
        token.timer = setTimeout(poll, 120)
      }
      token.timer = setTimeout(poll, 100)
    } catch (e) {
      if (mouseWatch === token) mouseWatch = null
      token.stopped = true
      log('drag mouse watch unavailable: ' + (e && e.message ? e.message : e))
    }
  }

  function finishDrag(reason = '') {
    stopMouseWatch()
    const wasDragging = userDragging
    userDragging = false
    if (dragTimer) {
      clearInterval(dragTimer)
      dragTimer = null
    }
    dragOffset = null
    if (!wasDragging) return
    const wasRealDrag = dragMoved >= 5
    dragMoved = 0
    if (getCurrentSem() === 'emote.dragged' && !getBehavior().sleeping) {
      petPlay('state.idle', { fall: true })
    }
    // 真正拖动（不是短按）只在这里算一次抚摸，避免和点击重复加心情。
    if (wasRealDrag) {
      try {
        onDragInteract()
      } catch (e) {
        log('drag interact failed: ' + (e && e.message ? e.message : e))
      }
    }
    displayCtl.savePosition()
    if (reason && reason !== 'pointerup') log('drag end: ' + reason)
  }

  ipcMain.on('drag:start', () => {
    const win = getWin()
    if (!win || dragTimer) return
    const p = screen.getCursorScreenPoint()
    const [wx, wy] = win.getPosition()
    dragOffset = { x: p.x - wx, y: p.y - wy }
    dragStartedAt = Date.now()
    dragMoved = 0
    userDragging = true
    startupLayout = false
    let dragShown = false
    let last = { x: p.x, y: p.y }
    dragTimer = setInterval(() => {
      const w = getWin()
      if (!w || w.isDestroyed()) return
      // 兜底：mouseup 丢了也不让窗口永远跟着鼠标
      if (Date.now() - dragStartedAt > 60000) {
        finishDrag('timeout')
        return
      }
      const c = screen.getCursorScreenPoint()
      if (c.x === last.x && c.y === last.y) return
      dragMoved += Math.hypot(c.x - last.x, c.y - last.y)
      last = { x: c.x, y: c.y }
      // 单击也会触发 drag:start；稍微移动就算拖拽，尽快切到“被拖起”的动画，避免点击被当成拖拽
      if (!dragShown && Math.hypot(c.x - p.x, c.y - p.y) >= 2) {
        dragShown = true
        const currentSkin = getCurrentSkin()
        if (currentSkin && currentSkin.renderer === 'sprite') {
          const interactionModelEnabled = getInteractionModelEnabled()
          const hasDraggedAnim = hasAnim('emote.dragged')
          if (hasDraggedAnim) {
            petPlay('emote.dragged', {
              manual: true,
              loop: true,
              hold: true,
              silentBubble: interactionModelEnabled
            })
          }
          if (interactionModelEnabled) {
            void replyInteraction('drag', () => maybeBubbleFor('emote.dragged', true, true))
          } else if (!hasDraggedAnim) {
            maybeBubbleFor('emote.dragged', true, true)
          }
          if (hasDraggedAnim) void startMouseWatch()
        }
      }
      // 关键：位置和尺寸一起设。只设位置时，分数 DPI 下 Windows 会把尺寸改成 1px，
      // 尺寸一变相机就重算，看着就是“忽大忽小”。
      w.setBounds(
        (() => {
          const raw = { x: Math.round(c.x - dragOffset.x), y: Math.round(c.y - dragOffset.y) }
          const p2 = displayCtl.clampPosition(raw.x, raw.y)
          // 被夹住时重设偏移，否则往回拖会突然跳一段
          if (p2.x !== raw.x || p2.y !== raw.y) {
            dragOffset = { x: c.x - p2.x, y: c.y - p2.y }
          }
          return { x: p2.x, y: p2.y, width: WIN_W, height: WIN_H }
        })(),
        false
      )
    }, 16)
  })

  ipcMain.on('drag:end', () => {
    finishDrag('pointerup')
  })

  return {
    getSize,
    setSize,
    getScale,
    setScale,
    getModelRatio: () => modelRatio,
    setRatio,
    setStartupLayout,
    beginAspectTransition,
    endAspectTransition,
    updateSizeLimits,
    applyScale,
    isUserDragging: () => userDragging,
    getDragOffset: () => dragOffset
  }
}
