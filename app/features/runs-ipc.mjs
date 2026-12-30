import { ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RUNS_DIR } from '../stores/run-files.mjs'
import { TMP_DIR } from '../core/data-store.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function classifyRunFile(name, image) {
  if (image) return 'image'
  if (/\.(webm|mp4)$/i.test(name)) return 'video'
  if (name.startsWith('learn-summary')) return 'learn-summary'
  if (name.startsWith('learn-repair')) return 'learn-repair'
  if (name.startsWith('monologue')) return 'monologue'
  if (name.startsWith('action-lines')) return 'action-lines'
  if (name.startsWith('daily-summary')) return 'daily-summary'
  if (name.startsWith('memory-consolidate')) return 'memory-consolidate'
  if (name.startsWith('task-') || name === 'task.json') return 'task'
  if (name.endsWith('.elements.json')) return 'evidence'
  if (name.startsWith('run-')) return 'skill'
  return 'other'
}

function runFileEntry(dir, full, relName, prefix = '') {
  const st = fs.statSync(full)
  const image = /\.(png|jpe?g|webp)$/i.test(full)
  const video = /\.(webm|mp4)$/i.test(full)
  return {
    name: prefix + relName,
    size: st.size,
    mtime: st.mtimeMs,
    kind: image ? 'image' : video ? 'video' : /\.(json|txt|log)$/i.test(full) ? 'text' : 'other',
    runType: classifyRunFile(path.basename(full), image),
    url: image || video ? 'file:///' + encodeURI(full.replace(/\\/g, '/')) : ''
  }
}

function collectRunFiles(dir, rel = '', out = []) {
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (out.length >= 200) break
    const full = path.join(dir, entry.name)
    const relName = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) collectRunFiles(full, relName, out)
    else if (entry.isFile()) out.push({ full, relName, name: entry.name })
  }
  return out
}

function taskGroupMeta(folderName, dir) {
  const files = collectRunFiles(dir)
  if (!files.length) return null
  let mtime = 0
  let size = 0
  let imageCount = 0
  for (const f of files) {
    try {
      const st = fs.statSync(f.full)
      mtime = Math.max(mtime, st.mtimeMs)
      size += st.size
      if (/\.(png|jpe?g|webp)$/i.test(f.name)) imageCount++
    } catch {}
  }
  const isTaskGroup = folderName.startsWith('task-') || files.some((f) => f.relName === 'task.json')
  const isLearnSummary = files.some((f) => f.name === 'learn-summary.json') || folderName.startsWith('learn-summary-')
  const isLearnRepair = files.some((f) => f.name === 'learn-repair.json') || folderName.startsWith('learn-repair-')
  const isMonologue = files.some((f) => f.name === 'monologue.json') || folderName.startsWith('monologue-')
  const isDailySummary = files.some((f) => f.name === 'daily-summary.json') || folderName.startsWith('daily-summary-')
  const isMemoryConsolidate =
    files.some((f) => f.name === 'memory-consolidate.json') || folderName.startsWith('memory-consolidate-')
  const isActionLines =
    files.some((f) => f.name === 'action-lines.json') || folderName.startsWith('action-lines-')
  const runType = isTaskGroup
    ? 'task-group'
    : isLearnRepair
      ? 'learn-repair'
      : isLearnSummary
        ? 'learn-summary'
        : isMonologue
          ? 'monologue'
          : isDailySummary
            ? 'daily-summary'
            : isMemoryConsolidate
              ? 'memory-consolidate'
              : isActionLines
                ? 'action-lines'
              : 'skill-group'
  return {
    name: folderName,
    size,
    mtime,
    kind: 'group',
    runType,
    url: '',
    title: folderName,
    childCount: files.length,
    imageCount
  }
}

function fillTaskGroupMeta(entry) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(RUNS_DIR, entry.name, 'task.json'), 'utf8'))
    entry.title = String(data.text || '').slice(0, 80) || entry.name
    entry.ok = data.ok === true
    return entry
  } catch {}
  try {
    const dir = path.join(RUNS_DIR, entry.name)
    const runFile = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith('run-') && f.endsWith('.json'))
      .sort()
      .pop()
    if (runFile) {
      const data = JSON.parse(fs.readFileSync(path.join(dir, runFile), 'utf8'))
      entry.title = String(data.name || data.skill || '').slice(0, 80) || entry.name
      entry.ok = data.ok === true
    }
  } catch {}
  try {
    const dir = path.join(RUNS_DIR, entry.name)
    for (const name of [
      'learn-summary.json',
      'learn-repair.json',
      'monologue.json',
      'action-lines.json',
      'daily-summary.json',
      'memory-consolidate.json'
    ]) {
      const file = path.join(dir, name)
      if (!fs.existsSync(file)) continue
      const data = JSON.parse(fs.readFileSync(file, 'utf8'))
      const title =
        data.kind === 'monologue'
          ? data.text || data.intent || '主动说话'
          : data.kind === 'action-lines'
            ? `动作台词：${data.skinName || data.skinId || '未命名形象'} ${data.generated ?? 0}/${data.totalActions ?? 0}`
          : data.name || data.goal || data.skillId || data.text || ''
      entry.title = String(title || '').slice(0, 80) || entry.name
      entry.ok = data.ok === true
      return entry
    }
  } catch {}
  return entry
}

