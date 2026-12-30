import { app, ipcMain, screen } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { webcrypto } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { log } from './core/logger.mjs'
import { beginAppRun, endAppRun, recoverInterruptedTasks } from './core/crash-recovery.mjs'
import { DATA_DIR, DB_PATH, PROFILE_DIR, TMP_DIR, ensureDataDir, ensureProfileDir, openDb, closeDb } from './core/data-store.mjs'
import { configPath, readConfig, writeConfig, writeConfigSoon, flushConfigWrite } from './core/config-store.mjs'
import { applyScheduleConfig, getSchedule } from './stores/schedule.mjs'
import { loadPersona, personaSystemPrompt, activePersonaId } from './stores/persona-store.mjs'
import {
  deleteInteractionMemories,
  resetRunningDaily
} from './stores/memory-store.mjs'
import { mood, initMood, moodTick, saveMoodNow, moodTooltip } from './stores/mood.mjs'
import { ensurePiperLink, stopVoiceEngine } from './features/voice.mjs'
import { initRunsIpc } from './features/runs-ipc.mjs'
import { initTaskIpc } from './features/task-ipc.mjs'
import { initChat } from './features/chat.mjs'
import { initMonologue } from './features/monologue.mjs'
import { initBehavior } from './features/behavior.mjs'
import { initSkins } from './features/skins.mjs'
import { createSkinActionStateStore } from './core/skin-action-state.mjs'
import { initSkinIpc } from './features/skins-ipc.mjs'
import { initConsoleIpc } from './features/console-ipc.mjs'
import { initSettings } from './features/settings.mjs'
import { initConsoleState } from './features/console-state.mjs'
import { initVoiceInput } from './features/voice-input.mjs'
import { initVoiceMessages } from './features/voice-messages.mjs'
import { initInteraction } from './features/interaction.mjs'
import { initPromptIpc } from './features/prompts-ipc.mjs'
import { initRecording } from './features/recording.mjs'
import { initDataTransfer } from './features/data-transfer.mjs'
import { initDiagnostics } from './features/diagnostics.mjs'
import { initKnowledgeIpc } from './features/knowledge-ipc.mjs'
import { createKnowledgeBase } from './features/knowledge-base.mjs'
import { initTray } from './ui/tray.mjs'
import { initConsoleWindow } from './ui/console-window.mjs'
import { initBubble } from './ui/bubble.mjs'
import { initDisplayControl } from './ui/display.mjs'
import { initPetWindow } from './ui/pet-window.mjs'
import { initWindowControls } from './ui/window-controls.mjs'
import { initPetTransform, SCALE_MIN, SCALE_MAX } from './ui/pet-transform.mjs'

if (!globalThis.crypto) globalThis.crypto = webcrypto

const __dirname = path.dirname(fileURLToPath(import.meta.url))

process.on('uncaughtException', (e) => log('uncaught: ' + (e && e.stack ? e.stack : e)))
process.on('unhandledRejection', (e) => log('unhandled: ' + (e && e.stack ? e.stack : e)))

// 启动后首次主动动作卡顿的现场日志：子进程退出/GPU 进程异常
app.on('child-process-gone', (_event, details) => {
  try {
    log('child process gone: ' + JSON.stringify(details))
  } catch {}
})

// 主进程事件循环卡顿（主线程同步阻塞时会晚到）；正常运行时不会产生日志
let __loopTickAt = Date.now()
setInterval(() => {
  const now = Date.now()
  const lag = now - __loopTickAt - 1000
  __loopTickAt = now
  if (lag > 250 && lag < 30000) log(`event loop lag: ${lag}ms`)
}, 1000)

/* ---------- 全局状态 ---------- */
let quitting = false

let win = null
let taskCtl = null
let monologueCtl = null
let voiceCtl = null
let skinCtl = null
let previousRunInfo = { unclean: false, previous: null }
let recoveredTaskIds = []

// 作息要在 initMood 之前就位：启动时的离线结算按用户保存的作息推
try {
  applyScheduleConfig(readConfig())
} catch {}

const windowCtl = initWindowControls({ log, getWin: () => win })

