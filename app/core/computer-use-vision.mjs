/** CUA 观察方式选择（纯函数）：视觉不可用、不能发图或不需要时保持文字。 */

export function hasUsableTextObservation(obs = {}) {
  const elements = Array.isArray(obs.elements) ? obs.elements.length : 0
  if (elements > 0) return true
  if (String(obs.value || '').trim()) return true
  if (String(obs.ocr || '').trim()) return true
  return false
}

export function decideObservationMode({
  targets = [],
  obs = {},
  visionAvailable = false,
  visionDisabled = false,
  lookRequested = false
} = {}) {
  if (!visionAvailable || visionDisabled) return { mode: 'text', reason: 'vision-unavailable' }
  if (obs.imageAllowed === false) return { mode: 'text', reason: obs.imageBlockedReason || 'image-blocked' }
  if ((Array.isArray(targets) ? targets : []).some((target) => target && target.type === 'game')) {
    return { mode: 'vision', reason: 'game-target' }
  }
  if (lookRequested) return { mode: 'vision', reason: 'model-request' }
  if (!hasUsableTextObservation(obs)) return { mode: 'vision', reason: 'text-insufficient' }
  return { mode: 'text', reason: 'text-default' }
}
