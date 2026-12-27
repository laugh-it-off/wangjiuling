export function formatModelLabel(name, model, local) {
  const display = name || model || ''
  const prefix = local && !/^本地/.test(display) ? '本地 ' : ''
  return `${prefix}${display} · ${model || display}`
}
