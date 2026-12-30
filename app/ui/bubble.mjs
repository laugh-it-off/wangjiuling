import { BrowserWindow, screen } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { initConfirmBubble } from './confirm-bubble.mjs'
import {
  BUBBLE_SCALE_MAX,
  BUBBLE_SCALE_MIN,
  avoidCompactBubble,
  bubbleScaleForState
} from './bubble-layout.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BUBBLE_W = 260
const BUBBLE_H = 100
const BUBBLE_MAX_H = 300

export function initBubble(hooks = {}) {
  const {
    log = () => {},
    getPetWindow = () => null,
    getPetScale = () => 0.8,
    getTtsEnabled = () => false,
    speakText = () => {}
  } = hooks

  let bubbleOpacity = 0.3 // 0.15~0.95，设置面板可调
  let bubbleOffset = { x: 0, y: 0 } // 气泡位置偏移（像素），设置面板可调
  let bubbleSizeMode = 'follow' // follow | manual
  let bubbleSizePercent = 100 // 手动大小，60~150
  let autoAnchor = { x: 0.5, top: 0.04 } // 渲染层上报的自动值
  let manualAnchor = null // skin.json 里的手动值，只覆盖写了的字段
  let bubbleAnchor = { x: 0.5, top: 0.04 } // 生效值（自动 + 手动合并）
  let bubbleWin = null
  let bubbleTimer = null
  let bubbleHideTimer = null
  let bubbleFollowTimer = null
  let bubbleShowSeq = 0
  let bubbleSizeLogged = false
  let bubbleBelow = false
  let bubbleW = BUBBLE_W
  let bubbleH = BUBBLE_H
  let bubbleBaseW = BUBBLE_W
  let bubbleBaseH = BUBBLE_H
  let bubbleZoom = 1
  const bubbleQueue = []
  let bubblePumping = false
  const getBubbleScale = () => bubbleScaleForState(bubbleSizeMode, getPetScale(), bubbleSizePercent)
  const confirmBubble = initConfirmBubble({
    log,
    getPetWindow,
    getAnchor: () => bubbleAnchor,
    getOffset: () => bubbleOffset,
    getOpacity: () => bubbleOpacity,
    getBubbleScale,
    beforeShow: (req) => {
      // 任务/技能控制气泡（compact）不挡普通气泡；权限确认才需要让普通气泡让位。
      if (req && req.compact) return
      try {
        if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.hide()
      } catch {}
    }
  })

  function computeAnchor() {
    const m = manualAnchor || {}
    bubbleAnchor = {
      x: typeof m.x === 'number' ? m.x : autoAnchor.x,
      top: typeof m.top === 'number' ? m.top : autoAnchor.top
    }
  }

  function setAutoAnchor(a) {
    if (!a || typeof a.x !== 'number') return
    autoAnchor = { x: a.x, top: typeof a.top === 'number' ? a.top : 0.04 }
    computeAnchor()
  }

  function resetAutoAnchor() {
    autoAnchor = { x: 0.5, top: 0.04 }
    computeAnchor()
  }

  function setManualAnchor(m) {
    manualAnchor = m && typeof m === 'object' ? m : null
    computeAnchor()
  }

  function setOpacity(v) {
    bubbleOpacity = Math.max(0.15, Math.min(0.95, Number(v)))
    applyBubbleOpacity()
  }

  function getOpacity() {
    return bubbleOpacity
  }

  function setOffset(o) {
    if (!o) return
    const ox = Number(o.x)
    const oy = Number(o.y)
    bubbleOffset = {
      x: Number.isFinite(ox) ? Math.max(-300, Math.min(300, ox)) : bubbleOffset.x,
      y: Number.isFinite(oy) ? Math.max(-300, Math.min(300, oy)) : bubbleOffset.y
    }
  }

  function getOffset() {
    return { ...bubbleOffset }
  }

  function setSizeMode(mode) {
    bubbleSizeMode = mode === 'manual' ? 'manual' : 'follow'
  }

  function getSizeMode() {
    return bubbleSizeMode
  }

  function setSizePercent(v) {
    const n = Number(v)
    if (!Number.isFinite(n)) return
    bubbleSizePercent = Math.max(
      BUBBLE_SCALE_MIN * 100,
      Math.min(BUBBLE_SCALE_MAX * 100, Math.round(n))
    )
  }

  function getSizePercent() {
    return bubbleSizePercent
  }

  function createBubbleWindow() {
    if (bubbleWin && !bubbleWin.isDestroyed()) return
    bubbleWin = new BrowserWindow({
      width: BUBBLE_W,
      height: BUBBLE_H,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false,
      hasShadow: false,
      show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false }
    })
    try {
      bubbleWin.setAlwaysOnTop(true, 'screen-saver')
    } catch {}
    bubbleWin.setIgnoreMouseEvents(true, { forward: false })
    bubbleBelow = false
    bubbleZoom = 1
    bubbleWin.loadFile(path.join(__dirname, '..', 'bubble.html')).catch((e) => log('bubble load: ' + e.message))
    bubbleWin.webContents.on('console-message', () => {})
  }

  function destroyBubbleWindow() {
    try {
      if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.destroy()
    } catch {}
    bubbleWin = null
  }

  function applyBubbleOpacity() {
    try {
      const js = 'document.documentElement.style.setProperty("--bbg", "' + bubbleOpacity + '")'
      if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.webContents.executeJavaScript(js).catch(() => {})
      confirmBubble.applyOpacity()
    } catch {}
  }

  function syncBubbleSize() {
    const scale = getBubbleScale()
    bubbleW = Math.max(1, Math.round(bubbleBaseW * scale))
    bubbleH = Math.max(1, Math.round(bubbleBaseH * scale))
    if (bubbleWin && !bubbleWin.isDestroyed()) {
      if (Math.abs(bubbleZoom - scale) > 0.001) {
        try {
          bubbleWin.webContents.setZoomFactor(scale)
          bubbleZoom = scale
        } catch {}
      }
    }
    return scale
  }

  function placeBubble() {
    const win = getPetWindow()
    if (!win || win.isDestroyed() || !bubbleWin || bubbleWin.isDestroyed()) return
    const scale = syncBubbleSize()
    const pb = win.getBounds()
    const bb = bubbleWin.getBounds()
    const d = screen.getDisplayNearestPoint({ x: pb.x + Math.round(pb.width / 2), y: pb.y }).workArea
    // 气泡窗尺寸随内容切换：文本 300x100，表情 100x100；系统/DPI 改大也按当前模式拉回
    if (!bubbleSizeLogged && (Math.abs(bb.width - bubbleW) > 8 || Math.abs(bb.height - bubbleH) > 8)) {
      bubbleSizeLogged = true
      log(`bubble size fix ${bb.width}x${bb.height} -> ${bubbleW}x${bubbleH}`)
    }
    const anchorTop = Math.max(0, Math.min(0.5, Number(bubbleAnchor.top) || 0.04))
    let x = Math.round(pb.x + pb.width * bubbleAnchor.x - bubbleW / 2 + bubbleOffset.x)
    const gapAbove = Math.round(12 * scale)
    const gapBelow = Math.round(10 * scale)
    const aboveY = Math.round(pb.y + pb.height * anchorTop - bubbleH - gapAbove + bubbleOffset.y)
    // 上方放不下就改到脚下；此时气泡内容贴窗口顶部、尖角朝上
    const below = aboveY < d.y + 4
    let y = below ? Math.round(pb.y + pb.height + gapBelow + bubbleOffset.y) : aboveY
    // 任务控制气泡还在头顶时，普通气泡叠到它上方（放不下才尝试下方），保证两者都能看见。
    const compact = confirmBubble.isCompactActive() ? confirmBubble.getWindowBounds() : null
    if (compact) {
      y = avoidCompactBubble({
        y,
        height: bubbleH,
        compact,
        workArea: d,
        gap: Math.round(8 * scale),
        petHeadTop: pb.y + pb.height * anchorTop,
        petBottom: pb.y + pb.height
      })
    }
    x = Math.max(d.x + 4, Math.min(d.x + d.width - bubbleW - 4, x))
    y = Math.max(d.y + 4, Math.min(y, d.y + d.height - bubbleH - 4))
    // 尖角方向按气泡和桌宠的实际上下关系决定，避免“气泡在脚下、尖角却朝下”。
    const bubbleModeBelow = y + bubbleH / 2 > pb.y + pb.height / 2
    if (bubbleModeBelow !== bubbleBelow) {
      bubbleWin.webContents
        .executeJavaScript(`document.body.classList.toggle('below', ${bubbleModeBelow ? 'true' : 'false'})`)
        .then(() => {
          bubbleBelow = bubbleModeBelow
          log('bubble mode: ' + (bubbleModeBelow ? 'below' : 'above'))
        })
        .catch(() => {})
    }
    bubbleWin.setBounds({ x, y, width: bubbleW, height: bubbleH }, false)
    // 万一系统不肯缩回当前高度：上方的气泡把多出来的高度从 y 里扣掉，保证内容仍贴着鱼头
    const after = bubbleWin.getBounds()
    if (!bubbleModeBelow && after.height > bubbleH + 8) {
      const extra = after.height - bubbleH
      bubbleWin.setBounds({ x: after.x, y: Math.max(d.y + 4, after.y - extra), width: bubbleW, height: bubbleH }, false)
    }
  }

  function showBubble(
    text,
    ms = 2600,
    silent = false,
    speechPriority = 1,
    talkAnimation = false
  ) {
    if (!text) return
    enqueueBubble({ text: String(text), ms, silent, speechPriority, talkAnimation })
  }

  /** 任务被停止时，丢掉尚未展示的旧进度气泡，避免停止后又显示“录屏中/开始操作”。 */
  function clearQueuedBubbles() {
    bubbleQueue.length = 0
  }

  function showStickerBubble(sticker, ms = 2200) {
    if (!sticker || !sticker.url) return
    enqueueBubble({ sticker, ms, silent: true })
  }

  function bubbleTypeMs(text) {
    const n = Array.from(String(text || '')).filter((c) => !/\s/.test(c)).length
    if (!n) return 0
    return Math.min(8000, Math.max(400, n * 60))
  }

  function bubbleTextHeight(text) {
    // 按估算行数决定窗口高度，最高 BUBBLE_MAX_H；超过最大高度的文字在气泡内自动向下滚动。
    const maxW = 218
    const lines = String(text || '')
      .split('\n')
      .reduce((n, line) => {
        let w = 0
        for (const ch of line) w += /[\u2E80-\uFFFF]/.test(ch) ? 13 : 7
        return n + Math.max(1, Math.ceil(w / maxW))
      }, 0)
    return Math.max(BUBBLE_H, Math.min(BUBBLE_MAX_H, BUBBLE_H + Math.max(0, lines - 3) * 19))
  }

  function enqueueBubble(item) {
    const win = getPetWindow()
    if (!win || win.isDestroyed() || !win.isVisible()) return
    if (bubbleQueue.length >= 6) bubbleQueue.shift()
    bubbleQueue.push(item)
    void pumpBubbleQueue()
  }

  async function pumpBubbleQueue() {
    if (bubblePumping) return
    bubblePumping = true
    try {
      while (bubbleQueue.length) {
        while (confirmBubble.isBlocking()) await new Promise((r) => setTimeout(r, 150))
        const item = bubbleQueue.shift()
        await displayBubble(item)
      }
    } finally {
      bubblePumping = false
    }
  }

  function displayBubble(item) {
    return new Promise((resolve) => {
      const win = getPetWindow()
      if (!win || win.isDestroyed() || !win.isVisible()) return resolve()
      const text = item.text || ''
      if (text && getTtsEnabled() && !item.silent) {
        speakText(
          text,
          false,
          item.speechPriority || 1,
          item.talkAnimation === true
        )
      }
      const sticker = item.sticker || null
      bubbleBaseW = sticker ? 100 : BUBBLE_W
      bubbleBaseH = sticker ? 100 : bubbleTextHeight(text)
      syncBubbleSize()
      const typeMs = sticker ? 0 : bubbleTypeMs(text)
      const seq = ++bubbleShowSeq
      log(sticker ? 'bubble sticker: ' + sticker.label : 'bubble: ' + text)
      try {
        createBubbleWindow()
        const doShow = () => {
          if (seq !== bubbleShowSeq || !bubbleWin || bubbleWin.isDestroyed()) return resolve()
          applyBubbleOpacity()
          bubbleSizeLogged = false
          placeBubble()
          try {
            const b = bubbleWin.getBounds()
            log('bubble place ' + b.x + ',' + b.y + ' ' + b.width + 'x' + b.height)
          } catch {}
          const js = sticker
            ? 'window.setSticker(' + JSON.stringify(sticker.url) + ')'
            : 'window.setBubble(' + JSON.stringify(text) + ', ' + typeMs + ')'
          const timing = bubbleWin.webContents.executeJavaScript(js).catch(() => null)
          // 确认结束后窗口若还残留一帧，普通气泡显示前再收一次，避免两卡同屏。
          try {
            if (confirmBubble && typeof confirmBubble.hideIdleWindow === 'function') confirmBubble.hideIdleWindow()
          } catch {}
          if (!bubbleWin.isVisible()) bubbleWin.showInactive()
          try {
            // 桌宠窗口在 screen-saver 层级；气泡必须同级后再抬到最上，否则会被桌宠/其他置顶窗盖住。
            bubbleWin.setAlwaysOnTop(true, 'screen-saver')
            bubbleWin.moveTop()
          } catch {}
          clearInterval(bubbleFollowTimer)
          bubbleFollowTimer = setInterval(() => {
            try {
              if (!bubbleWin || bubbleWin.isDestroyed() || !bubbleWin.isVisible()) return
              placeBubble()
            } catch {}
          }, 250)
          clearTimeout(bubbleTimer)
          clearTimeout(bubbleHideTimer)
          const readMs = Math.max(1500, item.ms || 2600)
          void timing.then((info) => {
            if (seq !== bubbleShowSeq || !bubbleWin || bubbleWin.isDestroyed()) return
            const infoType = Number(info && info.typeMs)
            const infoScroll = Number(info && info.scrollMs)
            const actualTypeMs = sticker
              ? 0
              : Math.max(typeMs, Number.isFinite(infoType) && infoType >= 0 ? infoType : 0)
            const scrollMs =
              sticker || !Number.isFinite(infoScroll) || infoScroll <= 0 ? 0 : infoScroll
            bubbleTimer = setTimeout(() => {
              try {
                if (!bubbleWin || bubbleWin.isDestroyed()) return resolve()
                bubbleWin.webContents.executeJavaScript('window.clearBubble()').catch(() => {})
                bubbleHideTimer = setTimeout(() => {
                  try {
                    if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.hide()
                    clearInterval(bubbleFollowTimer)
                    bubbleFollowTimer = null
                  } catch {}
                  bubbleHideTimer = null
                  resolve()
                }, 220)
              } catch {
                resolve()
              }
            }, actualTypeMs + scrollMs + readMs)
          })
        }
        if (bubbleWin.webContents.isLoading()) {
          let fired = false
          const fire = () => {
            if (fired) return
            fired = true
            doShow()
          }
          bubbleWin.webContents.once('did-finish-load', fire)
          setTimeout(fire, 1200)
        } else {
          doShow()
        }
      } catch (e) {
        log('bubble: ' + (e && e.message ? e.message : e))
        resolve()
      }
    })
  }

  return {
    createBubbleWindow,
    destroyBubbleWindow,
    placeBubble,
    placeConfirm: confirmBubble.placeConfirm,
    applyBubbleOpacity,
    showBubble,
    showStickerBubble,
    clearQueuedBubbles,
    showConfirm: confirmBubble.showConfirm,
    hideConfirm: confirmBubble.hideConfirm,
    isConfirmPoint: confirmBubble.isPointInside,
    setOpacity,
    getOpacity,
    setOffset,
    getOffset,
    setSizeMode,
    getSizeMode,
    setSizePercent,
    getSizePercent,
    setAutoAnchor,
    resetAutoAnchor,
    setManualAnchor
  }
}
