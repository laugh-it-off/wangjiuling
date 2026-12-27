import { screen } from 'electron'

/** 全局钩子给的是物理像素；Electron 窗口 bounds 是 DIP，统一转成 DIP 再判断。 */
export function toDipPoint(x, y) {
  const raw = { x: Number(x), y: Number(y) }
  if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y)) return raw
  try {
    if (typeof screen.screenToDipPoint === 'function') return screen.screenToDipPoint(raw)
  } catch {}
  return raw
}
