/** 宽高比变化时的窗口锚定：靠近边缘只保持原来的边缘距离，不把窗口吸到固定边距。 */

const DEFAULT_GAP = 3
const DEFAULT_NEAR = 24

function finiteNumber(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/**
 * 计算窗口宽高比变化后的左上角位置。
 * - 新尺寸会溢出工作区边缘：收回并至少留 gap；
 * - 原本就在边缘 near 像素内：保持原来的边缘距离；
 * - 其余情况保持左上角不动。
 */
export function anchorAfterResize(bounds = {}, nextSize = {}, workArea = {}, options = {}) {
  const x = finiteNumber(bounds.x, 0)
  const y = finiteNumber(bounds.y, 0)
  const width = finiteNumber(bounds.width, 0)
  const height = finiteNumber(bounds.height, 0)
  const nextWidth = finiteNumber(nextSize.width, width)
  const nextHeight = finiteNumber(nextSize.height, height)
  const waX = finiteNumber(workArea.x, 0)
  const waY = finiteNumber(workArea.y, 0)
  const waWidth = finiteNumber(workArea.width, 0)
  const waHeight = finiteNumber(workArea.height, 0)
  if (waWidth <= 0 || waHeight <= 0) return { x, y }

  const gap = Math.max(0, finiteNumber(options.gap, DEFAULT_GAP))
  const near = Math.max(gap, finiteNumber(options.near, DEFAULT_NEAR))
  const right = waX + waWidth
  const bottom = waY + waHeight
  const gapRight = right - (x + width)
  const gapLeft = x - waX
  const gapBottom = bottom - (y + height)
  const gapTop = y - waY

  let nextX = x
  if (x + nextWidth > right) nextX = right - nextWidth - gap
  else if (gapRight >= 0 && gapRight <= near) nextX = right - nextWidth - gapRight
  else if (x < waX) nextX = waX + gap
  else if (gapLeft >= 0 && gapLeft <= near) nextX = waX + gapLeft

  let nextY = y
  if (y + nextHeight > bottom) nextY = bottom - nextHeight - gap
  else if (gapBottom >= 0 && gapBottom <= near) nextY = bottom - nextHeight - gapBottom
  else if (y < waY) nextY = waY + gap
  else if (gapTop >= 0 && gapTop <= near) nextY = waY + gapTop

  return { x: nextX, y: nextY }
}

/** 宽高比变化时保持画面中心线和脚底位置不变。 */
export function anchorCenterBottom(bounds = {}, nextSize = {}) {
  const x = finiteNumber(bounds.x, 0)
  const y = finiteNumber(bounds.y, 0)
  const width = finiteNumber(bounds.width, 0)
  const height = finiteNumber(bounds.height, 0)
  const nextWidth = finiteNumber(nextSize.width, width)
  const nextHeight = finiteNumber(nextSize.height, height)
  return {
    x: Math.round(x + width / 2 - nextWidth / 2),
    y: Math.round(y + height - nextHeight)
  }
}