// 这台机器的 %APPDATA% 写不进去（装 Electron 时就撞过 EPERM），
// 默认 userData 路径会让 Electron 在 whenReady 之前就崩。
// 必须在 requestSingleInstanceLock 之前改，单实例锁也建在 userData 下。
try {
  // 打包版由 boot.mjs 在导入 main 前设置数据目录；开发版回落到项目 data/。
  // Profile 放在数据目录下（Local State 丢了会导致已存 API-KEY 解不开）。
  const userDataDir = process.env.WANGJIULING_USERDATA || ensureDataDir()
  fs.mkdirSync(userDataDir, { recursive: true })
  ensureProfileDir()
  app.setPath('userData', PROFILE_DIR)
  app.setPath('sessionData', PROFILE_DIR)
  // 崩溃转储也别落到 C 盘
  app.setPath('crashDumps', path.join(PROFILE_DIR, 'crash'))
} catch (e) {
  // 改不了就照默认走，下面日志里能看出来
}

log('boot v=' + process.versions.electron + ' node=' + process.versions.node)
try {
  openDb()
  resetRunningDaily()
  const removedInteractions = deleteInteractionMemories()
  if (removedInteractions) log(`memory: removed ${removedInteractions} interaction memories`)
  log('memory db ready: ' + DB_PATH)
} catch (e) {
  log('memory db init failed: ' + (e && e.message ? e.message : e))
}
let activePersona = null
try {
  activePersona = loadPersona()
  log(`persona loaded: ${activePersona.id} / ${activePersona.name}`)
} catch (e) {
  log('persona load failed: ' + (e && e.message ? e.message : e))
}
function personaPrompt() {
  try {
    return personaSystemPrompt(activePersona?.id || activePersonaId())
  } catch {
    return ''
  }
}

function selfNames() {
  try {
    const p = activePersona || loadPersona()
    return [p?.name, p?.id]
      .map((value) => String(value || '').trim())
      .filter(Boolean)
  } catch {
    return []
  }
}
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
const consoleCtl = initConsoleWindow({
  log,
  getState: () => consoleStateCtl.getState(),
  readConfig,
  writeConfig,
  getDisplays: () => displayCtl.displays(),
  clampPosition: (x, y, width, height) => displayCtl.clampPosition(x, y, width, height)
})
let behaviorCtl = null

const settingsCtl = initSettings({
  log,
  getWin: () => win,
  consoleCtl,
  writeConfig,
  isVoiceRecording: () => voiceCtl?.isRecording?.() === true,
  onTtsBusyChange: (busy) => {
    try {
      voiceCtl?.broadcastState?.()
    } catch {}
    try {
      if (busy) {
        if (settingsCtl.getTtsTalkAllowed?.()) behaviorCtl?.startSpeaking?.()
        else behaviorCtl?.stopSpeaking?.()
      } else {
        behaviorCtl?.stopSpeaking?.()
      }
    } catch {}
  },
  onActionFrequencyChange: () => {
    try {
      behaviorCtl?.rescheduleNextAction?.()
    } catch {}
  }
})

const recordingCtl = initRecording({
  log,
  consoleCtl,
  writeConfig
})

const skinActionState = createSkinActionStateStore(path.join(DATA_DIR, 'skin-action-state.json'), { log })

behaviorCtl = initBehavior({
  log,
  getWin: () => win,
  trayCtl: {
    scheduleTrayMenu: () => trayCtl.scheduleTrayMenu(),
    buildTrayMenu: () => trayCtl.buildTrayMenu()
  },
  getCurrentSkin: () => skinCtl.getCurrentSkin(),
  maybeBubbleFor: (...args) => monologueCtl.maybeBubbleFor(...args),
  getActionFrequency: () => settingsCtl.getActionFrequency(),
  isUserDragging: () => petTransform.isUserDragging(),
  festivalState: skinActionState,
  onSleepChange: () => {
    try {
      trayCtl.scheduleTrayMenu()
    } catch {}
    try {
      consoleCtl.broadcastConsoleState()
    } catch {}
  }
})

