import { dialog, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { DATA_DIR } from '../core/data-store.mjs'
import { writeTextAtomic } from '../core/fs-util.mjs'
import { readConfig, writeConfig } from '../core/config-store.mjs'
import { readWebmDurationSeconds } from '../core/webm-meta.mjs'
import {
  buildSkinActions,
  serializeSkinActions
} from '../core/skin-actions.mjs'
import { FESTIVALS, FESTIVAL_IDS } from '../core/festival-calendar.mjs'

const USER_SKINS_DIR = path.join(DATA_DIR, 'skins')
const MAX_VIDEO_BYTES = 50 * 1024 * 1024
const MAX_VIDEO_SECONDS = 15
const MAX_NAME_CHARS = 40

const FIXED_SEMANTICS = {
  idle: 'state.idle',
  mutter: 'emote.mutter',
  dragged: 'emote.dragged',
  sleep: 'state.sleep'
}

const SLEEP_PART_SEMANTICS = {
  start: 'state.sleep.start',
  loop: 'state.sleep',
  end: 'state.sleep.end'
}

const FIXED_LABELS = {
  'state.idle': '待机',
  'emote.mutter': '说话',
  'emote.dragged': '拖拽',
  'state.sleep': '睡眠-循环',
  'state.sleep.start': '睡眠开始',
  'state.sleep.end': '睡眠醒来'
}

const ACTION_LINE_FIXED_GROUPS = [
  { group: 'click', pool: 'click', label: '点击回应' },
  { group: 'dragged', pool: 'drag', label: '拖拽' },
  { group: 'sleep', pool: 'sleep', label: '睡眠' }
]

function isPackagedBuild() {
  return process.env.WANGJIULING_PACKAGED === '1'
}

function cleanText(value, max = MAX_NAME_CHARS) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f]/g, '')
    .trim()
    .slice(0, max)
}

function shortId() {
  return crypto.randomBytes(5).toString('hex')
}

function safeFileUrl(full) {
  try {
    return pathToFileURL(path.resolve(full)).href
  } catch {
    return ''
  }
}

function isInside(root, full) {
  const rel = path.relative(path.resolve(root), path.resolve(full))
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function normalizeActionFileRef(value) {
  return String(value || '').trim().replace(/\\/g, '/').replace(/^\.\/+/, '')
}

function collectEntryFileRefs(entry, out) {
  if (!entry || typeof entry !== 'object') return
  if (typeof entry.file === 'string') {
    const file = normalizeActionFileRef(entry.file)
    if (file) out.add(file)
  }
  if (Array.isArray(entry.seq)) {
    for (const part of entry.seq) collectEntryFileRefs(part, out)
  }
}

function collectManifestFileRefs(manifest) {
  const out = new Set()
  for (const entries of Object.values((manifest && manifest.core) || {})) {
    if (!Array.isArray(entries)) continue
    for (const entry of entries) collectEntryFileRefs(entry, out)
  }
  for (const action of (manifest && manifest.customActions) || []) {
    collectEntryFileRefs(action, out)
  }
  return out
}

function removeUnreferencedActionFiles(skin, manifest, removed, log) {
  const referenced = collectManifestFileRefs(manifest)
  for (const raw of removed || []) {
    const rel = normalizeActionFileRef(raw)
    if (!rel || referenced.has(rel) || !/\.(?:webm|mp4)$/i.test(rel)) continue
    const full = path.resolve(skin.root, rel)
    if (!isInside(skin.root, full)) continue
    try {
      const st = fs.statSync(full)
      if (!st.isFile()) continue
      fs.rmSync(full, { force: true })
    } catch (e) {
      if (e && e.code === 'ENOENT') continue
      log('skin action file cleanup failed: ' + rel + ' ' + (e && e.message ? e.message : e))
    }
  }
}

function stripVideoExtension(value) {
  return String(value || '').replace(/\.(?:webm|mp4)$/i, '')
}

function entryLabel(semantic, entry) {
  if (entry && typeof entry === 'object') {
    if (typeof entry.label === 'string' && entry.label.trim()) {
      return stripVideoExtension(entry.label.trim())
    }
    if (typeof entry.name === 'string' && entry.name.trim()) {
      return stripVideoExtension(entry.name.trim())
    }
    if (typeof entry.file === 'string' && entry.file.trim()) {
      return stripVideoExtension(String(entry.file).split(/[\\/]/).pop() || '')
    }
  }
  if (FIXED_LABELS[semantic]) return FIXED_LABELS[semantic]
  return ''
}

function cloneManifest(manifest) {
  return JSON.parse(JSON.stringify(manifest))
}

function effectiveManifest(skin) {
  const actions = skin && skin.actions && skin.actions.animations ? skin.actions : null
  if (!actions) {
    return serializeSkinActions({
      skinId: skin ? skin.id : '',
      animations: skin ? skin.anims || {} : {},
      core: {},
      customActions: []
    })
  }
  return serializeSkinActions({ ...actions, skinId: skin.id })
}

function canEditSkin(skin) {
  return !!skin && (!skin.isBuiltin || !isPackagedBuild())
}

function validateFileRef(root, rel) {
  const raw = String(rel || '').trim().replace(/\\/g, '/')
  if (!raw) throw new Error('动作缺少视频文件')
  if (path.isAbsolute(raw) || raw.startsWith('../')) throw new Error('动作文件路径必须是形象目录内的相对路径')
  const full = path.resolve(root, raw)
  if (!isInside(root, full)) throw new Error('动作文件路径不在形象目录内: ' + raw)
  let st
  try {
    st = fs.statSync(full)
  } catch {
    throw new Error('动作视频不存在: ' + raw)
  }
  if (!st.isFile()) throw new Error('动作视频不是文件: ' + raw)
}

function validateAnimationFiles(root, entry) {
  if (!entry || typeof entry !== 'object') return
  if (entry.file) validateFileRef(root, entry.file)
  if (Array.isArray(entry.seq)) {
    if (!entry.seq.length) throw new Error('动作序列为空')
    for (const part of entry.seq) validateAnimationFiles(root, part)
  }
}

function validateTriggerList(raw, label) {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Error(label + ' 的动作池配置格式不正确')
  const out = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    if (item.type === 'auto') {
      const weight = Number(item.weight)
      const minEnergy = Number(item.minEnergy)
      const moodBias = Number(item.moodBias)
      out.push({
        type: 'auto',
        weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
        minEnergy: Number.isFinite(minEnergy) ? Math.max(0, Math.min(100, minEnergy)) : 20,
        moodBias: Number.isFinite(moodBias) ? Math.max(-1, Math.min(1, moodBias)) : 0,
        social: item.social === true
      })
    } else if (item.type === 'festival') {
      const holiday = cleanText(item.holiday, 80)
      if (!holiday || !FESTIVAL_IDS.has(holiday)) throw new Error('未知节日: ' + (holiday || '(空)'))
      out.push({ type: 'festival', holiday, oncePerOccurrence: true })
    } else {
      throw new Error(label + ' 包含未知动作池类型')
    }
  }
  return out
}

