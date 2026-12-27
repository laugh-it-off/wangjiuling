import { ipcMain } from 'electron'
import {
  loadPersona,
  listPersonas,
  savePersona,
  setActivePersona,
  deletePersona
} from '../stores/persona-store.mjs'
import {
  listMemories,
  addMemory,
  deleteMemory,
  searchMemories,
  getCoreBlock,
  setCoreBlock,
  listDaily
} from '../stores/memory-store.mjs'
import { listPacks, listStickers } from '../stores/sticker-store.mjs'

export function initConsoleIpc(hooks = {}) {
  const { chat, applyActivePersona = () => {} } = hooks

  ipcMain.handle('console:persona:get', () => {
    try {
      const p = loadPersona()
      return { ok: true, persona: { id: p.id, name: p.name, card: p.card, prompt: p.prompt }, list: listPersonas() }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:persona:save', (_e, id, card, prompt) => {
    try {
      const r = savePersona(id, card, prompt)
      applyActivePersona(loadPersona())
      return { ok: true, ...r }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:persona:activate', (_e, id) => {
    try {
      const pid = setActivePersona(id)
      const p = loadPersona(pid)
      applyActivePersona(p)
      return { ok: true, persona: { id: p.id, name: p.name } }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:persona:delete', (_e, id) => {
    try {
      const r = deletePersona(id)
      applyActivePersona(loadPersona(r.active))
      return { ok: true, ...r }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:memory:list', (_e, limit, kind) => {
    try {
      return { ok: true, items: listMemories(limit, kind) }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:memory:add', (_e, item) => {
    try {
      const data = item && typeof item === 'object' ? { ...item } : {}
      const date = String(data.date || '').trim()
      delete data.date
      const m = date.match(/^(\d{4})-(\d{2})-(\d{2})$/)
      if (!m) return { ok: false, error: '请选择有效日期' }
      const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)
      if (
        dt.getFullYear() !== Number(m[1]) ||
        dt.getMonth() !== Number(m[2]) - 1 ||
        dt.getDate() !== Number(m[3])
      ) {
        return { ok: false, error: '请选择有效日期' }
      }
      data.createdAt = dt.getTime()
      return { ok: true, item: addMemory(data) }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:memory:delete', (_e, id) => {
    try {
      deleteMemory(id)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:memory:search', (_e, query, limit) => {
    try {
      return { ok: true, items: searchMemories(query, limit) }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:memory:consolidate', async (_e, date, force) => {
    try {
      return await chat.consolidateDayMemory(String(date || ''), !!force)
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:memory:core:get', () => {
    try {
      return { ok: true, profile: getCoreBlock('profile'), relationship: getCoreBlock('relationship') }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:memory:core:set', (_e, key, content) => {
    try {
      return { ok: true, block: setCoreBlock(key, content) }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:daily:list', (_e, limit) => {
    try {
      return { ok: true, items: listDaily(limit) }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:daily:run', async (_e, date, force) => {
    try {
      return await chat.generateDailySummaryManual(String(date || ''), !!force)
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.handle('console:stickers:list', () => {
    try {
      return { ok: true, packs: listPacks(), stickers: listStickers() }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  ipcMain.on('console:edit-action', (event, action) => {
    const allowed = new Set(['cut', 'copy', 'paste', 'selectAll'])
    if (!allowed.has(action)) return
    const wc = event.sender
    if (!wc || wc.isDestroyed()) return
    if (action === 'cut') wc.cut()
    else if (action === 'copy') wc.copy()
    else if (action === 'paste') wc.paste()
    else if (action === 'selectAll') wc.selectAll()
  })
}
