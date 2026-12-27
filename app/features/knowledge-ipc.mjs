import { dialog, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { ALLOWED_IMPORT_EXTS } from '../../dist/kb/index.js'
import { createKnowledgeBase } from './knowledge-base.mjs'
import { KNOWLEDGE_SEARCH_MIN_SCORE } from './knowledge-retrieval.mjs'

const KIND_VALUES = ['note', 'procedure']
const MAX_BODY_CHARS = 5_000_000
const MAX_IMPORT_FILES = 200
const MAX_FOLDER_DEPTH = 20

function clean(value, max = 10000) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, max)
}

function cleanList(value) {
  if (!Array.isArray(value)) return []
  return value.map((x) => clean(x, 400)).filter(Boolean).slice(0, 200)
}

function sanitizeSteps(value) {
  if (!Array.isArray(value)) return []
  return value
    .slice(0, 500)
    .map((raw) => {
      const s = raw && typeof raw === 'object' ? raw : {}
      const action = clean(s.action, 20000)
      const observation = clean(s.observation, 20000)
      const branch = clean(s.branch, 20000)
      const recovery = clean(s.recovery, 20000)
      const note = clean(s.note, 20000)
      return {
        action,
        observation,
        ...(branch ? { branch } : {}),
        ...(recovery ? { recovery } : {}),
        ...(note ? { note } : {})
      }
    })
    .slice(0, 300)
}

function payloadObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function contentPayload(value) {
  const p = payloadObject(value)
  const body = String(p.body ?? '')
  if (body.length > MAX_BODY_CHARS) throw new Error('正文过长，无法保存')
  const out = {
    title: clean(p.title, 300),
    aliases: cleanList(p.aliases),
    body
  }
  if (p.folderId !== undefined) out.folderId = clean(p.folderId, 200) || null
  if (KIND_VALUES.includes(String(p.kind))) out.kind = String(p.kind)
  if (p.tags !== undefined) out.tags = cleanList(p.tags)
  if (p.goal !== undefined) out.goal = clean(p.goal, 20000)
  if (p.prerequisites !== undefined) out.prerequisites = clean(p.prerequisites, 20000)
  if (p.applicability !== undefined) out.applicability = clean(p.applicability, 20000)
  if (p.validation !== undefined) out.validation = clean(p.validation, 20000)
  if (p.pitfalls !== undefined) out.pitfalls = clean(p.pitfalls, 20000)
  if (p.shortcuts !== undefined) out.shortcuts = clean(p.shortcuts, 20000)
  if (p.uiAnchors !== undefined) out.uiAnchors = cleanList(p.uiAnchors)
  if (p.steps !== undefined) out.steps = sanitizeSteps(p.steps)
  return out
}

/** 递归收集文件夹里支持导入的文件；不重建本地子目录，统一放进目标知识文件夹。 */
function collectFolderFiles(rootDir) {
  const files = []
  let skipped = 0
  let overLimit = 0
  const walk = (dir, depth) => {
    if (depth > MAX_FOLDER_DEPTH) {
      skipped += 1
      return
    }
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      skipped += 1
      return
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) {
        skipped += 1
        continue
      }
      const full = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        skipped += 1
        continue
      }
      if (entry.isDirectory()) {
        walk(full, depth + 1)
        continue
      }
      if (!entry.isFile()) {
        skipped += 1
        continue
      }
      if (!ALLOWED_IMPORT_EXTS.has(path.extname(entry.name).toLowerCase())) {
        skipped += 1
        continue
      }
      if (files.length >= MAX_IMPORT_FILES) {
        overLimit += 1
        continue
      }
      files.push(full)
    }
  }
  walk(rootDir, 0)
  return { files, skipped, overLimit }
}