function validateManifestForSave(skin, manifest) {
  const out = cloneManifest(manifest)
  out.schemaVersion = 1
  out.skinId = skin.id
  if (Array.isArray(out.customActions)) {
    for (const action of out.customActions) {
      if (!action || typeof action !== 'object') continue
      action.triggers = validateTriggerList(action.triggers, '动作 ' + (action.name || action.id || ''))
    }
  }
  const built = buildSkinActions({ skinId: skin.id, baseAnimations: {}, actions: out })
  if (built.warnings && built.warnings.length) throw new Error(built.warnings[0])
  for (const entry of Object.values(built.animations)) validateAnimationFiles(skin.root, entry)
  if (!built.core.idle || !built.core.idle.length) throw new Error('形象至少需要一个待机动作')
  if (
    Array.isArray(out.customActions) &&
    built.customActions.length !== out.customActions.length
  ) {
    throw new Error('有自定义动作缺失文件或被跳过')
  }
  return { manifest: out, built }
}

function writeManifest(skin, manifest) {
  const validated = validateManifestForSave(skin, manifest)
  writeTextAtomic(path.join(skin.root, 'actions.json'), JSON.stringify(validated.manifest, null, 2))
  return validated
}

function detailEntry(entry, root, labelFallback = '') {
  if (!entry || typeof entry !== 'object') return entry
  const out = { ...entry }
  if (Array.isArray(out.seq)) out.seq = out.seq.map((part) => detailEntry(part, root))
  if (out.file) {
    const full = path.resolve(root, out.file)
    if (fs.existsSync(full)) out.src = safeFileUrl(full)
  }
  if (!out.previewSrc) {
    const seqPreview = Array.isArray(out.seq)
      ? (out.seq.find((part) => part && part.loop && part.src) ||
        out.seq.find((part) => part && part.src))
      : null
    out.previewSrc =
      out.src ||
      (seqPreview ? seqPreview.src : '') ||
      ''
  }
  if (!out.label) out.label = labelFallback || entryLabel(out.semantic, out)
  return out
}

