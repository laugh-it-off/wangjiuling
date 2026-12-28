import { BrowserWindow, screen } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { TMP_DIR } from '../core/data-store.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PET_ICON = path.join(__dirname, '..', '..', 'assets', 'wangjiuling.ico')

export function initPetWindow(hooks = {}) {
  const {
    log = () => {},
    getSize = () => ({ width: 344, height: 400 }),
    updateSizeLimits = () => {},
    displayCtl,
    getBehavior = () => ({}),
    setCurrentSem = () => {},
    getCurrentSkin = () => null,
    setStartupLayout = () => {},
    setWin = () => {},
    loadPetPage = () => {},
    waitPetReady = async () => {},
    isQuitting = () => false,
    skinQuery = () => ({}),
    bubbleCtl,
    consoleCtl,
    petPlay = () => {},
    maybeBubbleFor = () => {},
    wander = () => {},
    wakeUp = () => {},
    getDragOffset = () => null
  } = hooks

  let win = null
  let lastRenderReload = 0

  // 把当前形象的语义动作表交给渲染层（P1.6-1 播放器用）
  function sendSkinAnims() {
    try {
      const currentSkin = getCurrentSkin()
      if (win && !win.isDestroyed() && currentSkin) {
        win.webContents.send('skin:animations', JSON.stringify(currentSkin.anims || {}))
        win.webContents.send('skin:facing', Number((currentSkin.facing && currentSkin.facing.offset) || 0))
      }
    } catch {}
  }

  function createWindow() {
    const initial = getSize()
    win = new BrowserWindow({
      width: initial.width,
      height: initial.height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      maximizable: false,
      minimizable: false,
      skipTaskbar: true,
      hasShadow: false,
      thickFrame: false,
      show: false,
      alwaysOnTop: true,
      icon: PET_ICON,
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    setWin(win)

    win.setAlwaysOnTop(true, 'screen-saver')
    // hide/show、全屏应用、UAC 切换桌面后 Windows 可能把置顶状态丢掉，显示时重新钉一次
    win.on('show', () => {
      try {
        if (win && !win.isDestroyed()) win.setAlwaysOnTop(true, 'screen-saver')
      } catch {}
    })

    // 尺寸范围按缩放上下限算（不能锁成启动尺寸，否则放大被挡）
    updateSizeLimits()

    const wa = screen.getPrimaryDisplay().workArea
    displayCtl.placeFromConfig()
    setStartupLayout(true)
    setTimeout(() => {
      setStartupLayout(false)
    }, 1800)
    log(`window placed; primary workArea=${JSON.stringify(wa)}`)

    win.webContents.on('render-process-gone', (_e, d) => {
      log('render gone: ' + JSON.stringify(d))
      const behavior = getBehavior()
      behavior.animBusy = false
      setCurrentSem('state.idle')
      // 自动重载一次，别让桌宠一直空白；太频繁就只记日志
      const now = Date.now()
      if (now - lastRenderReload > 5000) {
        lastRenderReload = now
        setTimeout(() => {
          if (win && !win.isDestroyed()) loadPetPage()
        }, 1000)
      }
    })
    win.webContents.on('unresponsive', () => log('pet webContents unresponsive'))
    win.webContents.on('responsive', () => log('pet webContents responsive'))
    win.webContents.on('did-fail-load', (_e, code, desc) => log(`load fail ${code} ${desc}`))
    win.webContents.on('console-message', (_e, level, message) => log(`[renderer:${level}] ${message}`))
    win.webContents.on('did-finish-load', () => {
      log('page loaded')
      // 新页面从 idle 开始；旧页面的 animState(true) 不能带过来
      const behavior = getBehavior()
      behavior.animBusy = false
      setCurrentSem('state.idle')
      sendSkinAnims()
      // 渲染层是 module，监听注册可能晚一拍：再补发一次
      setTimeout(sendSkinAnims, 600)
    })

    // 验收/调试通道：往 .tmp\pet-cmd.json 写 {"op":"play","semantic":"state.sleep"} 就能让桌宠演一段
    const PET_CMD = path.join(TMP_DIR, 'pet-cmd.json')
    setInterval(() => {
      try {
        if (!fs.existsSync(PET_CMD)) return
        const raw = fs.readFileSync(PET_CMD, 'utf8')
        fs.unlinkSync(PET_CMD)
        const cmd = JSON.parse(raw)
        const behavior = getBehavior()
        if (cmd.op === 'busy') {
          behavior.busy = !!cmd.value
          log('pet busy=' + behavior.busy)
        } else if (cmd.op === 'wake') {
          wakeUp()
        } else if (cmd.op === 'playfile') {
          try {
            const currentSkin = getCurrentSkin()
            const sem = Object.keys(currentSkin.anims || {}).find((k) => {
              const v = currentSkin.anims[k]
              if (v && v.file === cmd.file) return true
              return !!(v && v.seq && v.seq.some((s) => s.file === cmd.file))
            })
            if (sem) maybeBubbleFor(sem, false, true)
          } catch {}
          if (win && !win.isDestroyed()) win.webContents.send('pet:do', cmd)
        } else if (cmd.op === 'say') {
          bubbleCtl.showBubble(String(cmd.text || ''), 4000, false, 2)
        } else if (cmd.op === 'sleep') {
          petPlay('state.sleep', { manual: true, manualBubble: true })
        } else if (win && !win.isDestroyed()) {
          if (cmd.op === 'play' && cmd.semantic) {
            // 统一走 petPlay：这样手动播放也会触发对应气泡台词
            petPlay(String(cmd.semantic), { manualBubble: true })
            const currentSkin = getCurrentSkin()
            if (cmd.semantic === 'state.walk' && currentSkin && currentSkin.renderer === '3d') wander(1)
          } else {
            win.webContents.send('pet:do', cmd)
          }
        }
        log('pet cmd: ' + JSON.stringify(cmd))
      } catch {}
    }, 600)

    win.loadFile(path.join(__dirname, '..', 'index.html'), { query: skinQuery() }).catch((e) => log('loadFile: ' + e))

    win.once('ready-to-show', async () => {
      // 启动时也等"画面真的能看"再显形：视频形象要先裁边、3D 要先加载模型，
      // 否则会看到"先按旧比例出现 → 再缩放"的闪动
      win.setOpacity(0)
      win.show()
      win.setIgnoreMouseEvents(true, { forward: true })
      // 显示后再锁一次，顺序有时会影响结果
      win.setResizable(false)
      updateSizeLimits()
      log(
        'shown, click-through on | resizable=' +
          win.isResizable() +
          ' min=' +
          JSON.stringify(win.getMinimumSize()) +
          ' max=' +
          JSON.stringify(win.getMaximumSize())
      )
      await waitPetReady(3000)
      if (win && !win.isDestroyed()) win.setOpacity(1)
    })

    win.on('close', (e) => {
      if (!isQuitting()) {
        e.preventDefault()
        log('pet close intercepted -> hide (use tray exit to quit)')
        try {
          win.hide()
        } catch {}
        return
      }
      log('pet close allowed (quitting)')
    })

    win.on('closed', () => {
      log('window closed')
      // 气泡窗/控制台是独立窗口，不关掉会挡住 window-all-closed，Alt+F4 后应用退不干净
      try {
        if (bubbleCtl) bubbleCtl.destroyBubbleWindow()
      } catch {}
      try {
        if (consoleCtl) consoleCtl.closeConsole()
      } catch {}
      win = null
      setWin(null)
    })

    // 尺寸被改时记一笔（正常不该出现）
    win.on('resize', () => {
      if (!win || win.isDestroyed()) return
      const b = win.getBounds()
      log(`resize -> ${b.width}x${b.height} @ ${b.x},${b.y}`)
    })

    // 移动时立刻把尺寸拉回；同时把窗口夹回可见区域（不许跑出桌面）
    let fixingSize = false
    win.on('move', () => {
      if (!win || win.isDestroyed() || fixingSize) return
      const { width: WIN_W, height: WIN_H } = getSize()
      const b = win.getBounds()
      const sizeBad = Math.abs(b.width - WIN_W) > 2 || Math.abs(b.height - WIN_H) > 2
      const p = displayCtl.clampPosition(b.x, b.y, b.width, b.height)
      const posBad = p.x !== b.x || p.y !== b.y
      if (!sizeBad && !posBad) return
      fixingSize = true
      if (sizeBad) log(`move fix ${b.width}x${b.height} -> ${WIN_W}x${WIN_H}`)
      if (posBad) log(`clamp (${b.x},${b.y}) -> (${p.x},${p.y})`)
      win.setBounds({ x: p.x, y: p.y, width: WIN_W, height: WIN_H }, false)
      fixingSize = false
    })

    // 拖动/移动后 500ms 落盘位置（相对工作区的锚点，不存绝对坐标）
    let saveTimer = null
    win.on('move', () => {
      // 只保存用户拖拽产生的位置；自主走路/换布局移动窗口不能覆盖用户摆好的位置
      if (!getDragOffset()) return
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = setTimeout(() => {
        saveTimer = null
        displayCtl.savePosition()
      }, 500)
    })
    win.on('closed', () => {
      if (saveTimer) clearTimeout(saveTimer)
    })

    // 兜底：万一还有别的东西改尺寸，每秒钉一次
    const sizeWatch = setInterval(() => {
      if (!win || win.isDestroyed()) return
      const { width: WIN_W, height: WIN_H } = getSize()
      const b = win.getBounds()
      if (Math.abs(b.width - WIN_W) > 2 || Math.abs(b.height - WIN_H) > 2) {
        log(`sizeWatch fix ${b.width}x${b.height} -> ${WIN_W}x${WIN_H}`)
        win.setBounds({ x: b.x, y: b.y, width: WIN_W, height: WIN_H }, false)
      }
    }, 1000)
    win.on('closed', () => clearInterval(sizeWatch))
  }

  return { createWindow, sendSkinAnims }
}
