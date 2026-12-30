import { app, Menu, Tray, nativeImage } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MAX_SKIN_MENU_CHARS = 14

export function skinMenuLabel(name) {
  const chars = Array.from(String(name || '').trim().replace(/\s+/g, ' '))
  if (chars.length <= MAX_SKIN_MENU_CHARS) return chars.join('')
  return chars.slice(0, MAX_SKIN_MENU_CHARS).join('') + '…'
}

export function initTray(hooks = {}) {
  const {
    getWin = () => null,
    showPet = () => {},
    openConsole = () => {},
    togglePetSleep = () => {},
    reloadPetPage = () => {},
    isBehaviorSleeping = () => false,
    getSkins = () => [],
    getCurrentSkin = () => null,
    switchSkin = () => {},
    moodTooltip = () => '',
    log = () => {}
  } = hooks

  let tray = null
  let trayMoodTimer = null
  let trayTimer = null

  function refreshTrayMood() {
    if (trayMoodTimer || !tray) return
    trayMoodTimer = setTimeout(() => {
      trayMoodTimer = null
      try {
        if (tray) tray.setToolTip(moodTooltip())
      } catch {}
    }, 1000)
  }

  function buildTrayMenu() {
    if (!tray) return
    try {
      tray.setToolTip(moodTooltip())
    } catch {}
    const win = getWin()
    const skins = getSkins()
    const currentSkin = getCurrentSkin()
    const skinItems = skins.length
      ? skins.map((s) => ({
          label: skinMenuLabel(s.name || s.id),
          type: 'radio',
          checked: !!currentSkin && s.id === currentSkin.id,
          click: () => {
            if (currentSkin && s.id === currentSkin.id) return
            switchSkin(s.id)
          }
        }))
      : [{ label: '（没有形象包）', enabled: false }]

    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '显示 / 隐藏', click: () => (win && win.isVisible() ? win.hide() : showPet()) },
        { label: '控制台', click: () => openConsole('home') },
        { label: '设置', click: () => openConsole('settings') },
        { label: isBehaviorSleeping() ? '叫醒' : '睡觉', click: () => togglePetSleep() },
        { label: '重新加载', click: () => reloadPetPage() },
        { type: 'separator' },
        { label: '形象', submenu: skinItems },
        { type: 'separator' },
        { label: '退出', click: () => { log('tray exit clicked'); app.quit() } }
      ])
    )
  }

  function scheduleTrayMenu() {
    if (trayTimer) return
    trayTimer = setTimeout(() => {
      trayTimer = null
      buildTrayMenu()
    }, 400)
  }

  function createTray() {
    const iconPath = path.join(__dirname, '..', '..', 'assets', 'wangjiuling.ico')
    let image = nativeImage.createFromPath(iconPath)
    if (image.isEmpty()) log('tray icon empty: ' + iconPath)
    tray = new Tray(image)
    tray.setToolTip(moodTooltip())
    buildTrayMenu()
    tray.on('click', () => {
      const win = getWin()
      if (!win) return
      if (win.isVisible()) win.hide()
      else showPet()
    })
    log('tray ready')
  }

  return { createTray, buildTrayMenu, scheduleTrayMenu, refreshTrayMood }
}