function buildDetail(skin, skinsCtl) {
  if (!skin) return { ok: false, error: '当前没有可用形象' }
  const manifest = effectiveManifest(skin)
  const core = {}
  for (const [group, entries] of Object.entries(manifest.core || {})) {
    core[group] = (entries || []).map((entry) => {
      const decorated = detailEntry(entry, skin.root)
      decorated.label = entryLabel(entry.semantic, decorated)
      return decorated
    })
  }
  const customActions = (manifest.customActions || []).map((action) => {
    const decorated = detailEntry(action, skin.root)
    decorated.semantic = 'custom.' + action.id
    decorated.label = cleanText(action.name || action.id, MAX_NAME_CHARS) || action.id
    return decorated
  })
  const skins = skinsCtl.getSkins()
  const thumbFile = path.join(skin.root, 'thumbnail.png')
  const thumbnailSrc = fs.existsSync(thumbFile) ? safeFileUrl(thumbFile) : ''
  return {
    ok: true,
    skin: {
      id: skin.id,
      name: skin.name || skin.id,
      renderer: skin.renderer,
      isBuiltin: !!skin.isBuiltin,
      editable: canEditSkin(skin),
      canDelete: !skin.isBuiltin && skins.length > 1,
      thumbnailSrc
    },
    core,
    customActions,
    festivals: FESTIVALS.map((festival) => ({ id: festival.id, name: festival.name }))
  }
}

function validateVideoFile(filePath) {
  const full = path.resolve(String(filePath || ''))
  if (!/\.webm$/i.test(full)) throw new Error('只能上传 WebM 视频')
  let st
  try {
    st = fs.statSync(full)
  } catch {
    throw new Error('找不到选中的视频文件')
  }
  if (!st.isFile()) throw new Error('选中的不是视频文件')
  if (st.size <= 0) throw new Error('视频文件为空')
  if (st.size > MAX_VIDEO_BYTES) throw new Error('单个视频不能超过 50MB')
  const duration = readWebmDurationSeconds(full)
  if (!duration) throw new Error('无法读取视频时长，请使用带时长信息的 WebM 视频')
  if (duration > MAX_VIDEO_SECONDS + 0.05) {
    throw new Error(`视频时长约 ${duration.toFixed(1)} 秒，不能超过 15 秒`)
  }
  return { full, size: st.size, duration }
}

function decodeThumbnailDataUrl(value) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw new Error('缩略图数据无效')
  const match = value.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/)
  if (!match) throw new Error('缩略图必须是 PNG base64')
  let buffer
  try {
    buffer = Buffer.from(match[1], 'base64')
  } catch {
    throw new Error('缩略图数据无法解码')
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (buffer.length < png.length || png.some((byte, index) => buffer[index] !== byte)) {
    throw new Error('缩略图不是有效的 PNG')
  }
  if (buffer.length > 4 * 1024 * 1024) throw new Error('缩略图文件过大')
  return buffer
}

function writeThumbnail(root, buffer) {
  if (!buffer) return ''
  fs.mkdirSync(root, { recursive: true })
  const file = path.join(root, 'thumbnail.png')
  fs.writeFileSync(file, buffer)
  return file
}

function copyVideoIntoRoot(root, isBuiltin, kind, sourceFull) {
  const mediaDir = isBuiltin ? 'webm' : 'actions'
  const dir = path.join(root, mediaDir)
  fs.mkdirSync(dir, { recursive: true })
  const prefix = String(kind || 'action').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'action'
  let file = `${prefix}-${shortId()}.webm`
  let full = path.join(dir, file)
  let guard = 0
  while (fs.existsSync(full) && guard < 10) {
    guard += 1
    file = `${prefix}-${shortId()}.webm`
    full = path.join(dir, file)
  }
  fs.copyFileSync(sourceFull, full)
  return { rel: mediaDir + '/' + file, full }
}

function uniqueCustomId(manifest) {
  const used = new Set((manifest.customActions || []).map((action) => action.id))
  for (let i = 0; i < 20; i += 1) {
    const id = shortId()
    if (!used.has(id)) return id
  }
  return 'a' + Date.now().toString(36)
}

function uniqueClickSemantic(manifest) {
  const used = new Set((manifest.core.click || []).map((entry) => entry.semantic))
  for (let i = 0; i < 20; i += 1) {
    const id = shortId()
    const semantic = 'click.' + id
    if (!used.has(semantic)) return { id, semantic }
  }
  return { id: 'a' + Date.now().toString(36), semantic: 'click.a' + Date.now().toString(36) }
}

function findCoreEntry(manifest, semantic) {
  for (const [group, entries] of Object.entries(manifest.core || {})) {
    if (!Array.isArray(entries)) continue
    const index = entries.findIndex((entry) => entry && entry.semantic === semantic)
    if (index >= 0) return { group, index, entry: entries[index] }
  }
  return null
}

