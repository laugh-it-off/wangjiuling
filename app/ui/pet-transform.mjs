import { ipcMain, screen } from 'electron'
import { MARGIN_RIGHT } from './display.mjs'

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
    getInteractionModelEnabled = () => true,
    onScaleChanged = () => {}
  } = hooks

  let modelRatio = 463 / 400
  let idleAspect = modelRatio
  let windowAnchor = { x: 0.5, y: 1 }
  let petScale = 0.8
  let scaleDragBase = null
  let scaleAnchor = null
  let scaleAnchorTimer = null
  let WIN_W = 344
  let WIN_H = 400
  let startupLayout = false
  let aspectTransitionAnchor = null
  let windowHeightFactor = 1
  let windowAllowOverflow = false
  let userDragging = false
  let dragTimer = null
  // 指针相对当前窗口内待机锚点的偏移；缩放或换形象时锚点坐标不移动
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

  function normalizeAnchor(anchor) {
    if (!anchor || typeof anchor !== 'object') return null
    const x = Number(anchor.x)
    const y = Number(anchor.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) }
  }

  function idleFrameSize() {
    const height = Math.max(1, Math.round(BASE_H * petScale))
    const width = Math.max(90, Math.round(height * idleAspect))
    return { width, height }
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

  // 切形象/重载时渲染层会先报新的画布宽高比，
  // 过渡期间固定画面中心线和脚底，等最终尺寸稳定后再解除，避免窗口左右漂移。
  function beginAspectTransition() {
    const win = getWin()
    if (!win || win.isDestroyed()) return
    const b = win.getBounds()
    windowHeightFactor = 1
    windowAllowOverflow = false
    aspectTransitionAnchor = {
      x: b.x + b.width * windowAnchor.x,
      y: b.y + b.height * windowAnchor.y
    }
  }

  function endAspectTransition() {
    if (!aspectTransitionAnchor) return
    aspectTransitionAnchor = null
    const win = getWin()
    if (!win || win.isDestroyed()) return
    const b = win.getBounds()
    if (!windowAllowOverflow) {
      const p = displayCtl.clampPosition(b.x, b.y, b.width, b.height)
      if (p.x !== b.x || p.y !== b.y) {
        win.setBounds({ x: p.x, y: p.y, width: b.width, height: b.height }, false)
      }
    }
    try {
      displayCtl.schedulePersist()
    } catch {}
  }

  // 允许的窗口尺寸范围：按缩放上下限算，不能锁成"启动时的尺寸"
  function updateSizeLimits() {
    const win = getWin()
    if (!win || win.isDestroyed()) return
    const minH = Math.round(BASE_H * SCALE_MIN * windowHeightFactor)
    const maxH = Math.round(BASE_H * SCALE_MAX * windowHeightFactor)
    win.setMinimumSize(Math.round(minH * modelRatio), minH)
    win.setMaximumSize(Math.round(maxH * modelRatio), maxH)
  }

  function applyScale(next, keepOrigin = false, persist = true, anchor = null) {
    const s = Math.min(SCALE_MAX, Math.max(SCALE_MIN, next))
    petScale = s
    const win = getWin()
    if (!win || win.isDestroyed()) return
    const h = Math.round(BASE_H * s * windowHeightFactor)
    const w = Math.max(90, Math.round(h * modelRatio))
    const oldAnchor = windowAnchor
    const nextAnchor = normalizeAnchor(anchor) || oldAnchor

    if (keepOrigin && aspectTransitionAnchor) {
      const anchored = {
        x: Math.round(aspectTransitionAnchor.x - w * nextAnchor.x),
        y: Math.round(aspectTransitionAnchor.y - h * nextAnchor.y)
      }
      const p = windowAllowOverflow
        ? anchored
        : displayCtl.clampPosition(anchored.x, anchored.y, w, h)
      windowAnchor = nextAnchor
      WIN_H = h
      WIN_W = w
      try {
        win.setBounds({ x: p.x, y: p.y, width: w, height: h }, false)
      } catch {}
      try {
        onScaleChanged()
      } catch {}
      if (persist) displayCtl.schedulePersist()
      if (trayCtl) trayCtl.scheduleTrayMenu()
      if (consoleCtl) consoleCtl.broadcastConsoleState()
      log(`scale -> ${Math.round(s * 100)}% (${w}x${h}) transition anchor`)
      return
    }

    const b = win.getBounds()
    const oldAnchorScreen = {
      x: b.x + b.width * oldAnchor.x,
      y: b.y + b.height * oldAnchor.y
    }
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
      x = Math.round(oldAnchorScreen.x - w * nextAnchor.x)
      y = Math.round(oldAnchorScreen.y - h * nextAnchor.y)
    } else if (keepOrigin) {
      // 渲染层回报宽高比：保持画面中心线和脚底不动，避免切换动作后左右跳。
      scaleAnchor = null
      if (scaleAnchorTimer) {
        clearTimeout(scaleAnchorTimer)
        scaleAnchorTimer = null
      }
      x = Math.round(oldAnchorScreen.x - w * nextAnchor.x)
      y = Math.round(oldAnchorScreen.y - h * nextAnchor.y)
    } else {
      // 一次连续缩放（滚轮/滑块）用同一个锚点，避免每 1% 都按新窗口重算导致漂移
      if (!scaleAnchor) {
        scaleAnchor = { x: oldAnchorScreen.x, y: oldAnchorScreen.y }
      }
      if (scaleAnchorTimer) clearTimeout(scaleAnchorTimer)
      scaleAnchorTimer = setTimeout(() => {
        scaleAnchor = null
        scaleAnchorTimer = null
      }, 350)

      if (windowAllowOverflow) {
        // 固定透明画布：窗口本身可以超出屏幕，只有待机可见范围需要保持在屏幕内。
        const idle = idleFrameSize()
        const fpX = scaleAnchor.x - idle.width / 2
        const fpY = scaleAnchor.y - idle.height
        const fp = displayCtl.clampPosition(fpX, fpY, idle.width, idle.height)
        x = Math.round(scaleAnchor.x - w * nextAnchor.x + fp.x - fpX)
        y = Math.round(scaleAnchor.y - h * nextAnchor.y + fp.y - fpY)
      } else {
        if (gapRight <= near) x = wa.x + wa.width - w - gap
        else if (gapLeft <= near) x = wa.x + gap
        else x = Math.round(scaleAnchor.x - w * nextAnchor.x)

        if (gapBottom <= near) y = wa.y + wa.height - h - gap
        else if (gapTop <= near) y = wa.y + gap
        else y = Math.round(scaleAnchor.y - h * nextAnchor.y)
      }
    }

    windowAnchor = nextAnchor
    WIN_H = h
    WIN_W = w
    const p = windowAllowOverflow ? { x, y } : displayCtl.clampPosition(x, y, w, h)
    win.setBounds({ x: p.x, y: p.y, width: w, height: h }, false)
    try {
      onScaleChanged()
    } catch {}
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

  ipcMain.on('resize:aspect', (_e, ratio, heightFactor, allowOverflow, anchor, footprintAspect) => {
    const r = Number(ratio)
    if (!isFinite(r) || r <= 0) return
    const f = Number(heightFactor)
    windowHeightFactor = Number.isFinite(f) && f > 0 ? Math.max(0.5, f) : 1
    windowAllowOverflow = allowOverflow === true
    const footprint = Number(footprintAspect)
    if (Number.isFinite(footprint) && footprint > 0) idleAspect = footprint
    else if (!windowAllowOverflow) idleAspect = r
    modelRatio = r
    updateSizeLimits()
    applyScale(petScale, true, false, normalizeAnchor(anchor) || { x: 0.5, y: 1 })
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
    const bounds = win.getBounds()
    dragOffset = {
      x: p.x - (bounds.x + bounds.width * windowAnchor.x),
      y: p.y - (bounds.y + bounds.height * windowAnchor.y)
    }
    dragStartedAt = Date.now()
    dragMoved = 0
    userDragging = true
    startupLayout = false
    let dragShown = false
    const tryShowDrag = () => {
      if (dragShown) return
      // 动作播放期间先只跟随鼠标移动窗口，等当前动作播完再切“被拖起”动画，
      // 否则拖动会直接打断动作，看起来像突然跳帧。
      if (getBehavior()?.animBusy) return
      dragShown = true
      const currentSkin = getCurrentSkin()
      if (currentSkin && currentSkin.renderer === 'sprite') {
        const hasDraggedAnim = hasAnim('emote.dragged')
        if (hasDraggedAnim) {
          petPlay('emote.dragged', {
            manual: true,
            loop: true,
            hold: true,
            silentBubble: true
          })
        }
        void replyInteraction('drag', () => maybeBubbleFor('emote.dragged', true, true))
        if (hasDraggedAnim) void startMouseWatch()
      }
    }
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
      const moved = c.x !== last.x || c.y !== last.y
      if (moved) {
        dragMoved += Math.hypot(c.x - last.x, c.y - last.y)
        last = { x: c.x, y: c.y }
      }
      // 单击也会触发 drag:start；稍微移动就算拖拽，尽快切到“被拖起”的动画，避免点击被当成拖拽
      if (!dragShown && Math.hypot(c.x - p.x, c.y - p.y) >= 2) tryShowDrag()
      if (!moved) return
      // 关键：位置和尺寸一起设。只设位置时，分数 DPI 下 Windows 会把尺寸改成 1px，
      // 尺寸一变相机就重算，看着就是“忽大忽小”。
      // 拖动时按待机可见范围限制边缘，固定透明画布允许部分超出屏幕；
      // 同时沿当前窗口内的“中心-脚底”锚点定位，窗口尺寸变化时桌宠中心不会偏移。
      const idle = idleFrameSize()
      const desiredIdleAnchor = { x: c.x - dragOffset.x, y: c.y - dragOffset.y }
      const rawIdleX = Math.round(desiredIdleAnchor.x - idle.width / 2)
      const rawIdleY = Math.round(desiredIdleAnchor.y - idle.height)
      const p2 = displayCtl.clampPosition(rawIdleX, rawIdleY, idle.width, idle.height)
      const idleAnchor =
        p2.x === rawIdleX && p2.y === rawIdleY
          ? desiredIdleAnchor
          : { x: p2.x + idle.width / 2, y: p2.y + idle.height }
      // 被夹住或吸回屏幕后重设锚点偏移，否则往回拖会突然跳一段
      if (p2.x !== rawIdleX || p2.y !== rawIdleY) {
        dragOffset = { x: c.x - idleAnchor.x, y: c.y - idleAnchor.y }
      }
      w.setBounds(
        {
          x: Math.round(idleAnchor.x - WIN_W * windowAnchor.x),
          y: Math.round(idleAnchor.y - WIN_H * windowAnchor.y),
          width: WIN_W,
          height: WIN_H
        },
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
    allowsOverflow: () => windowAllowOverflow,
    updateSizeLimits,
    applyScale,
    getIdleFrameSize: idleFrameSize,
    getWindowAnchor: () => windowAnchor,
    isUserDragging: () => userDragging,
    getDragOffset: () => dragOffset
  }
}