function taskGroupChildren(folderName, dir) {
  const files = collectRunFiles(dir)
  const children = []
  for (const f of files) {
    try {
      children.push(runFileEntry(dir, f.full, f.relName, `${folderName}/`))
    } catch {}
  }
  return children
}

function matchesRunType(entry, type) {
  if (!type || type === 'all') return true
  if (type === 'task') return entry.runType === 'task' || entry.runType === 'task-group'
  if (type === 'skill') return entry.runType === 'skill' || entry.runType === 'skill-group'
  if (type === 'learn') return entry.runType === 'learn-summary' || entry.runType === 'learn-repair'
  if (type === 'memory') return entry.runType === 'daily-summary' || entry.runType === 'memory-consolidate'
  if (type === 'other') return ['image', 'evidence', 'other'].includes(entry.runType)
  return entry.runType === type
}

export function initRunsIpc() {
  ipcMain.handle('console:runs', (_e, query = {}) => {
    const pageSize = Math.max(1, Math.min(50, Math.floor(Number(query?.pageSize) || 5)))
    const page = Math.max(1, Math.floor(Number(query?.page) || 1))
    const type = String(query?.type || 'all')
    const out = []
    try {
      for (const entry of fs.readdirSync(RUNS_DIR, { withFileTypes: true })) {
        const full = path.join(RUNS_DIR, entry.name)
        if (entry.isDirectory()) {
          const group = taskGroupMeta(entry.name, full)
          if (group) out.push(group)
        } else if (entry.isFile()) {
          try {
            out.push(runFileEntry(RUNS_DIR, full, entry.name))
          } catch {}
        }
      }
    } catch {}
    // 旧版 .tmp/shots 里的截图仍保留，作为“其他”里的图片；新任务图片都在任务文件夹里
    try {
      const shotsDir = path.join(TMP_DIR, 'shots')
      for (const name of fs.readdirSync(shotsDir)) {
        if (!/\.(png|jpe?g|webp)$/i.test(name)) continue
        try {
          out.push(runFileEntry(shotsDir, path.join(shotsDir, name), name, 'shots/'))
        } catch {}
      }
    } catch {}
    const filtered = out
      .filter((x) => matchesRunType(x, type))
      .sort((a, b) => b.mtime - a.mtime)
    const total = filtered.length
    const pages = Math.max(1, Math.ceil(total / pageSize))
    const safePage = Math.min(page, pages)
    const start = (safePage - 1) * pageSize
    const items = filtered.slice(start, start + pageSize)
    for (const item of items) {
      if (item.kind === 'group') fillTaskGroupMeta(item)
    }
    return { items, total, page: safePage, pageSize }
  })
  ipcMain.handle('console:run:children', (_e, name) => {
    const folder = String(name || '')
    if (!folder || folder.includes('/') || folder.includes('\\') || folder === '.' || folder === '..') {
      return { ok: false, error: '非法文件夹' }
    }
    try {
      const dir = path.join(RUNS_DIR, folder)
      const st = fs.statSync(dir)
      if (!st.isDirectory()) return { ok: false, error: '不是文件夹' }
      return { ok: true, children: taskGroupChildren(folder, dir) }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })
  ipcMain.handle('console:run:read', (_e, name) => {
    const raw = String(name || '').replace(/\\/g, '/')
    const parts = raw.split('/').filter(Boolean)
    if (!parts.length || parts.some((p) => p === '.' || p === '..' || /[<>:"|?*]/.test(p))) {
      return { ok: false, error: '非法文件名' }
    }
    const root = path.resolve(RUNS_DIR)
    let full
    if (raw.startsWith('shots/')) {
      full = path.resolve(path.join(TMP_DIR, 'shots'), parts.slice(1).join(path.sep))
    } else {
      full = path.resolve(root, ...parts)
    }
    if (!full.startsWith(root + path.sep) && !full.startsWith(path.resolve(path.join(TMP_DIR, 'shots')) + path.sep)) {
      return { ok: false, error: '非法路径' }
    }
    const base = path.basename(full)
    try {
      const st = fs.statSync(full)
      if (!st.isFile()) return { ok: false, error: '不是文件' }
      if (/\.(json|txt|log)$/i.test(base)) {
        const limit = /^computer-use(?:-\d+)?\.json$/.test(base)
          ? 4 * 1024 * 1024
          : base === 'task.json'
            ? 2 * 1024 * 1024
            : 300 * 1024
        if (st.size > limit) return { ok: false, error: `文件太大（>${Math.round(limit / 1024)}KB）` }
        return { ok: true, kind: 'text', text: fs.readFileSync(full, 'utf8') }
      }
      if (/\.(png|jpe?g|webp)$/i.test(base)) {
        return { ok: true, kind: 'image', url: 'file:///' + encodeURI(full.replace(/\\/g, '/')) }
      }
      if (/\.(webm|mp4)$/i.test(base)) {
        return { ok: true, kind: 'video', url: 'file:///' + encodeURI(full.replace(/\\/g, '/')) }
      }
      return { ok: false, error: '不支持预览这种文件' }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })
}