function findCustomEntry(manifest, semantic) {
  if (!semantic || !semantic.startsWith('custom.')) return null
  const id = semantic.slice('custom.'.length)
  const index = (manifest.customActions || []).findIndex((action) => action && action.id === id)
  if (index < 0) return null
  return { index, entry: manifest.customActions[index] }
}

function findAnyEntry(manifest, semantic) {
  const custom = findCustomEntry(manifest, semantic)
  if (custom) return { kind: 'custom', ...custom }
  const core = findCoreEntry(manifest, semantic)
  if (core) return { kind: 'core', ...core }
  return null
}

function applyDraggedTimeline(entry, patch, root) {
  const fields = ['holdStart', 'holdEnd', 'fallStart']
  const next = {
    holdStart: entry.holdStart,
    holdEnd: entry.holdEnd,
    fallStart: entry.fallStart
  }
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) continue
    if (patch[field] === null || patch[field] === '') {
      delete next[field]
      continue
    }
    const n = Number(patch[field])
    if (!Number.isFinite(n) || n < 0) throw new Error('时间点必须是 0 或正数')
    next[field] = n
  }
  const hasAny = fields.some((field) => next[field] !== undefined)
  if (!hasAny) {
    delete entry.holdStart
    delete entry.holdEnd
    delete entry.fallStart
    return
  }
  if (!Number.isFinite(next.holdStart) || !Number.isFinite(next.holdEnd)) {
    throw new Error('拖拽时间线至少需要开始点和保持结束点')
  }
  if (next.holdEnd <= next.holdStart) throw new Error('悬空保持结束点必须大于开始点')
  const duration = entry.file ? readWebmDurationSeconds(path.resolve(root, entry.file)) : null
  if (next.fallStart !== undefined) {
    if (next.fallStart < next.holdEnd) throw new Error('落下开始点不能早于悬空结束点')
    if (duration && next.fallStart > duration + 0.05) throw new Error('落下开始点不能超过视频时长')
  }
  if (duration && next.holdEnd > duration + 0.05) throw new Error('悬空结束点不能超过视频时长')
  entry.holdStart = next.holdStart
  entry.holdEnd = next.holdEnd
  if (next.fallStart !== undefined) entry.fallStart = next.fallStart
  else delete entry.fallStart
}

