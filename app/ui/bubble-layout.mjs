/**
 * 普通气泡与任务/技能控制气泡（compact）同时显示时的避让。
 * 任务控制不再挡住聊天气泡，两个窗口上下错开；权限确认气泡仍会阻断普通气泡，不走这里。
 * 桌宠头顶到脚下视为占用区：任何候选位置都不能落在这段区间里。
 */
export function avoidCompactBubble({ y, height, compact, workArea, petHeadTop, petBottom, gap = 8 } = {}) {
  const heightNum = Math.max(1, Number(height) || 1)
  const yNum = Number(y)
  if (!compact || !Number.isFinite(yNum)) return y
  const cTop = Number(compact.y)
  const cHeight = Number(compact.height)
  if (!Number.isFinite(cTop) || !Number.isFinite(cHeight)) return y
  const overlaps = yNum < cTop + cHeight && yNum + heightNum > cTop
  if (!overlaps) return y

  const top = Number(workArea?.y) || 0
  const bottom = top + (Number(workArea?.height) || 0)
  const headTop = Number(petHeadTop)
  const petBottomNum = Number(petBottom)
  const hasPet = Number.isFinite(headTop) && Number.isFinite(petBottomNum)
  const overlapsPet = (yy) => hasPet && yy < petBottomNum - 4 && yy + heightNum > headTop - 4

  const above = cTop - heightNum - gap
  if (above >= top + 4 && !overlapsPet(above)) return above

  const below = cTop + cHeight + gap
  if (below + heightNum <= bottom - 4 && !overlapsPet(below)) return below

  // 头顶上方没空间、任务气泡又占在脚下时，再尝试桌宠脚下更远的位置。
  if (hasPet) {
    const belowPet = Math.round(petBottomNum + 10)
    const clearCompact = !(belowPet < cTop + cHeight && belowPet + heightNum > cTop)
    if (clearCompact && belowPet + heightNum <= bottom - 4 && !overlapsPet(belowPet)) return belowPet
  }
  return y
}
