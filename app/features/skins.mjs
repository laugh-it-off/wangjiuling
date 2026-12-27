import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { configPath, readConfig, writeConfig } from '../core/config-store.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SKINS_DIR = path.join(__dirname, '..', '..', 'skins')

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
  skins = []
  let names = []
  try {
    names = fs
      .readdirSync(SKINS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  } catch (e) {
    log('skins dir: ' + e.message)
  }
  for (const name of names) {
    const file = path.join(SKINS_DIR, name, 'skin.json')
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'))
      // renderer: "3d"/"glb"（glb 模型） 或 "sprite"（透明视频/动图）
      const renderer = j.renderer === 'sprite' ? 'sprite' : '3d'
      // 按 §12.2：animations 里每个语义名对应 { clip } 或 { file, loop }；
      // sprite 形象取 idle 那一条作为常驻画面
      const anims = j.animations && typeof j.animations === 'object' ? j.animations : {}
      const idleEntry =
        anims['state.idle'] || anims.idle || anims[Object.keys(anims)[0]] || j.sprite || {}
      const spriteFile = typeof idleEntry === 'string' ? idleEntry : idleEntry.file || ''
      const isVideo = /\.(webm|mp4)$/i.test(spriteFile) || idleEntry.kind === 'video'
      skins.push({
        id: name,
        name: j.name || name,
        renderer,
        model: j.model || 'model.glb',
        camera: j.camera || {},
        window: j.window || null,
        // 是否自动裁掉素材透明边（skin.json 里可写 "crop": "none" 关闭）
        crop: j.crop || (j.sprite && j.sprite.crop) || 'auto',
        cropPad: typeof j.cropPad === 'number' ? j.cropPad : 0.3,
        anims: j.animations || {},
        facing: j.facing || {},
        bubbleAnchor: j.bubbleAnchor || null, // 手动微调：{ x: 0.48, top: 0.06 }
        sprite: { kind: isVideo ? 'video' : 'image', file: spriteFile }
      })
    } catch (e) {
      log('skin parse failed: ' + name + ' ' + e.message)
    }
  }
  const cfg = readConfig()
  currentSkin = skins.find((s) => s.id === cfg.skin) || skins[0] || null
  log('skins: ' + skins.map((s) => s.id).join(',') + ' | current=' + (currentSkin ? currentSkin.id : 'none'))
}

// 监听 skins 目录：改 skin.json 后自动重载（调气泡锚点/映射时不用来回切形象）
let skinWatchTimer = null
const MEDIA_RE = /\.(glb|webm|mp4|webp|apng|gif)$/i
const mediaMtimes = new Map()

// 记录当前形象素材的 mtime：Windows 上读视频也会触发 fs.watch，
// 但只有 mtime 真的变了才说明文件被改过；不改的话绝不能重载页面（否则每个动作都重载）。
function rememberCurrentMediaMtimes() {
  mediaMtimes.clear()
  if (!currentSkin) return
  const dir = path.join(SKINS_DIR, currentSkin.id)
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

function watchSkins() {
  try {
    fs.watch(SKINS_DIR, { recursive: true }, (_evt, file) => {
      const changed = String(file || '')
      const media = /\.(glb|webm|mp4|webp|apng|gif)$/i.test(changed)
      if (changed && !changed.endsWith('skin.json') && !media) return
      clearTimeout(skinWatchTimer)
      skinWatchTimer = setTimeout(() => {
        if (media) {
          const full = path.join(SKINS_DIR, changed)
          let mtime = 0
          try {
            mtime = fs.statSync(full).mtimeMs
          } catch {
            return
          }
          const prev = mediaMtimes.get(full)
          if (prev === undefined) {
            mediaMtimes.set(full, mtime)
            if (!currentSkin || !changed.includes(currentSkin.id)) return
          } else {
            if (mtime === prev) return
            mediaMtimes.set(full, mtime)
          }
          // 模型/素材文件真的被改过：重载页面（带遮罩，避免先大后小）
          if (currentSkin && changed.includes(currentSkin.id)) {
            log('skin media changed, reload page: ' + changed)
            reloadPetPage()
          }
          return
        }
        log('skin.json changed, reload skins')
        loadSkins()
        rememberCurrentMediaMtimes()
        trayCtl.buildTrayMenu()
        bubbleCtl.setManualAnchor(currentSkin && currentSkin.bubbleAnchor)
        applySkinGeometry()
        // 映射变了要重新推给渲染层；页面不用重载
        try {
          if (getWin() && !getWin().isDestroyed() && currentSkin) {
            getWin().webContents.send('skin:animations', JSON.stringify(currentSkin.anims || {}))
            getWin().webContents.send('skin:facing', Number((currentSkin.facing && currentSkin.facing.offset) || 0))
          }
        } catch {}
      }, 300)
    })
    log('watching skins dir')
  } catch (e) {
    log('watch skins fail: ' + e.message)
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
      sprite: '../skins/' + currentSkin.id + '/' + currentSkin.sprite.file
    }
  }
  return {
    skin: currentSkin.id,
    renderer: '3d',
    model: '../skins/' + currentSkin.id + '/' + currentSkin.model,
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
  if (target.renderer === 'sprite' && !target.sprite.file) {
    log('switchSkin rejected: sprite file empty for ' + id)
    return
  }
  if (target.renderer === 'sprite' && !fs.existsSync(path.join(SKINS_DIR, target.id, target.sprite.file))) {
    log('switchSkin rejected: sprite missing for ' + id + ' · ' + target.sprite.file)
    return
  }
  if (target.renderer === '3d' && !fs.existsSync(path.join(SKINS_DIR, target.id, target.model))) {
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
        log('skin switched: ' + id)
      })
    }
    failTimer = setTimeout(() => fail('timeout'), 6000)
    loadPetPage()
  }, 80)
  trayCtl.buildTrayMenu()
}

// 形象包声明了 window 尺寸时，按它的宽高比算窗口（视频形象横屏、3D 鱼竖屏）
function applySkinGeometry() {
  const win = getWin()
  if (!currentSkin) return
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

  return {
    loadSkins,
    rememberCurrentMediaMtimes,
    watchSkins,
    skinQuery,
    loadPetPage,
    reloadPetPage,
    switchSkin,
    applySkinGeometry,
    getSkins: () => skins,
    getCurrentSkin: () => currentSkin
  }
}