function applyActionOp(skin, manifest, payload) {
  const p = payload && typeof payload === 'object' ? payload : {}
  const copied = []
  const removed = new Set()
  const rememberRemoved = (entry) => collectEntryFileRefs(entry, removed)
  const batchInputs = () => {
    const raw = Array.isArray(p.files) ? p.files : []
    const inputs = raw.length ? raw : [{ filePath: p.filePath, name: p.name }]
    return inputs.map((item) =>
      typeof item === 'string'
        ? { filePath: item }
        : item && typeof item === 'object'
          ? item
          : {}
    )
  }
  const addVideo = (kind, filePath) => {
    const video = validateVideoFile(filePath)
    const copiedFile = copyVideoIntoRoot(skin.root, skin.isBuiltin, kind, video.full)
    copied.push(copiedFile.full)
    return { rel: copiedFile.rel, name: stripVideoExtension(path.basename(video.full)) }
  }
  try {
    if (p.op === 'set-fixed') {
      const group = String(p.group || '')
      if (!['idle', 'mutter', 'dragged', 'sleep'].includes(group)) {
        throw new Error('不支持的固定动作分组')
      }
      const semantic = FIXED_SEMANTICS[group]
      const added = addVideo(group, p.filePath)
      const entry = { semantic, file: added.rel, name: added.name, loop: group === 'idle' }
      if (group === 'sleep') {
        const list = manifest.core.sleep
        const index = list.findIndex((item) => item && item.semantic === semantic)
        if (index >= 0) {
          rememberRemoved(list[index])
          list[index] = entry
        }
        else list.unshift(entry)
      } else {
        for (const old of manifest.core[group] || []) rememberRemoved(old)
        manifest.core[group] = [entry]
      }
    } else if (p.op === 'set-sleep-clip') {
      const part = String(p.part || '')
      const semantic = SLEEP_PART_SEMANTICS[part]
      if (!semantic) throw new Error('不支持的睡眠片段')
      const added = addVideo('sleep', p.filePath)
      const list = Array.isArray(manifest.core.sleep) ? manifest.core.sleep : []
      const entry = {
        semantic,
        file: added.rel,
        name: added.name,
        loop: part === 'loop'
      }
      const index = list.findIndex((item) => item && item.semantic === semantic)
      if (index >= 0) {
        rememberRemoved(list[index])
        list[index] = entry
      }
      else list.push(entry)
      const order = ['state.sleep', 'state.sleep.start', 'state.sleep.end']
      list.sort((a, b) => order.indexOf(a && a.semantic) - order.indexOf(b && b.semantic))
      manifest.core.sleep = list
    } else if (p.op === 'add-click') {
      for (const input of batchInputs()) {
        const added = addVideo('click', input.filePath)
        const { id, semantic } = uniqueClickSemantic(manifest)
        const name =
          cleanText(stripVideoExtension(input.name || p.name), MAX_NAME_CHARS) ||
          added.name ||
          '点击回应'
        manifest.core.click.push({ semantic, id, name, label: name, file: added.rel })
      }
    } else if (p.op === 'add-custom') {
      for (const input of batchInputs()) {
        const added = addVideo('action', input.filePath)
        const id = uniqueCustomId(manifest)
        const name = cleanText(input.name || p.name, MAX_NAME_CHARS) || added.name
        if (!name) throw new Error('请给动作起个名字')
        const triggers = validateTriggerList(p.triggers, '动作 ' + name)
        manifest.customActions.push({
          id,
          name,
          file: added.rel,
          enabled: p.enabled !== false,
          triggers
        })
      }
    } else if (p.op === 'replace-file') {
      const target = findAnyEntry(manifest, cleanText(p.semantic, 120))
      if (!target) throw new Error('找不到要替换的动作')
      const added = addVideo('action', p.filePath)
      rememberRemoved(target.entry)
      if (target.kind === 'core') {
        target.entry.file = added.rel
        target.entry.name = added.name
        delete target.entry.seq
      } else {
        target.entry.file = added.rel
      }
    } else if (p.op === 'remove') {
      const semantic = cleanText(p.semantic, 120)
      const target = findAnyEntry(manifest, semantic)
      if (!target) throw new Error('找不到要删除的动作')
      if (target.kind === 'core' && target.group === 'idle') {
        throw new Error('待机动作不能删除，只能替换')
      }
      rememberRemoved(target.entry)
      if (target.kind === 'core') manifest.core[target.group].splice(target.index, 1)
      else manifest.customActions.splice(target.index, 1)
    } else if (p.op === 'update') {
      const semantic = cleanText(p.semantic, 120)
      const target = findAnyEntry(manifest, semantic)
      if (!target) throw new Error('找不到要修改的动作')
      const patch = p.patch && typeof p.patch === 'object' ? p.patch : {}
      if (target.kind === 'custom') {
        if (Object.prototype.hasOwnProperty.call(patch, 'name')) {
          const name = cleanText(patch.name, MAX_NAME_CHARS)
          if (!name) throw new Error('动作名称不能为空')
          target.entry.name = name
        }
        if (Object.prototype.hasOwnProperty.call(patch, 'enabled')) {
          target.entry.enabled = patch.enabled !== false
        }
        if (Object.prototype.hasOwnProperty.call(patch, 'triggers')) {
          target.entry.triggers = validateTriggerList(
            patch.triggers,
            '动作 ' + (target.entry.name || target.entry.id)
          )
        }
      } else if (target.entry.semantic === 'emote.dragged') {
        applyDraggedTimeline(target.entry, patch, skin.root)
        if (Object.prototype.hasOwnProperty.call(patch, 'name')) {
          const name = cleanText(patch.name, MAX_NAME_CHARS)
          if (name) target.entry.name = name
        }
      } else if (target.group === 'click') {
        if (Object.prototype.hasOwnProperty.call(patch, 'name')) {
          const name = cleanText(patch.name, MAX_NAME_CHARS)
          if (!name) throw new Error('动作名称不能为空')
          target.entry.name = name
          target.entry.label = name
        }
      } else {
        throw new Error('这个固定动作不支持修改')
      }
    } else {
      throw new Error('不支持的操作')
    }
    return { copied, removed: [...removed] }
  } catch (e) {
    for (const file of copied) {
      try {
        fs.rmSync(file, { force: true })
      } catch {}
    }
    throw e
  }
}