const trayCtl = initTray({
  getWin: () => win,
  showPet: windowCtl.showPet,
  openConsole: consoleCtl.openConsole,
  togglePetSleep: behaviorCtl.togglePetSleep,
  reloadPetPage: () => skinCtl.reloadPetPage(),
  isBehaviorSleeping: behaviorCtl.isBehaviorSleeping,
  getSkins: () => skinCtl.getSkins(),
  getCurrentSkin: () => skinCtl.getCurrentSkin(),
  switchSkin: (id) => skinCtl.switchSkin(id),
  moodTooltip,
  log
})

initMood({
  isSleeping: behaviorCtl.isBehaviorSleeping,
  getSleepKind: behaviorCtl.getSleepKind,
  getSleepLabel: behaviorCtl.getSleepLabel,
  onChange: () => {
    trayCtl.refreshTrayMood()
    consoleCtl.broadcastConsoleState()
  },
  log
})
ipcMain.handle('pet:mood:get', () => ({ ...mood }))

const bubbleCtl = initBubble({
  log,
  getPetWindow: () => win,
  getPetScale: () => {
    try {
      return petTransform.getScale()
    } catch {
      return 0.8
    }
  },
  getTtsEnabled: settingsCtl.getTtsEnabled,
  speakText: settingsCtl.speakText
})

const knowledgeBase = createKnowledgeBase({ log })

const chatCtl = initChat({
  log,
  personaPrompt,
  selfNames,
  bubbleCtl,
  knowledgeBase,
  getStickerModelEnabled: settingsCtl.getStickerModelEnabled,
  getSleepLabel: behaviorCtl.getSleepLabel,
  wakeForSpeech: behaviorCtl.wakeForSpeech,
  notifyConsole: (channel, payload) => {
    try {
      const consoleWin = consoleCtl.getConsoleWin?.()
      if (consoleWin && !consoleWin.isDestroyed()) consoleWin.webContents.send(channel, payload)
    } catch {}
  },
  onUserEngagement: () => {
    try {
      monologueCtl?.noteUserEngagement?.()
    } catch {}
  },
  onModelConfigChange: () => {
    try {
      consoleCtl.broadcastConsoleState()
    } catch {}
    try {
      knowledgeBase.refreshEmbeddingConfig()
    } catch {}
  },
  runTask: (text) =>
    taskCtl ? taskCtl.runTask(text) : Promise.resolve({ ok: false, error: '任务服务未就绪' }),
  answerPendingTask: (text) =>
    taskCtl && typeof taskCtl.answerPendingTask === 'function'
      ? taskCtl.answerPendingTask(text)
      : { handled: false },
  getPendingQuestion: () =>
    taskCtl && typeof taskCtl.getPendingQuestion === 'function'
      ? taskCtl.getPendingQuestion()
      : null,
  hasActiveTask: () =>
    taskCtl && typeof taskCtl.hasActiveTask === 'function'
      ? taskCtl.hasActiveTask()
      : false,
  stopTask: () =>
    taskCtl && typeof taskCtl.stopTask === 'function'
      ? taskCtl.stopTask()
      : { ok: false, error: '任务服务未就绪' }
})

knowledgeBase.bindEmbeddingConfig(() => chatCtl.getEmbeddingRuntimeConfig())

initKnowledgeIpc({
  log,
  chat: chatCtl,
  knowledgeBase,
  getConsoleWin: () => consoleCtl.getConsoleWin?.() || null
})

const consoleIpcCtl = initConsoleIpc({
  chat: chatCtl,
  applyActivePersona: (p) => {
    activePersona = p
    try {
      trayCtl.refreshTrayMood()
    } catch {}
    try {
      consoleCtl.broadcastConsoleState()
    } catch {}
  }
})
voiceCtl = initVoiceInput({
  log,
  getConsoleWin: () => consoleCtl.getConsoleWin?.() || null,
  getPetWin: () => win,
  getTtsBusy: () => settingsCtl.getTtsBusy(),
  stopTts: () => settingsCtl.stopSpeaking()
})
initVoiceMessages({
  log,
  getConsoleWin: () => consoleCtl.getConsoleWin?.() || null
})
initPromptIpc({ log })

