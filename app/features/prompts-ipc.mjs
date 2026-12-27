import { ipcMain } from 'electron'
import { getPrompts, getDefaults, savePrompts, resetPrompts } from '../core/prompt-store.mjs'
import { PROMPT_KEYS } from '../core/prompt-defaults.mjs'

export function initPromptIpc({ log = () => {} } = {}) {
  ipcMain.handle('console:prompts:get', () => {
    try {
      return { ok: true, prompts: getPrompts(), defaults: getDefaults() }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:prompts:save', (_e, patch) => {
    const r = savePrompts(patch)
    if (r.ok) {
      const keys = Object.keys(patch || {})
        .filter((k) => PROMPT_KEYS.includes(k))
        .join(',')
      log(`prompts saved: ${keys || 'none'}`)
    }
    return r
  })

  ipcMain.handle('console:prompts:reset', (_e, key) => {
    const target = String(key || 'all')
    const r = resetPrompts(target)
    if (r.ok) log(`prompts reset: ${target}`)
    return r
  })

  return { getPrompts, getDefaults, savePrompts, resetPrompts }
}