export function initSkinIpc(hooks = {}) {
  const { skinsCtl, consoleCtl, log = () => {}, generateActionLines } = hooks
  const actionLineJobs = new Map()

  const currentSkin = () => {
    try {
      return skinsCtl && typeof skinsCtl.getCurrentSkin === 'function' ? skinsCtl.getCurrentSkin() : null
    } catch {
      return null
    }
  }

  const findSkin = (id) => {
    const list = skinsCtl && typeof skinsCtl.getSkins === 'function' ? skinsCtl.getSkins() : []
    return id ? list.find((skin) => skin.id === id) || null : null
  }

  const refresh = (reloadPage = false) => {
    try {
      if (skinsCtl && typeof skinsCtl.refreshAfterManagement === 'function') {
        skinsCtl.refreshAfterManagement({ reloadPage })
      } else if (skinsCtl && typeof skinsCtl.loadSkins === 'function') {
        skinsCtl.loadSkins()
      }
    } catch (e) {
      log('skin manage refresh failed: ' + (e && e.message ? e.message : e))
    }
    try {
      consoleCtl?.broadcastConsoleState?.()
    } catch {}
  }

  const detailOfCurrent = () => buildDetail(currentSkin(), skinsCtl)

  async function pickVideo() {
    const parent = consoleCtl?.getConsoleWin?.()
    const options = {
      title: '选择视频动作',
      properties: ['openFile'],
      filters: [{ name: 'WebM 视频', extensions: ['webm'] }]
    }
    const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (!picked || picked.canceled || !picked.filePaths || !picked.filePaths.length) {
      return { ok: true, canceled: true }
    }
    const filePath = picked.filePaths[0]
    const video = validateVideoFile(filePath)
    return {
      ok: true,
      path: filePath,
      name: path.basename(filePath),
      size: video.size,
      duration: video.duration,
      url: safeFileUrl(filePath)
    }
  }

  async function pickVideos() {
    const parent = consoleCtl?.getConsoleWin?.()
    const options = {
      title: '选择视频动作（可多选）',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'WebM 视频', extensions: ['webm'] }]
    }
    const picked = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (!picked || picked.canceled || !picked.filePaths || !picked.filePaths.length) {
      return { ok: true, canceled: true, videos: [] }
    }
    const videos = picked.filePaths.map((filePath) => {
      const video = validateVideoFile(filePath)
      return {
        path: filePath,
        name: path.basename(filePath),
        size: video.size,
        duration: video.duration,
        url: safeFileUrl(filePath)
      }
    })
    return { ok: true, videos }
  }

  function createUserSkin(p, thumbnailBuffer = null) {
    const name = cleanText(p.name, MAX_NAME_CHARS)
    if (!name) throw new Error('请填写形象名称')
    const video = validateVideoFile(p.filePath)
    fs.mkdirSync(USER_SKINS_DIR, { recursive: true })
    let id = 'custom-' + shortId()
    let target = path.join(USER_SKINS_DIR, id)
    for (let i = 0; i < 10 && fs.existsSync(target); i += 1) {
      id = 'custom-' + shortId()
      target = path.join(USER_SKINS_DIR, id)
    }
    const width = normalizeDimension(p.width, 640)
    const height = normalizeDimension(p.height, 360)
    const actionsDir = path.join(target, 'actions')
    try {
      fs.mkdirSync(actionsDir, { recursive: true })
      fs.copyFileSync(video.full, path.join(actionsDir, 'idle.webm'))
      writeTextAtomic(
        path.join(target, 'skin.json'),
        JSON.stringify(
          {
            id,
            name,
            renderer: 'sprite',
            window: { width, height },
            cropPad: 0.3
          },
          null,
          2
        )
      )
      const manifest = {
        schemaVersion: 1,
        skinId: id,
        core: {
          idle: [
            {
              semantic: 'state.idle',
              file: 'actions/idle.webm',
              name: stripVideoExtension(path.basename(video.full)),
              loop: true
            }
          ],
          click: [],
          mutter: [],
          dragged: [],
          sleep: []
        },
        customActions: []
      }
      const fakeSkin = { id, root: target, isBuiltin: false }
      validateManifestForSave(fakeSkin, manifest)
      writeTextAtomic(path.join(target, 'actions.json'), JSON.stringify(manifest, null, 2))
      writeThumbnail(target, thumbnailBuffer)
      refresh(false)
      return id
    } catch (e) {
      try {
        fs.rmSync(target, { recursive: true, force: true })
      } catch {}
      throw e
    }
  }

  function normalizeDimension(value, fallback) {
    const n = Number(value)
    if (!Number.isFinite(n) || n < 16 || n > 4096) return fallback
    return Math.round(n)
  }

  ipcMain.handle('console:skins:detail', (_event, skinId) => {
    const id = cleanText(skinId, 120)
    const target = id ? findSkin(id) : currentSkin()
    if (!target) return { ok: false, error: id ? '找不到这个形象' : '当前没有可用形象' }
    return buildDetail(target, skinsCtl)
  })
  ipcMain.handle('console:skins:pick-video', async () => {
    try {
      return await pickVideo()
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })
  ipcMain.handle('console:skins:pick-videos', async () => {
    try {
      return await pickVideos()
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })
  ipcMain.handle('console:skins:action-lines-status', async () => ({
    ok: true,
    jobs: Array.from(actionLineJobs.values())
      .map((job) => ({ ...job }))
      .sort((a, b) => Number(b.startedAt) - Number(a.startedAt))
  }))
  ipcMain.handle('console:skins:action-lines-ack', async (_event, skinIdRaw) => {
    const skinId = cleanText(skinIdRaw, 120)
    const job = skinId ? actionLineJobs.get(skinId) : null
    if (job && !job.running) job.seen = true
    return { ok: true }
  })
  ipcMain.handle('console:skins:generate-action-lines', async (_event, skinIdRaw) => {
    let job = null
    try {
      const skinId = cleanText(skinIdRaw, 120)
      const target = skinId ? findSkin(skinId) : currentSkin()
      if (!target) throw new Error('找不到要生成台词的形象')
      if (!canEditSkin(target)) throw new Error('发布版不能修改默认形象')
      const customActions = (target.actions?.customActions || []).filter(
        (action) =>
          action &&
          action.semantic &&
          (action.autoTriggers?.length || action.festivalTriggers?.length)
      )
      const fixedLineActions = []
      const seenFixed = new Set()
      const animations = target.actions?.animations || {}
      for (const { group, pool, label } of ACTION_LINE_FIXED_GROUPS) {
        const semantics = Array.isArray(target.actions?.core?.[group])
          ? target.actions.core[group]
          : []
        for (const semantic of semantics) {
          if (typeof semantic !== 'string' || !semantic || seenFixed.has(semantic)) continue
          seenFixed.add(semantic)
          const entry = animations[semantic] && typeof animations[semantic] === 'object'
            ? animations[semantic]
            : null
          const name =
            cleanText(
              entry?.label || entry?.name || FIXED_LABELS[semantic] || `${label} ${semantic}`,
              MAX_NAME_CHARS
            ) || label
          fixedLineActions.push({
            semantic,
            id: entry && entry.id ? entry.id : undefined,
            name,
            pools: [pool]
          })
        }
      }
      const actions = [
        ...customActions.map((action) => ({
          semantic: action.semantic,
          id: action.id,
          name: action.name || action.id,
          pools: [
            ...(action.autoTriggers?.length ? ['daily'] : []),
            ...(action.festivalTriggers?.length ? ['festival'] : [])
          ],
          holidays: (action.festivalTriggers || [])
            .map((trigger) => {
              const festival = FESTIVALS.find((item) => item.id === trigger.holiday)
              return festival ? festival.name : trigger.holiday
            })
            .filter(Boolean)
        })),
        ...fixedLineActions
      ]
      if (!actions.length) throw new Error('当前形象没有可生成台词的动作')
      if (typeof generateActionLines !== 'function') throw new Error('模型服务不可用')
      const currentJob = actionLineJobs.get(target.id)
      if (currentJob && currentJob.running) {
        throw new Error('这个形象正在后台生成台词，请稍后再试')
      }
      job = {
        skinId: target.id,
        skinName: target.name || target.id,
        running: true,
        startedAt: Date.now(),
        finishedAt: null,
        total: actions.length,
        generated: 0,
        calls: 0,
        batch: 0,
        ok: null,
        error: '',
        seen: false
      }
      actionLineJobs.set(target.id, job)
      log(`action lines generating: ${target.id} actions=${actions.length}`)
      const result = await generateActionLines(
        actions,
        { skinId: target.id, skinName: target.name || target.id },
        {
          onProgress(progress) {
            if (!progress || !job) return
            job.generated = Math.max(job.generated, Number(progress.generated) || 0)
            job.calls = Math.max(job.calls, Number(progress.calls) || 0)
            job.batch = Math.max(job.batch, Number(progress.batch) || 0)
          }
        }
      )
      if (!result || !result.ok) throw new Error((result && result.error) || '生成动作台词失败')
      const lines = result.lines && typeof result.lines === 'object' ? result.lines : {}
      if (!Object.keys(lines).length) throw new Error('模型没有生成有效台词')
      writeTextAtomic(
        path.join(target.root, 'action-lines.json'),
        JSON.stringify(
          {
            schemaVersion: 1,
            skinId: target.id,
            generatedAt: new Date().toISOString(),
            lines
          },
          null,
          2
        )
      )
      log(`action lines saved: ${target.id} generated=${Object.keys(lines).length}/${actions.length}`)
      job.generated = Object.keys(lines).length
      job.finishedAt = Date.now()
      job.running = false
      job.ok = true
      refresh(false)
      return {
        ok: true,
        generated: Object.keys(lines).length,
        total: actions.length,
        missing: Math.max(0, actions.length - Object.keys(lines).length)
      }
    } catch (e) {
      if (job) {
        job.running = false
        job.finishedAt = Date.now()
        job.ok = false
        job.error = e && e.message ? e.message : String(e)
      }
      return { ok: false, error: e && e.message ? e.message : String(e) }
    } finally {
      if (job && job.running) {
        job.running = false
        job.finishedAt = Date.now()
        job.ok = false
        if (!job.error) job.error = '生成动作台词失败'
      }
    }
  })
  ipcMain.handle('console:skins:manage', async (_event, input) => {
    const p = input && typeof input === 'object' ? input : {}
    try {
      const thumbnailBuffer = ['create', 'set-fixed', 'replace-file', 'save-thumbnail'].includes(p.op)
        ? decodeThumbnailDataUrl(p.thumbnailDataUrl)
        : null
      if (p.op === 'create') {
        const id = createUserSkin(p, thumbnailBuffer)
        const created = findSkin(id)
        return { ok: true, id, detail: buildDetail(created, skinsCtl) }
      }
      if (p.op === 'save-thumbnail') {
        const target = p.skinId ? findSkin(cleanText(p.skinId, 120)) : currentSkin()
        if (!target) throw new Error('找不到当前形象')
        if (!canEditSkin(target)) throw new Error('发布版不能修改默认形象')
        if (!thumbnailBuffer) throw new Error('缺少缩略图')
        writeThumbnail(target.root, thumbnailBuffer)
        refresh(false)
        return { ok: true, detail: buildDetail(findSkin(target.id) || target, skinsCtl) }
      }
      if (p.op === 'rename-skin') {
        const target = p.skinId ? findSkin(cleanText(p.skinId, 120)) : currentSkin()
        if (!target) throw new Error('找不到要重命名的形象')
        if (target.isBuiltin) throw new Error('默认形象不能重命名')
        if (!canEditSkin(target)) throw new Error('发布版不能修改默认形象')
        const name = cleanText(p.name, MAX_NAME_CHARS)
        if (!name) throw new Error('请填写形象名称')
        const file = path.join(target.root, 'skin.json')
        let skinJson
        try {
          skinJson = JSON.parse(fs.readFileSync(file, 'utf8'))
        } catch {
          throw new Error('读取形象配置失败')
        }
        skinJson.name = name
        writeTextAtomic(file, JSON.stringify(skinJson, null, 2))
        refresh(false)
        return { ok: true, detail: buildDetail(findSkin(target.id) || target, skinsCtl) }
      }
      if (p.op === 'delete-skin') {
        const target = p.skinId ? findSkin(cleanText(p.skinId, 120)) : currentSkin()
        if (!target) throw new Error('找不到要删除的形象')
        if (target.isBuiltin) throw new Error('默认形象不能删除')
        if (!canEditSkin(target)) throw new Error('发布版不能删除默认形象')
        const skins = skinsCtl.getSkins()
        if (skins.length <= 1) throw new Error('不能删除最后一个形象')
        if (target.id === (currentSkin() && currentSkin().id)) {
          const fallback = skins.find((skin) => skin.id !== target.id)
          if (fallback) writeConfig({ skin: fallback.id })
        }
        fs.rmSync(target.root, { recursive: true, force: true })
        refresh(true)
        return { ok: true, deleted: target.id, detail: detailOfCurrent() }
      }
      const target = p.skinId ? findSkin(cleanText(p.skinId, 120)) : currentSkin()
      if (!target) throw new Error('找不到当前形象')
      if (!canEditSkin(target)) throw new Error('发布版不能修改默认形象')
      const manifest = cloneManifest(effectiveManifest(target))
      if (!manifest.core) manifest.core = { idle: [], click: [], mutter: [], dragged: [], sleep: [] }
      if (!Array.isArray(manifest.customActions)) manifest.customActions = []
      const { copied, removed } = applyActionOp(target, manifest, p)
      try {
        writeManifest(target, manifest)
      } catch (e) {
        for (const file of copied) {
          try {
            fs.rmSync(file, { force: true })
          } catch {}
        }
        throw e
      }
      removeUnreferencedActionFiles(target, manifest, removed, log)
      if (thumbnailBuffer) writeThumbnail(target.root, thumbnailBuffer)
      const isCurrent = target.id === (currentSkin() && currentSkin().id)
      refresh(isCurrent)
      return { ok: true, detail: buildDetail(findSkin(target.id) || target, skinsCtl) }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })
}