monologueCtl = initMonologue({
  log,
  chat: chatCtl,
  bubbleCtl,
  personaPrompt,
  selfNames,
  getSleepLabel: behaviorCtl.getSleepLabel,
  getSleepKind: behaviorCtl.getSleepKind,
  behavior: behaviorCtl.getBehavior(),
  petPlay: behaviorCtl.petPlay,
  hasAnim: behaviorCtl.hasAnim,
  getInteractionModelEnabled: settingsCtl.getInteractionModelEnabled,
  getActionLines: () => skinCtl?.getCurrentSkin?.()?.actionLines || {},
  recordChatEntry: chatCtl.recordChatEntry,
  writeConfig,
  consoleCtl
})

skinCtl = initSkins({
  log,
  getWin: () => win,
  behaviorCtl,
  bubbleCtl,
  windowCtl,
  trayCtl,
  petTransform: {
    setRatio: (r) => petTransform.setRatio(r),
    updateSizeLimits: () => petTransform.updateSizeLimits(),
    applyScale: (...args) => petTransform.applyScale(...args),
    getScale: () => petTransform.getScale(),
    beginAspectTransition: () => petTransform.beginAspectTransition(),
    endAspectTransition: () => petTransform.endAspectTransition()
  }
})

initSkinIpc({
  skinsCtl: skinCtl,
  consoleCtl,
  log,
  generateActionLines: monologueCtl.generateActionLines
})

const interactionCtl = initInteraction({
  behaviorCtl,
  monologueCtl,
  skinCtl,
  bubbleCtl,
  settingsCtl,
  recordChatEntry: chatCtl.recordChatEntry,
  onUserEngagement: () => {
    try {
      monologueCtl?.noteUserEngagement?.()
    } catch {}
  }
})

setInterval(behaviorCtl.behaviorTick, 10000)
// 启动后延迟补日摘要；每天 0 点后检查一次
chatCtl.scheduleDailySummary()
// 开始自主碎碎念循环
monologueCtl.scheduleChatter()

try {
  log('data=' + DATA_DIR + ' profile=' + app.getPath('userData'))
} catch (e) {
  log('userData unknown: ' + e)
}

/* ---------- 显示器（P0.5）：位置不存绝对坐标 ---------- */
const displayCtl = initDisplayControl({
  log,
  readConfig,
  writeConfig,
  configPath,
  getWin: () => win,
  getSize: () => petTransform.getSize(),
  getScale: () => petTransform.getScale(),
  getWindowAnchor: () => petTransform.getWindowAnchor(),
  getIdleFrameSize: () => petTransform.getIdleFrameSize()
})

const petTransform = initPetTransform({
  log,
  getWin: () => win,
  displayCtl,
  readConfig,
  trayCtl,
  consoleCtl,
  getCurrentSkin: () => skinCtl.getCurrentSkin(),
  hasAnim: behaviorCtl.hasAnim,
  petPlay: behaviorCtl.petPlay,
  replyInteraction: interactionCtl.replyInteraction,
  onDragInteract: interactionCtl.handleDragInteract,
  maybeBubbleFor: monologueCtl.maybeBubbleFor,
  getBehavior: behaviorCtl.getBehavior,
  getCurrentSem: behaviorCtl.getCurrentSem,
  getInteractionModelEnabled: settingsCtl.getInteractionModelEnabled,
  onScaleChanged: () => {
    try {
      bubbleCtl.placeBubble()
      bubbleCtl.placeConfirm()
    } catch {}
  }
})

const petWindowCtl = initPetWindow({
  log,
  getSize: petTransform.getSize,
  updateSizeLimits: petTransform.updateSizeLimits,
  displayCtl,
  getBehavior: behaviorCtl.getBehavior,
  setCurrentSem: behaviorCtl.setCurrentSem,
  getCurrentSkin: () => skinCtl.getCurrentSkin(),
  setStartupLayout: petTransform.setStartupLayout,
  setWin: (w) => {
    win = w
  },
  loadPetPage: skinCtl.loadPetPage,
  waitPetReady: windowCtl.waitPetReady,
  isQuitting: () => quitting,
  skinQuery: skinCtl.skinQuery,
  bubbleCtl,
  consoleCtl,
  petPlay: behaviorCtl.petPlay,
  maybeBubbleFor: monologueCtl.maybeBubbleFor,
  wakeUp: behaviorCtl.wakeUp,
  getDragOffset: petTransform.getDragOffset,
  allowsOverflow: petTransform.allowsOverflow
})