export function initKnowledgeIpc(hooks = {}) {
  const { log = () => {}, chat, getConsoleWin, knowledgeBase } = hooks
  const ownsKnowledgeBase = !knowledgeBase
  const base =
    knowledgeBase ||
    createKnowledgeBase({
      log,
      dataDir: hooks.dataDir,
      seedBasicKnowledge: hooks.seedBasicKnowledge !== false
    })

  function requireService() {
    const service = base.getService()
    if (!service) throw new Error(base.getInitError() || '知识库服务未就绪')
    return service
  }

  function handle(channel, fn) {
    ipcMain.handle(channel, async (_event, ...args) => {
      try {
        return await fn(...args)
      } catch (e) {
        const message = e && e.message ? e.message : String(e)
        log(`knowledge ipc failed ${channel}: ${message}`)
        return { ok: false, error: message }
      }
    })
  }

  async function mapLimit(items, limit, fn) {
    const list = Array.isArray(items) ? items : []
    const out = new Array(list.length)
    let next = 0
    const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
      while (next < list.length) {
        const i = next++
        out[i] = await fn(list[i], i)
      }
    })
    await Promise.all(workers)
    return out
  }

  async function getWebRuntime() {
    if (!chat || typeof chat.getWebRuntime !== 'function') throw new Error('网页工具未就绪')
    return await chat.getWebRuntime()
  }

  handle('console:knowledge:folders', () => ({
    ok: true,
    folders: requireService().listFolders()
  }))

  handle('console:knowledge:folder-create', (payload) => {
    const p = payloadObject(payload)
    const folder = requireService().createFolder({
      name: clean(p.name, 100),
      parentId: clean(p.parentId, 100) || null,
      aliases: cleanList(p.aliases)
    })
    log(`knowledge folder created: ${folder.id} ${folder.name}`)
    return { ok: true, folder }
  })

  handle('console:knowledge:folder-update', (id, payload) => {
    const p = payloadObject(payload)
    const folder = requireService().updateFolder(clean(id, 100), {
      ...(p.name !== undefined ? { name: clean(p.name, 100) } : {}),
      ...(p.parentId !== undefined ? { parentId: clean(p.parentId, 100) || null } : {}),
      ...(p.aliases !== undefined ? { aliases: cleanList(p.aliases) } : {}),
      ...(p.merge === true ? { merge: true } : {})
    })
    log(`knowledge folder updated: ${folder.id} ${folder.name}`)
    return { ok: true, folder }
  })

  handle('console:knowledge:folder-delete', async (id, payload) => {
    const p = payloadObject(payload)
    const result = await requireService().deleteFolder(clean(id, 100), { recursive: !!p.recursive })
    log(`knowledge folder deleted: ${clean(id, 100)} docs=${result.deletedDocuments}`)
    return { ok: true, ...result }
  })

  handle('console:knowledge:list', async (filters) => {
    const p = payloadObject(filters)
    const query = clean(p.query, 500)
    if (query) {
      const found = await requireService().searchDocuments({
        query,
        limit: Math.max(1, Math.min(500, Number(p.limit) || 500)),
        minScore: KNOWLEDGE_SEARCH_MIN_SCORE,
        requireStrongEvidence: true,
        ...(KIND_VALUES.includes(String(p.kind)) ? { kind: String(p.kind) } : {}),
        ...(clean(p.entityId, 200) ? { entityId: clean(p.entityId, 200) } : {})
      })
      return { ok: true, items: found.results, folders: found.folders }
    }
      const items = requireService().listDocuments({
        query: '',
        kind: KIND_VALUES.includes(String(p.kind)) ? String(p.kind) : '',
        entityId: clean(p.entityId, 200),
      folderId: clean(p.folderId, 100),
      source: ['manual', 'import', 'oral', 'web', 'observation'].includes(String(p.source)) ? String(p.source) : '',
      limit: Number(p.limit) || 500
    })
    return { ok: true, items }
  })

  handle('console:knowledge:get', (id) => {
    return { ok: true, document: requireService().getDocument(clean(id, 100)) }
  })

  handle('console:knowledge:create', async (payload) => {
    const p = contentPayload(payload)
    const detail = await requireService().createDocument({ ...p, source: 'manual' })
    log(`knowledge created: folder=${detail.folderPath || 'root'} id=${detail.id}`)
    return { ok: true, document: detail }
  })

  handle('console:knowledge:update', async (id, payload) => {
    const doc = requireService().getDocument(clean(id, 100))
    const p = contentPayload(payload)
    const detail = await requireService().updateDocument(doc.id, p)
    log(`knowledge updated: id=${detail.id} current=${detail.currentVersion}`)
    return { ok: true, document: detail }
  })

  handle('console:knowledge:rename-document', async (id, title) => {
    const key = clean(id, 100)
    const nextTitle = clean(title, 300)
    if (!nextTitle) return { ok: false, error: '标题不能为空' }
    const doc = requireService().getDocument(key)
    if (nextTitle === doc.title) return { ok: true, document: doc }
    const detail = await requireService().updateDocument(doc.id, { title: nextTitle })
    log(`knowledge renamed: id=${detail.id} title=${nextTitle}`)
    return { ok: true, document: detail }
  })

  handle('console:knowledge:move-document', (id, folderId) => {
    const detail = requireService().moveDocument(clean(id, 100), clean(folderId, 100) || null)
    log(`knowledge moved: id=${detail.id} folder=${detail.folderPath || 'root'}`)
    return { ok: true, document: detail }
  })

  handle('console:knowledge:delete', async (id) => {
    const result = await requireService().deleteDocument(clean(id, 100))
    log(`knowledge deleted: id=${clean(id, 100)}`)
    return { ok: true, ...result }
  })

  handle('console:knowledge:pick-files', async () => {
    const opts = {
      title: '选择要导入知识库的文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '知识文档',
          extensions: ['md', 'markdown', 'txt', 'pdf', 'docx', 'xlsx', 'doc', 'xls']
        }
      ]
    }
    const parent = typeof getConsoleWin === 'function' ? getConsoleWin() : null
    const result = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts)
    return { ok: true, canceled: !!result.canceled, paths: result.filePaths || [] }
  })

  handle('console:knowledge:import-conflicts', (payload) => {
    const p = payloadObject(payload)
    const paths = Array.isArray(p.paths) ? p.paths.map((x) => clean(x, 1000)).filter(Boolean) : []
    if (paths.length > MAX_IMPORT_FILES) {
      return { ok: false, error: `一次最多检查 ${MAX_IMPORT_FILES} 个文件` }
    }
    return {
      ok: true,
      conflicts: requireService().findImportFileConflicts(paths, {
        folderId: clean(p.folderId, 100) || null
      })
    }
  })

  handle('console:knowledge:import-files', async (payload) => {
    const p = payloadObject(payload)
    const raw = Array.isArray(p.paths) ? p.paths.map((x) => clean(x, 1000)).filter(Boolean) : []
    if (!raw.length) return { ok: false, error: '没有选择文件' }
    if (raw.length > MAX_IMPORT_FILES) {
      return { ok: false, error: `一次最多导入 ${MAX_IMPORT_FILES} 个文件` }
    }
    const choices = {
      folderId: clean(p.folderId, 100) || null
    }
    const overwriteIds =
      p.overwriteIds && typeof p.overwriteIds === 'object' ? p.overwriteIds : {}
    const results = await mapLimit(raw, 2, async (file) => {
      const overwriteDocumentId = clean(overwriteIds[file], 100)
      const r = await requireService().importFile(file, {
        ...choices,
        ...(overwriteDocumentId ? { overwriteDocumentId } : {})
      })
      log(`knowledge import file: ${path.basename(file)} ok=${!!r.ok}`)
      return { path: file, ...r }
    })
    return { ok: true, results }
  })

  handle('console:knowledge:import-folder', async (payload) => {
    const p = payloadObject(payload)
    const folderId = clean(p.folderId, 100) || null
    const opts = {
      title: '选择要导入知识库的文件夹',
      properties: ['openDirectory']
    }
    const parent = typeof getConsoleWin === 'function' ? getConsoleWin() : null
    const picked = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts)
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: true, canceled: true }
    const selected = picked.filePaths[0]
    const collected = collectFolderFiles(selected)
    if (collected.overLimit > 0) {
      return {
        ok: false,
        error: `文件夹里支持导入的文件超过 ${MAX_IMPORT_FILES} 个，未导入；请分批导入`,
        skipped: collected.skipped
      }
    }
    if (!collected.files.length) {
      return { ok: false, error: '文件夹里没有可导入的支持文件', skipped: collected.skipped }
    }
    const results = await mapLimit(collected.files, 2, async (file) => {
      try {
        const r = await requireService().importFile(file, { folderId })
        log(`knowledge import folder file: ${path.basename(file)} ok=${!!r.ok}`)
        return { path: file, ...r }
      } catch (e) {
        return { path: file, ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    })
    const imported = results.filter((r) => r.ok).length
    log(
      `knowledge import folder: ${path.basename(selected)} imported=${imported}/${results.length} skipped=${collected.skipped}`
    )
    return {
      ok: true,
      canceled: false,
      folderPath: selected,
      skipped: collected.skipped,
      imported,
      failed: results.length - imported,
      results
    }
  })

  handle('console:knowledge:import-web', async (payload) => {
    const p = payloadObject(payload)
    const url = clean(p.url, 2000)
    if (!url) return { ok: false, error: '请填写网页地址' }
    let parsedUrl
    try {
      parsedUrl = new URL(url)
    } catch {
      return { ok: false, error: '不是合法网址' }
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) return { ok: false, error: '只支持 http/https 网址' }
    const targetFolderId = clean(p.folderId, 100) || null
    const targetUrl = parsedUrl.toString()
    const existing = requireService().findWebDocumentByUrl(targetUrl, targetFolderId)
    if (existing) {
      return {
        ok: false,
        error: `当前文件夹已有这个链接，没有重复添加：${existing.title}`,
        existingId: existing.id
      }
    }
    let fetched
    try {
      const web = await getWebRuntime()
      fetched = await web.fetch({ url: targetUrl })
    } catch (e) {
      return { ok: false, error: `网页抓取失败：${e instanceof Error ? e.message : String(e)}` }
    }
    const finalUrl = fetched.finalUrl || targetUrl
    if (finalUrl !== targetUrl) {
      const existingFinal = requireService().findWebDocumentByUrl(finalUrl, targetFolderId)
      if (existingFinal) {
        return {
          ok: false,
          error: `当前文件夹已有这个链接，没有重复添加：${existingFinal.title}`,
          existingId: existingFinal.id
        }
      }
    }
    const fetchedAt = new Date().toISOString()
    const result = await requireService().importWebContent(
      {
        url: targetUrl,
        finalUrl,
        title: fetched.title || parsedUrl.hostname,
        markdown: fetched.markdown || '',
        fetchedAt
      },
      { folderId: targetFolderId }
    )
    log(`knowledge import web: ok=${!!result.ok} url=${finalUrl}`)
    return { ok: !!result.ok, ...result }
  })

  handle('console:knowledge:retry-index', (id, version) => {
    const job = requireService().retryIndex(clean(id, 100), version == null ? undefined : Number(version))
    log(`knowledge retry index: id=${clean(id, 100)} status=${job.status}`)
    return { ok: true, index: job }
  })

  return {
    knowledgeBase: base,
    getService: () => base.getService(),
    close: () => {
      if (ownsKnowledgeBase) base.close()
    }
  }
}
