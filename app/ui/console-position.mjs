function intersectArea(a, b) {
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.width, b.x + b.width)
  const y2 = Math.min(a.y + a.height, b.y + b.height)
  return Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
}

function pickDisplay(bounds, displays) {
  let best = null
  let bestArea = 0
  for (const display of displays) {
    const area = intersectArea(bounds, display.workArea)
    if (area > bestArea) {
      bestArea = area
      best = display
    }
  }
  return best || displays.find((display) => display.primary) || displays[0] || null
}

/** 把控制台窗口 bounds 转成相对显示器右下角的位置，便于换显示器后仍可见。 */
export function consoleWindowConfigFromBounds(bounds, displays) {
  if (!bounds || !Array.isArray(displays) || !displays.length) return null
  const display = pickDisplay(bounds, displays)
  if (!display) return null
  const wa = display.workArea
  return {
    displayId: String(display.id),
    dx: Math.round(bounds.x - (wa.x + wa.width - bounds.width)),
    dy: Math.round(bounds.y - (wa.y + wa.height - bounds.height))
  }
}

/** 读取相对位置，恢复控制台窗口坐标；调用方再按当前显示器 clamp。 */
export function consoleWindowPositionFromConfig(saved, displays, width, height) {
  if (!saved || !Array.isArray(displays) || !displays.length) return null
  const dx = Number(saved.dx)
  const dy = Number(saved.dy)
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null
  const display =
    displays.find((item) => String(item.id) === String(saved.displayId)) ||
    displays.find((item) => item.primary) ||
    displays[0]
  const wa = display.workArea
  return {
    x: Math.round(wa.x + wa.width - width + dx),
    y: Math.round(wa.y + wa.height - height + dy)
  }
}
