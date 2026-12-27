export const RECORDING_FILE = 'screen.mp4'

export const RECORDING_DEFAULTS = Object.freeze({
  enabled: false,
  mode: 'screen',
  systemAudio: true,
  microphone: false
})

export function normalizeRecording(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    enabled: src.enabled === true,
    mode: src.mode === 'target' ? 'target' : 'screen',
    systemAudio: src.systemAudio !== false,
    microphone: src.microphone === true
  }
}

export function mergeRecording(current, patch = {}) {
  const cur = normalizeRecording(current)
  const p = patch && typeof patch === 'object' ? patch : {}
  return normalizeRecording({
    ...cur,
    ...(typeof p.enabled === 'boolean' ? { enabled: p.enabled } : {}),
    ...(p.mode === 'screen' || p.mode === 'target' ? { mode: p.mode } : {}),
    ...(typeof p.systemAudio === 'boolean' ? { systemAudio: p.systemAudio } : {}),
    ...(typeof p.microphone === 'boolean' ? { microphone: p.microphone } : {})
  })
}

/**
 * 是否从任务开始执行时就录。开关打开且有 GUI 目标才录，不再维护应用清单。
 * targets 可为空：目标不明确/没有 GUI 目标时不录。
 */
export function checkRecordingStart(raw, targets = []) {
  const config = normalizeRecording(raw)
  const list = Array.isArray(targets) ? targets.filter((x) => x && x.id) : []
  if (!config.enabled) return { start: false, reason: '自动录屏已关闭' }
  if (!list.length) return { start: false, reason: '任务没有 GUI 目标，不录屏' }
  return { start: true, reason: '自动录屏', targetIds: list.map((x) => x.id) }
}
