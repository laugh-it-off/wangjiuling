import { screen } from 'electron'

export const MARGIN_RIGHT = 6
export const MARGIN_BOTTOM = 6

export function initDisplayControl(hooks = {}) {
  const {
    log = () => {},
    readConfig = () => ({}),
    writeConfig = () => {},
    configPath = () => '',
    getWin = () => null,
    getSize = () => ({ width: 344, height: 400 }),
    getScale = () => 0.8,
    getWindowAnchor = null,
    getIdleFrameSize = null
  } = hooks

  function displays() {
    return screen.getAllDisplays().map((d) => ({
      id: String(d.id),
      bounds: d.bounds,
      workArea: d.workArea,
      scale: d.scaleFactor,
      primary: d.id === screen.getPrimaryDisplay().id
    }))
  }

  function displayById(id) {
    if (id === undefined || id === null) return null
    return displays().find((d) => d.id === String(id)) || null
  }

  function intersectArea(a, b) {
    const x1 = Math.max(a.x, b.x)
    const y1 = Math.max(a.y, b.y)
    const x2 = Math.min(a.x + a.width, b.x + b.width)
    const y2 = Math.min(a.y + a.height, b.y + b.height)
    return Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  }

  function displayFor(rect) {
    let best = null
    let bestArea = 0
    for (const d of displays()) {
      const area = intersectArea(rect, d.workArea)
      if (area > bestArea) {
        bestArea = area
        best = d
      }
    }
    return { display: best, area: bestArea }
  }

  // 目标屏：记住的那块还在就用它，没了回主屏
  function targetDisplay() {
    const cfg = readConfig()
    return displayById(cfg?.window?.displayId) || screen.getPrimaryDisplay()
  }

  // 把窗口夹回可见区域：以所有屏幕的整体外边界为准，拖到边就停，不弹跳。
  // 允许跨屏、允许停在屏幕接缝上；只有整窗落进多屏之间的死区时才挪到最近的工作区。
  function clampPosition(x, y, w = getSize().width, h = getSize().height) {
    const ds = displays()
    if (!ds.length) return { x, y }

    const minX = Math.min(...ds.map((d) => d.workArea.x))
    const minY = Math.min(...ds.map((d) => d.workArea.y))
    const maxX = Math.max(...ds.map((d) => d.workArea.x + d.workArea.width))
    const maxY = Math.max(...ds.map((d) => d.workArea.y + d.workArea.height))

    let nx = Math.min(Math.max(x, minX), Math.max(minX, maxX - w))
    let ny = Math.min(Math.max(y, minY), Math.max(minY, maxY - h))

    // 死区检查：整窗几乎没落在任何一块屏上，就挪进最近的工作区
    const rect = { x: nx, y: ny, width: w, height: h }
    let inside = 0
    for (const d of ds) inside += intersectArea(rect, d.workArea)
    if (inside < 0.15 * w * h) {
      const cx = nx + w / 2
      const cy = ny + h / 2
      let best = ds[0]
      let bestDist = Infinity
      for (const d of ds) {
        const wa = d.workArea
        const px = Math.min(Math.max(cx, wa.x), wa.x + wa.width)
        const py = Math.min(Math.max(cy, wa.y), wa.y + wa.height)
        const dist = (px - cx) * (px - cx) + (py - cy) * (py - cy)
        if (dist < bestDist) {
          bestDist = dist
          best = d
        }
      }
      const wa = best.workArea
      nx = Math.min(Math.max(nx, wa.x), Math.max(wa.x, wa.x + wa.width - w))
      ny = Math.min(Math.max(ny, wa.y), Math.max(wa.y, wa.y + wa.height - h))
    }

    // 1px 级别的取整差不要来回纠正，避免日志刷屏和画面抖
    if (Math.abs(nx - x) <= 1 && Math.abs(ny - y) <= 1) return { x, y }
    return { x: nx, y: ny }
  }

  function placeBottomRight(d) {
    const win = getWin()
    if (!win || win.isDestroyed()) return
    const { width, height } = getSize()
    const wa = d.workArea
    win.setBounds(
      {
        x: wa.x + wa.width - width - MARGIN_RIGHT,
        y: wa.y + wa.height - height - MARGIN_BOTTOM,
        width,
        height
      },
      false
    )
  }

  function placeFromConfig() {
    const win = getWin()
    if (!win || win.isDestroyed()) return
    const { width, height } = getSize()
    const cfg = readConfig()
    const w = cfg?.window || {}
    const d = displayById(w.displayId) || screen.getPrimaryDisplay()
    const wa = d.workArea
    const scale = getScale()
    const dx = typeof w.dx === 'number' ? w.dx : -Math.max(2, Math.round(MARGIN_RIGHT * scale))
    const dy = typeof w.dy === 'number' ? w.dy : -Math.max(2, Math.round(MARGIN_BOTTOM * scale))
    const p = clampPosition(wa.x + wa.width - width + dx, wa.y + wa.height - height + dy, width, height)
    win.setBounds(
      {
        x: p.x,
        y: p.y,
        width,
        height
      },
      false
    )
  }

  function savePosition() {
    const win = getWin()
    if (!win || win.isDestroyed()) {
      log('savePosition skipped: no window')
      return
    }
    const b = win.getBounds()
    // 固定透明画布下窗口本体可能比角色大，且允许贴边时超出屏幕；
    // 位置落盘只记录待机可见范围，下次启动先按这个范围定位，再由渲染层按同一锚点扩成固定画布。
    let saved = b
    const anchor = getWindowAnchor ? getWindowAnchor() : null
    const idle = getIdleFrameSize ? getIdleFrameSize() : null
    if (anchor && idle && idle.width > 0 && idle.height > 0) {
      const anchorScreen = {
        x: b.x + b.width * anchor.x,
        y: b.y + b.height * anchor.y
      }
      saved = {
        x: Math.round(anchorScreen.x - idle.width / 2),
        y: Math.round(anchorScreen.y - idle.height),
        width: Math.round(idle.width),
        height: Math.round(idle.height)
      }
    }
    const { display } = displayFor(saved)
    const d = display || screen.getPrimaryDisplay()
    writeConfig({
      scale: getScale(),
      window: {
        displayId: String(d.id),
        dx: saved.x - (d.workArea.x + d.workArea.width - saved.width),
        dy: saved.y - (d.workArea.y + d.workArea.height - saved.height),
        width: saved.width,
        height: saved.height
      }
    })
    log(
      `save pos scale=${getScale()} idle=${saved.width}x${saved.height} at ${saved.x},${saved.y} window=${b.width}x${b.height} at ${b.x},${b.y} -> ${configPath()}`
    )
  }

  // 写盘节流：缩放时每 1% 触发一次，不节流会把磁盘拖死
  let persistTimer = null
  function schedulePersist() {
    if (persistTimer) return
    persistTimer = setTimeout(() => {
      persistTimer = null
      savePosition()
    }, 250)
  }

  function cancelPendingPersist() {
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
  }

  // 与任一工作区交集 < 40% 就回目标屏右下角；部分可见就夹进最近的屏
  function ensureVisible(reason) {
    const win = getWin()
    if (!win || win.isDestroyed()) return
    const b = win.getBounds()
    if (!displays().length) return
    const { display, area } = displayFor(b)
    const ratio = area / Math.max(1, b.width * b.height)

    if (!display || ratio < 0.4) {
      const d = targetDisplay()
      placeBottomRight(d)
      log(`display ${reason}: off-screen (${Math.round(ratio * 100)}%) -> back to ${d.id}`)
      return
    }

    const wa = display.workArea
    const x = Math.min(Math.max(b.x, wa.x), wa.x + wa.width - b.width)
    const y = Math.min(Math.max(b.y, wa.y), wa.y + wa.height - b.height)
    if (x !== b.x || y !== b.y) {
      const { width, height } = getSize()
      win.setBounds({ x, y, width, height }, false)
      log(`display ${reason}: clamped (${b.x},${b.y}) -> (${x},${y})`)
    }
  }

  function scheduleDisplayFix(reason) {
    setTimeout(() => ensureVisible(reason + '+100ms'), 100)
    setTimeout(() => ensureVisible(reason + '+600ms'), 600)
  }

  return {
    displays,
    displayById,
    intersectArea,
    displayFor,
    targetDisplay,
    clampPosition,
    placeBottomRight,
    placeFromConfig,
    savePosition,
    schedulePersist,
    cancelPendingPersist,
    ensureVisible,
    scheduleDisplayFix
  }
}