const consoleStateCtl = initConsoleState({
  consoleCtl,
  skinCtl,
  petTransform,
  bubbleCtl,
  monologueCtl,
  settingsCtl,
  getPreferCloud: chatCtl.getPreferCloud,
  getModelEnabled: chatCtl.getModelEnabled,
  getRecording: () => recordingCtl.getState(),
  getPersonaName: () => activePersona?.name || '',
  getSleepLabel: behaviorCtl.getSleepLabel,
  isSleeping: behaviorCtl.isBehaviorSleeping,
  writeConfig,
  writeConfigSoon
})

if (!app.requestSingleInstanceLock()) {
  log('another instance, quit')
  app.quit()
} else {
  try {
    previousRunInfo = beginAppRun(DATA_DIR, { appVersion: app.getVersion() })
    if (previousRunInfo.unclean) log('previous run did not exit cleanly')
  } catch (e) {
    log('begin run marker failed: ' + (e && e.message ? e.message : String(e)))
  }
  try {
    recoveredTaskIds = recoverInterruptedTasks(path.join(DATA_DIR, 'runs'))
    if (recoveredTaskIds.length) {
      log('recovered interrupted tasks: ' + recoveredTaskIds.join(','))
    }
  } catch (e) {
    log('recover interrupted tasks failed: ' + (e && e.message ? e.message : String(e)))
  }
  app.whenReady().then(async () => {
    log('app ready')
    try {
      log('gpu features: ' + JSON.stringify(app.getGPUFeatureStatus()))
    } catch {}
    // 密钥解密依赖 Electron safeStorage；必须等 app ready 后再读嵌入配置，否则会误报“密钥不可读、嵌入失败”
    try {
      knowledgeBase.refreshEmbeddingConfig()
    } catch (e) {
      log('embedding config refresh failed: ' + (e && e.message ? e.message : String(e)))
    }
    ensurePiperLink()
    try {
      skinCtl.loadSkins()
      skinCtl.rememberCurrentMediaMtimes()
      skinCtl.watchSkins()
      // 朗读走本地 Huayan / edge-tts
      // 上次退出时没消费的调试命令别在下次启动时补跑
      try {
        fs.rmSync(path.join(TMP_DIR, 'pet-cmd.json'), { force: true })
      } catch {}
      {
        const c0 = readConfig() || {}
        if (typeof c0.bubbleOpacity === 'number') bubbleCtl.setOpacity(c0.bubbleOpacity)
        settingsCtl.applyConfig(c0)
        recordingCtl.applyConfig(c0)
        monologueCtl.applyConfig(c0)
        applyScheduleConfig(c0)
        if (c0.bubbleOffset) bubbleCtl.setOffset(c0.bubbleOffset)
        if (typeof c0.bubbleSizeMode === 'string') bubbleCtl.setSizeMode(c0.bubbleSizeMode)
        if (typeof c0.bubbleSize === 'number') bubbleCtl.setSizePercent(c0.bubbleSize)
      }
      const sched = getSchedule()
      log(`schedule loaded: night ${sched.nightSleepStart}-${sched.nightSleepEnd} nap ${sched.napStart}-${sched.napEnd}`)
      // 配置加载后按最新的主动说话模式重排；主动说话现在跟随清醒状态
      monologueCtl.scheduleChatter()
      // 上次记住的缩放与窗口尺寸
      const savedCfg = readConfig()
      log(
        `boot cfg path=${configPath()} scale=${savedCfg?.scale} window=${JSON.stringify(savedCfg?.window || null)}`
      )
      if (
        typeof savedCfg?.scale === 'number' &&
        savedCfg.scale >= SCALE_MIN - 0.01 &&
        savedCfg.scale <= SCALE_MAX + 0.01
      ) {
        petTransform.setScale(savedCfg.scale)
      }
      const savedW = savedCfg?.window?.width
      const savedH = savedCfg?.window?.height
      petTransform.setSize(
        Number.isFinite(savedW) && savedW >= 90 && savedW <= 1200 ? Math.round(savedW) : null,
        Number.isFinite(savedH) && savedH >= 100 && savedH <= 900 ? Math.round(savedH) : null
      )
      petWindowCtl.createWindow()
      bubbleCtl.createBubbleWindow()
      trayCtl.createTray()
      setInterval(windowCtl.ensurePetOnTop, 3000)

      // P0.5：显示器热插拔 / 分辨率或缩放变化
      screen.on('display-added', (_e, d) => {
        log(`display added: ${d.id} scale=${d.scaleFactor}`)
        displayCtl.scheduleDisplayFix('added')
      })
      screen.on('display-removed', (_e, d) => {
        log(`display removed: ${d.id}`)
        displayCtl.scheduleDisplayFix('removed')
      })
      screen.on('display-metrics-changed', (_e, d, changed) => {
        log(`display metrics: ${d.id} ${JSON.stringify(changed)} scale=${d.scaleFactor}`)
        displayCtl.scheduleDisplayFix('metrics')
      })
    } catch (e) {
      log('create failed: ' + (e && e.stack ? e.stack : e))
    }
  }).catch((e) => log('whenReady failed: ' + (e && e.stack ? e.stack : e)))

  app.on('second-instance', () => {
    if (win) {
      windowCtl.showPet()
      win.focus()
    }
  })

  app.on('window-all-closed', () => {
    log('window-all-closed -> quit')
    app.quit()
  })

  // 退出前再落一次盘，防止最后一次缩放没记住
  app.on('before-quit', () => {
    log('before-quit')
    quitting = true
  try {
    endAppRun(DATA_DIR)
  } catch {}
  try {
    closeDb()
  } catch {}
  try {
    knowledgeBase.close()
  } catch {}
    try {
      void recordingCtl.shutdown()
    } catch {}
    try {
      voiceCtl?.shutdown?.()
    } catch {}
    try {
      stopVoiceEngine()
    } catch {}
    try {
      consoleCtl.savePosition()
      flushConfigWrite()
      saveMoodNow()
    } catch {}
    try {
      displayCtl.cancelPendingPersist()
      // 不在这里保存：可能正好在自主走路/换布局，会把用户摆好的位置覆盖
      log(`quit scale=${Math.round(petTransform.getScale() * 100)}%`)
    } catch (e) {
      log('quit save failed: ' + e)
    }
  })
}

