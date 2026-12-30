import { app, ipcMain } from 'electron'
import { DATA_DIR } from '../core/data-store.mjs'
import { mood } from '../stores/mood.mjs'
import { bondLevelName } from '../core/mood-core.mjs'
import { getSchedule, nextScheduleChangeAt } from '../stores/schedule.mjs'
import {
  getPermissionState,
  setMasterEnabled,
  setAllowAllYellow,
  addPermissionListener
} from '../stores/permission.mjs'

export function initConsoleState(hooks = {}) {
  const {
    consoleCtl,
    skinCtl,
    petTransform,
    bubbleCtl,
    monologueCtl,
    settingsCtl,
    getPreferCloud = () => false,
    getModelEnabled = () => false,
    getRecording = () => null,
    getPersonaName = () => '',
    getSleepLabel = () => '清醒',
    isSleeping = () => false,
    writeConfig = () => {},
    writeConfigSoon = () => {}
  } = hooks

  addPermissionListener(() => {
    try {
      consoleCtl.broadcastConsoleState()
    } catch {}
  })

  function hhmm(ms) {
    const d = new Date(ms)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }

  function consoleState() {
    const schedule = getSchedule()
    const next = nextScheduleChangeAt(new Date())
    const skins = skinCtl.getSkins()
    const packaged = process.env.WANGJIULING_PACKAGED === '1'
    return {
      energy: mood.energy,
      mood: mood.mood,
      bond: mood.bond,
      bondLevel: bondLevelName(mood.bond),
      sleeping: isSleeping(),
      sleepLabel: getSleepLabel(),
      nextScheduleAt: next ? hhmm(next.at) : '',
      nextSchedulePhase: next ? next.phase : '',
      schedule,
      scale: Math.round(petTransform.getScale() * 100),
      skin: skinCtl.getCurrentSkin() ? skinCtl.getCurrentSkin().id : '',
      skins: skins.map((s) => ({
        id: s.id,
        name: s.name,
        isBuiltin: !!s.isBuiltin,
        canEdit: !s.isBuiltin || !packaged,
        canDelete: !s.isBuiltin && skins.length > 1,
        canRename: !s.isBuiltin
      })),
      bubbleOpacity: bubbleCtl.getOpacity(),
      bubbleOffset: bubbleCtl.getOffset(),
      bubbleSizeMode: bubbleCtl.getSizeMode(),
      bubbleSize: bubbleCtl.getSizePercent(),
      innerMonologueMode: monologueCtl.getMode(),
      ...settingsCtl.getState(),
      preferCloud: getPreferCloud(),
      modelEnabled: getModelEnabled(),
      recording: getRecording(),
      permission: getPermissionState(),
      version: app.getVersion(),
      dataDir: DATA_DIR,
      personaName: getPersonaName()
    }
  }

  ipcMain.handle('console:state', () => consoleState())

  ipcMain.on('console:close', () => {
    consoleCtl.closeConsole()
  })

  ipcMain.on('console:minimize', () => {
    consoleCtl.minimizeConsole()
  })

  ipcMain.on('skin:set', (_e, id) => {
    skinCtl.switchSkin(String(id))
  })

  ipcMain.on('bubble:set', (_e, v) => {
    const n = Number(v)
    if (!Number.isFinite(n)) return
    bubbleCtl.setOpacity(n)
    writeConfigSoon({ bubbleOpacity: bubbleCtl.getOpacity() })
    consoleCtl.broadcastConsoleState()
  })

  ipcMain.on('bubble:offset', (_e, v) => {
    if (!v) return
    const ox = Number(v.x)
    const oy = Number(v.y)
    bubbleCtl.setOffset({ x: ox, y: oy })
    writeConfigSoon({ bubbleOffset: bubbleCtl.getOffset() })
    consoleCtl.broadcastConsoleState()
  })

  ipcMain.on('bubble:size-mode', (_e, mode) => {
    bubbleCtl.setSizeMode(String(mode || 'follow'))
    writeConfigSoon({ bubbleSizeMode: bubbleCtl.getSizeMode() })
    bubbleCtl.placeBubble()
    bubbleCtl.placeConfirm()
    consoleCtl.broadcastConsoleState()
  })

  ipcMain.on('bubble:size', (_e, v) => {
    const n = Number(v)
    if (!Number.isFinite(n)) return
    bubbleCtl.setSizePercent(n)
    writeConfigSoon({ bubbleSize: bubbleCtl.getSizePercent() })
    bubbleCtl.placeBubble()
    bubbleCtl.placeConfirm()
    consoleCtl.broadcastConsoleState()
  })

  ipcMain.on('bubble:reset', () => {
    bubbleCtl.setOpacity(0.3)
    bubbleCtl.setOffset({ x: 0, y: 0 })
    bubbleCtl.setSizeMode('follow')
    bubbleCtl.setSizePercent(100)
    writeConfig({
      bubbleOpacity: bubbleCtl.getOpacity(),
      bubbleOffset: bubbleCtl.getOffset(),
      bubbleSizeMode: bubbleCtl.getSizeMode(),
      bubbleSize: bubbleCtl.getSizePercent()
    })
    bubbleCtl.placeBubble()
    bubbleCtl.placeConfirm()
    consoleCtl.broadcastConsoleState()
  })

  ipcMain.handle('console:permission:set', (_e, patch) => {
    if (!patch || typeof patch !== 'object') return { ok: false, error: '参数无效' }
    if (typeof patch.masterEnabled === 'boolean') {
      setMasterEnabled(patch.masterEnabled)
    }
    if (typeof patch.allowAllYellow === 'boolean') {
      try {
        setAllowAllYellow(patch.allowAllYellow)
      } catch (e) {
        return { ok: false, error: e && e.message ? e.message : String(e) }
      }
    }
    consoleCtl.broadcastConsoleState()
    return { ok: true, permission: getPermissionState() }
  })

  return { getState: consoleState }
}
