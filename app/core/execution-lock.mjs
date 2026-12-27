/**
 * 桌面执行的全局互斥状态：手动技能和聊天任务不能同时占用键盘鼠标/窗口。
 * 同一时间只允许一个 owner 持有；状态和停止入口都从这里取，避免两边各自维护。
 */

let active = null
let stopHandler = null

function publicState() {
  return active ? { ...active } : null
}

export function getActiveExecution() {
  return publicState()
}

export function isExecutionBusy() {
  return !!active
}

export function acquireExecution(entry, onStop = null) {
  if (active) return { ok: false, active: publicState() }
  active = {
    owner: String(entry?.owner || ''),
    id: String(entry?.id || ''),
    name: String(entry?.name || entry?.id || ''),
    startedAt: new Date().toISOString()
  }
  stopHandler = typeof onStop === 'function' ? onStop : null
  return { ok: true, active: publicState() }
}

export function updateExecution(owner, id, patch = {}) {
  if (!active || active.owner !== owner || active.id !== id) return
  active = { ...active, ...patch }
}

export function setExecutionStopHandler(owner, id, handler = null) {
  if (!active || active.owner !== owner || active.id !== id) return
  stopHandler = typeof handler === 'function' ? handler : null
}

export function requestStopExecution() {
  if (!active) return { ok: false, error: '当前没有正在执行的任务' }
  if (!stopHandler) {
    return { ok: false, error: '当前操作还不能停止，请等它结束', owner: active.owner, id: active.id }
  }
  try {
    stopHandler()
    return { ok: true, owner: active.owner, id: active.id, name: active.name }
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e), owner: active.owner, id: active.id }
  }
}

export function releaseExecution(owner, id = '') {
  if (!active || active.owner !== owner) return false
  if (id && active.id !== id) return false
  active = null
  stopHandler = null
  return true
}