initRunsIpc()

taskCtl = initTaskIpc({
  log,
  chat: chatCtl,
  knowledgeBase,
  personaPrompt,
  speakText: settingsCtl.speakText,
  addTaskMessage: (content, meta) =>
    chatCtl && typeof chatCtl.addTaskMessage === 'function'
      ? chatCtl.addTaskMessage(content, meta)
      : { ok: false, error: 'chat service unavailable' },
  bubbleCtl,
  consoleCtl,
  stopSpeaking: settingsCtl.stopSpeaking,
  recordingCtl
})

initDataTransfer({
  log,
  dataDir: DATA_DIR,
  tmpDir: TMP_DIR,
  appVersion: app.getVersion(),
  getConsoleWin: () => consoleCtl.getConsoleWin?.(),
  isBusy: () => {
    if (!taskCtl) return false
    const queue = taskCtl.getTaskQueue?.() || {}
    return !!(
      taskCtl.hasActiveTask?.() ||
      (Array.isArray(queue.queued) && queue.queued.length) ||
      queue.pendingQuestion
    )
  },
  beforeExport: () => {
    try {
      flushConfigWrite()
      saveMoodNow()
    } catch {}
  }
})

initDiagnostics({
  log,
  dataDir: DATA_DIR,
  appRoot: app.getAppPath(),
  appVersion: app.getVersion(),
  getConsoleWin: () => consoleCtl.getConsoleWin?.(),
  previousRun: previousRunInfo,
  recoveredTasks: recoveredTaskIds
})
