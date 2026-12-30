import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { configPath, readConfig, writeConfig } from '../core/config-store.mjs'
import { DATA_DIR } from '../core/data-store.mjs'
import { buildSkinActions, CORE_ACTION_GROUPS } from '../core/skin-actions.mjs'
import { readWebmDurationSeconds } from '../core/webm-meta.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SKINS_DIR = path.join(__dirname, '..', '..', 'skins')
const USER_SKINS_DIR = path.join(DATA_DIR, 'skins')

function readJsonFile(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function toFileUrl(file) {
  return pathToFileURL(path.resolve(file)).href
}

function isWithinRoot(root, full) {
  const rel = path.relative(path.resolve(root), path.resolve(full))
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function resolveActionEntry(raw, root, absolute, log) {
  if (typeof raw === 'string') return resolveActionEntry({ file: raw }, root, absolute, log)
  if (!raw || typeof raw !== 'object') return raw
  const entry = { ...raw }
  if (typeof entry.file === 'string' && entry.file.trim()) {
    const rel = entry.file.trim().replace(/\\/g, '/')
    const full = path.resolve(root, rel)
    if (!isWithinRoot(root, full)) {
      log('skin action outside root, skipped: ' + rel)
      return null
    }
    if (!fs.existsSync(full)) {
      log('skin action missing, skipped: ' + rel)
      return null
    }
  entry.file = rel
  if (/\.webm$/i.test(full)) {
    const duration = readWebmDurationSeconds(full)
    if (Number.isFinite(duration) && duration > 0) entry.duration = duration
  }
  if (absolute) entry.src = toFileUrl(full)
  }
  if (Array.isArray(entry.seq)) {
    const seq = []
    for (const part of entry.seq) {
      const resolved = resolveActionEntry(part, root, absolute, log)
      if (resolved && !resolved.seq) seq.push(resolved)
    }
    if (seq.length) entry.seq = seq
    else delete entry.seq
  }
  if (!entry.file && (!Array.isArray(entry.seq) || !entry.seq.length) && !entry.clip) return null
  return entry
}

function applyResolvedActions(skinActions, root, absolute, log) {
  const animations = {}
  for (const [sem, raw] of Object.entries(skinActions.animations || {})) {
    const entry = resolveActionEntry(raw, root, absolute, log)
    if (entry) animations[sem] = entry
  }
  composeSleepSequence(animations)
  const core = {}
  for (const group of CORE_ACTION_GROUPS) {
    core[group] = (skinActions.core && skinActions.core[group] ? skinActions.core[group] : []).filter(
      (sem) => !!animations[sem]
    )
  }
  const customActions = (skinActions.customActions || [])
    .filter((action) => !!animations[action.semantic])
    .map((action) => ({ ...action, available: true }))
  return { ...skinActions, animations, core, customActions }
}

function composeSleepSequence(animations) {
  const main = animations['state.sleep']
  if (!main) return
  const start = animations['state.sleep.start']
  const end = animations['state.sleep.end']
  const mainSeq = Array.isArray(main.seq) && main.seq.length ? main.seq : null
  if (mainSeq) {
    if (!(start && start.file) && !(end && end.file)) return
    const loopParts = mainSeq.filter((part) => part && part.loop)
    const loopSegments = loopParts.length ? loopParts : mainSeq
    const seq = []
    if (start && start.file) seq.push({ ...start, loop: false })
    for (const part of loopSegments) seq.push({ ...part, loop: true })
    if (end && end.file) seq.push({ ...end, loop: false })
    animations['state.sleep'] = { ...main, loop: true, seq }
    return
  }
  if (!main.file) return
  const seq = []
  if (start && start.file) seq.push({ ...start, loop: false })
  seq.push({ ...main, loop: true })
  if (end && end.file) seq.push({ ...end, loop: false })
  animations['state.sleep'] =
    seq.length > 1 ? { ...main, loop: true, seq } : { ...main, loop: true }
}

function readOptionalActions(root, log) {
  const file = path.join(root, 'actions.json')
  if (!fs.existsSync(file)) return null
  try {
    return readJsonFile(file)
  } catch (e) {
    log('actions.json parse failed: ' + (e && e.message ? e.message : e))
    return null
  }
}

function readOptionalActionLines(root, log) {
  const file = path.join(root, 'action-lines.json')
  if (!fs.existsSync(file)) return {}
  try {
    const raw = readJsonFile(file)
    const source = raw && typeof raw === 'object' ? raw.lines : null
    if (!source || typeof source !== 'object') return {}
    const out = {}
    for (const [semantic, value] of Object.entries(source)) {
      if (!Array.isArray(value)) continue
      const lines = value
        .map((line) => String(line ?? '').trim())
        .filter(Boolean)
        .slice(0, 5)
      if (lines.length) out[semantic] = lines
    }
    return out
  } catch (e) {
    log('action-lines.json parse failed: ' + (e && e.message ? e.message : e))
    return {}
  }
}

function readSkinDirectory(root, dirName, isBuiltin, log) {
  const file = path.join(root, dirName, 'skin.json')
  const j = readJsonFile(file)
  const renderer = j.renderer === 'sprite' ? 'sprite' : '3d'
  const baseAnimations = j.animations && typeof j.animations === 'object' ? j.animations : {}
  const inputManifest = readOptionalActions(path.join(root, dirName), log)
  let manifest = inputManifest
  if (inputManifest && inputManifest.skinId && inputManifest.skinId !== dirName) {
    log(`skin action skinId mismatch, ignored: ${dirName} vs ${inputManifest.skinId}`)
    manifest = null
  }
  const rawActions = buildSkinActions({
    skinId: dirName,
    baseAnimations,
    actions: manifest
  })
  for (const warning of rawActions.warnings || []) log(`skin actions (${dirName}): ${warning}`)
  const actions = applyResolvedActions(rawActions, path.join(root, dirName), true, log)
  const anims = actions.animations
  if (renderer === 'sprite' && !isBuiltin && !anims['state.idle'] && !anims.idle) {
    throw new Error('user skin has no idle/sprite video')
  }
  const idleEntry =
    anims['state.idle'] ||
    anims.idle ||
    (Object.keys(anims).length ? anims[Object.keys(anims)[0]] : null) ||
    j.sprite ||
    {}
  const spriteFile =
    typeof idleEntry === 'string' ? idleEntry : idleEntry && typeof idleEntry.file === 'string' ? idleEntry.file : ''
  if (renderer === 'sprite' && !spriteFile && !isBuiltin) {
    throw new Error('user skin has no idle/sprite video')
  }
  const isVideo = /\.(webm|mp4)$/i.test(spriteFile) || (idleEntry && idleEntry.kind === 'video')
  return {
    id: dirName,
    name: j.name || dirName,
    renderer,
    model: j.model || 'model.glb',
    camera: j.camera || {},
    window: j.window || null,
    crop: j.crop || (j.sprite && j.sprite.crop) || 'auto',
    cropPad: typeof j.cropPad === 'number' ? j.cropPad : 0.3,
    anims,
    actions,
    actionLines: readOptionalActionLines(path.join(root, dirName), log),
    facing: j.facing || {},
    bubbleAnchor: j.bubbleAnchor || null,
    sprite: { kind: isVideo ? 'video' : 'image', file: spriteFile, src: spriteFile ? toFileUrl(path.resolve(root, dirName, spriteFile)) : '' },
    root: path.join(root, dirName),
    isBuiltin,
    modelSrc: renderer === '3d' ? toFileUrl(path.resolve(root, dirName, j.model || 'model.glb')) : ''
  }
}

export function initSkins(hooks = {}) {
  const {
    log = () => {},
    getWin = () => null,
    behaviorCtl,
    bubbleCtl,
    windowCtl,
    trayCtl,
    petTransform
  } = hooks


let skins = []
let currentSkin = null
let skinSwitchSeq = 0

function loadSkins() {
  const prevId = currentSkin ? currentSkin.id : null
  skins = []
  let names = []
  let userNames = []
  try {
    names = fs
      .readdirSync(SKINS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  } catch (e) {
    log('skins dir: ' + e.message)
  }
  try {
    fs.mkdirSync(USER_SKINS_DIR, { recursive: true })
    userNames = fs
      .readdirSync(USER_SKINS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  } catch (e) {
    log('user skins dir: ' + e.message)
  }
  const addSkin = (root, name, isBuiltin) => {
    if (skins.some((s) => s.id === name)) {
      if (!isBuiltin) log('user skin id conflicts with built-in, skipped: ' + name)
      return
    }
    try {
      skins.push(readSkinDirectory(root, name, isBuiltin, log))
    } catch (e) {
      log('skin parse failed: ' + name + ' ' + (e && e.message ? e.message : e))
    }
  }
  for (const name of names) addSkin(SKINS_DIR, name, true)
  for (const name of userNames) addSkin(USER_SKINS_DIR, name, false)
  if (!skins.length) {
    log('skins: no available skin')
  }
  const cfg = readConfig()
  currentSkin = skins.find((s) => s.id === cfg.skin) || skins[0] || null
  if ((currentSkin ? currentSkin.id : null) !== prevId) {
    try {
      behaviorCtl?.onSkinChanged?.()
    } catch {}
  }
  log('skins: ' + skins.map((s) => s.id).join(',') + ' | current=' + (currentSkin ? currentSkin.id : 'none'))
}

// 监听内置和用户形象目录：动作/形象配置变化后自动重载；当前形象素材变化时重载桌宠页面。
let skinWatchTimer = null
const MEDIA_RE = /\.(glb|webm|mp4|webp|apng|gif)$/i
const mediaMtimes = new Map()

function rememberCurrentMediaMtimes() {
  mediaMtimes.clear()
  if (!currentSkin) return
  const dir = currentSkin.root
  try {
    for (const rel of fs.readdirSync(dir, { recursive: true })) {
      const full = path.join(dir, String(rel))
      if (!MEDIA_RE.test(full)) continue
      try {
        mediaMtimes.set(full, fs.statSync(full).mtimeMs)
      } catch {}
    }
  } catch {}
}

function handleSkinsWatch(root, changed) {
  const rel = String(changed || '').replace(/\\/g, '/')
  const media = MEDIA_RE.test(rel)
  const base = rel.split('/').pop() || ''
  if (rel && !media && base !== 'skin.json' && base !== 'actions.json') return
  clearTimeout(skinWatchTimer)
  skinWatchTimer = setTimeout(() => {
    if (media) {
      const full = path.resolve(root, rel)
      let mtime = 0
      try {
        mtime = fs.statSync(full).mtimeMs
      } catch {
        return
      }
      const prev = mediaMtimes.get(full)
      if (prev !== undefined && mtime === prev) return
      mediaMtimes.set(full, mtime)
      if (currentSkin && isWithinRoot(currentSkin.root, full)) {
        log('skin media changed, reload page: ' + rel)
        reloadPetPage()
      }
      return
    }
    const prevId = currentSkin && currentSkin.id
    log((base || 'skin config') + ' changed, reload skins')
    loadSkins()
    rememberCurrentMediaMtimes()
    trayCtl.buildTrayMenu()
    bubbleCtl.setManualAnchor(currentSkin && currentSkin.bubbleAnchor)
    applySkinGeometry()
    if ((currentSkin && currentSkin.id) !== prevId) {
      reloadPetPage()
      return
    }
    // 映射变了要重新推给渲染层；页面不用重载
    try {
      if (getWin() && !getWin().isDestroyed() && currentSkin) {
        getWin().webContents.send('skin:animations', JSON.stringify(currentSkin.anims || {}))
        getWin().webContents.send('skin:facing', Number((currentSkin.facing && currentSkin.facing.offset) || 0))
      }
    } catch {}
  }, 300)
}

function watchSkins() {
  for (const [root, label] of [
    [SKINS_DIR, 'skins'],
    [USER_SKINS_DIR, 'user skins']
  ]) {
    try {
      if (root === USER_SKINS_DIR) fs.mkdirSync(root, { recursive: true })
      fs.watch(root, { recursive: true }, (_evt, file) => handleSkinsWatch(root, String(file || '')))
      log('watching ' + label + ' dir')
    } catch (e) {
      log('watch ' + label + ' fail: ' + (e && e.message ? e.message : e))
    }
  }
}

function skinQuery() {
  if (!currentSkin) return {}
  // 值保持原样，交给 Electron 的 loadFile({query}) 去编码；渲染层 URLSearchParams 会自动解码
  if (currentSkin.renderer === 'sprite') {
    return {
      skin: currentSkin.id,
      renderer: 'sprite',
      spriteKind: currentSkin.sprite.kind,
      crop: currentSkin.crop || 'auto',
      cropPad: String(currentSkin.cropPad ?? 0.3),
      sprite: currentSkin.sprite.src
    }
  }
  return {
    skin: currentSkin.id,
    renderer: '3d',
    model: currentSkin.modelSrc,
    fov: String(currentSkin.camera.fov ?? 32),
    margin: String(currentSkin.camera.margin ?? 1.2)
  }
}

function loadPetPage() {
  const win = getWin()
  if (!win || win.isDestroyed()) return
  win.loadFile(path.join(__dirname, '..', 'index.html'), { query: skinQuery() }).catch((e) => log('loadFile: ' + e))
}

// 托盘「重新加载」：和切形象一样先透明遮住，等首帧/裁剪布局完成再显形，
// 否则视频鱼会先按旧的宽高显示一帧，再缩到裁剪后的尺寸，看起来"先大后小"。
let petReloadSeq = 0
function kickIdleAfterReload() {
  if (!behaviorCtl || typeof behaviorCtl.petPlay !== 'function') return
  try {
    if (
      typeof behaviorCtl.isBehaviorSleeping === 'function' &&
      behaviorCtl.isBehaviorSleeping()
    ) {
      return
    }
    behaviorCtl.petPlay('state.idle', { silentBubble: true })
  } catch {}
}

async function reloadPetPage() {
  const win = getWin()
  if (!win || win.isDestroyed()) return
  const seq = ++petReloadSeq
  petTransform.beginAspectTransition()
  let done = false
  const finish = () => {
    if (done || seq !== petReloadSeq) return
    done = true
    petTransform.endAspectTransition()
    if (win && !win.isDestroyed()) win.setOpacity(1)
    kickIdleAfterReload()
    log('page reloaded')
  }
  try {
    win.setOpacity(0)
  } catch {}
  behaviorCtl.setAnimBusy(false)
  behaviorCtl.setCurrentSem('state.idle')
  win.webContents.once('did-finish-load', async () => {
    if (seq !== petReloadSeq) return
    await windowCtl.waitPetReady(3000)
    finish()
  })
  setTimeout(finish, 5000)
  loadPetPage()
}

function switchSkin(id) {
  const win = getWin()
  const target = skins.find((s) => s.id === id)
  if (!target) return
  if (currentSkin && currentSkin.id === id) {
    log('switchSkin ignored: already current ' + id)
    return
  }
  if (target.renderer === 'sprite' && !target.sprite.file) {
    log('switchSkin rejected: sprite file empty for ' + id)
    return
  }
  if (target.renderer === 'sprite' && !fs.existsSync(path.join(target.root, target.sprite.file))) {
    log('switchSkin rejected: sprite missing for ' + id + ' · ' + target.sprite.file)
    return
  }
  if (target.renderer === '3d' && !fs.existsSync(path.join(target.root, target.model))) {
    log('switchSkin rejected: model missing for ' + id + ' · ' + target.model)
    return
  }
  // 切换形象：只用「透明度」遮住过程，绝不用 hide/show——
  // Hide/Show 会触发 Windows 的窗口显示过渡动画（看起来像"消失→变形→出现"）。
  const seq = ++skinSwitchSeq
  const prevId = currentSkin ? currentSkin.id : ''
  let settled = false
  let failTimer = null
  petTransform.beginAspectTransition()
  if (win && !win.isDestroyed()) win.setOpacity(0)
  writeConfig({ skin: id })
  loadSkins()
  rememberCurrentMediaMtimes()
  bubbleCtl.resetAutoAnchor()
  bubbleCtl.setManualAnchor(currentSkin && currentSkin.bubbleAnchor)

  const cleanup = () => {
    if (failTimer) clearTimeout(failTimer)
    failTimer = null
    try {
      if (win && !win.isDestroyed()) {
        win.webContents.removeListener('did-fail-load', onFailLoad)
      }
    } catch {}
  }

  // 失败必须把窗口重新显出来、配置回退，否则下次启动也停在 opacity 0
  const fail = (why) => {
    if (settled || seq !== skinSwitchSeq) return
    settled = true
    cleanup()
    log(`skin switch failed: ${id} · ${why}`)
  behaviorCtl.setAnimBusy(false)
  behaviorCtl.setCurrentSem('state.idle')
    if (prevId) writeConfig({ skin: prevId })
    loadSkins()
    rememberCurrentMediaMtimes()
    trayCtl.buildTrayMenu()
    petTransform.endAspectTransition()
    if (win && !win.isDestroyed()) win.setOpacity(1)
  }

  const onFailLoad = (_e, code, desc, _url, isMainFrame) => {
    if (isMainFrame) fail(`load ${code} ${desc}`)
  }

  // 让透明先生效一帧，再改尺寸/加载页面
  setTimeout(() => {
    if (seq !== skinSwitchSeq) return
    applySkinGeometry()
    if (win && !win.isDestroyed()) {
      win.webContents.on('did-fail-load', onFailLoad)
      win.webContents.once('did-finish-load', async () => {
        if (settled || seq !== skinSwitchSeq) return
        await windowCtl.waitPetReady(3000)
        if (settled || seq !== skinSwitchSeq) return
        settled = true
        cleanup()
  behaviorCtl.setAnimBusy(false)
  behaviorCtl.setCurrentSem('state.idle')
        petTransform.endAspectTransition()
        if (win && !win.isDestroyed()) win.setOpacity(1)
        kickIdleAfterReload()
        log('skin switched: ' + id)
      })
    }
    failTimer = setTimeout(() => fail('timeout'), 6000)
    loadPetPage()
  }, 80)
  trayCtl.buildTrayMenu()
}

// 3D 鱼没有逐帧裁边信息，按形象声明/模型比例算窗口；
// 视频/图片形象使用渲染层加载后上报的固定透明画布（源画幅），换形象时由渲染层重新确定，
// 不能在这里先用旧窗口比例撑开，否则切形象时会短暂变形或漂移。
function applySkinGeometry() {
  const win = getWin()
  if (!currentSkin) return
  if (currentSkin.renderer === 'sprite') return
  const w = currentSkin.window && currentSkin.window.width
  const h = currentSkin.window && currentSkin.window.height
  const ratio = w && h ? w / h : currentSkin.renderer === '3d' ? 463 / 400 : 0
  if (!ratio) return
  petTransform.setRatio(ratio)
  if (typeof win !== 'undefined' && win && !win.isDestroyed()) {
    petTransform.updateSizeLimits()
    // 切形象只换窗口比例：保持左上角不动，避免看起来“位置变了”；不落盘位置
    petTransform.applyScale(petTransform.getScale(), true, false)
  }
}

function refreshAfterManagement({ reloadPage = false } = {}) {
  const prevId = currentSkin ? currentSkin.id : null
  loadSkins()
  rememberCurrentMediaMtimes()
  try {
    trayCtl.buildTrayMenu()
  } catch {}
  try {
    bubbleCtl.setManualAnchor(currentSkin && currentSkin.bubbleAnchor)
  } catch {}
  applySkinGeometry()
  if (reloadPage || (currentSkin ? currentSkin.id : null) !== prevId) {
    reloadPetPage()
    return
  }
  try {
    if (getWin() && !getWin().isDestroyed() && currentSkin) {
      getWin().webContents.send('skin:animations', JSON.stringify(currentSkin.anims || {}))
      getWin().webContents.send('skin:facing', Number((currentSkin.facing && currentSkin.facing.offset) || 0))
    }
  } catch {}
}

  return {
    loadSkins,
    rememberCurrentMediaMtimes,
    watchSkins,
    skinQuery,
    loadPetPage,
    reloadPetPage,
    switchSkin,
    applySkinGeometry,
    refreshAfterManagement,
    getSkins: () => skins,
    getCurrentSkin: () => currentSkin
  }
}
