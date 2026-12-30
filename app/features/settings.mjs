import { ipcMain } from 'electron'
import { initVoice, piperSynth, edgeSpeak, stopVoiceEngine, sanitizeSpeechText } from './voice.mjs'
import { validateSchedule } from '../core/schedule.mjs'
import { applyScheduleConfig, getSchedule } from '../stores/schedule.mjs'
import {
  DEFAULT_ACTION_FREQUENCY,
  actionFrequencyForIntervalScale,
  snapActionFrequency
} from '../core/action-frequency.mjs'

export function initSettings(hooks = {}) {
  const {
    log = () => {},
    getWin = () => null,
    consoleCtl,
    writeConfig = () => {},
    onActionFrequencyChange = () => {},
    isVoiceRecording = () => false,
    onTtsBusyChange = () => {}
  } = hooks

  let actionFrequency = DEFAULT_ACTION_FREQUENCY
  let ttsEnabled = false
  let ttsMuted = false
  let ttsRate = 1
  let ttsVolume = 50
  let ttsVoice = 'zh-CN-XiaoxiaoNeural'
  let chatSpeakReply = false
  let interactionModelEnabled = true
  let stickerModelEnabled = true
  let speechUntil = 0
  let speechPriority = 0
  let ttsBusy = false
  let ttsBusyTimer = null
  let ttsTalkAllowed = false

  initVoice({
    getWin,
    getConfig: () => ({ rate: ttsRate, volume: ttsVolume, voice: ttsVoice }),
    log,
    onTtsUnavailable: () => {
      speechUntil = 0
      speechPriority = 0
      setTtsBusy(false)
    }
  })

  function clearTtsBusyTimer() {
    if (ttsBusyTimer) {
      clearTimeout(ttsBusyTimer)
      ttsBusyTimer = null
    }
  }

  function setTtsBusy(next) {
    if (ttsBusy === next) return
    ttsBusy = next
    if (!next) clearTtsBusyTimer()
    try {
      onTtsBusyChange(next)
    } catch {}
  }

  // TTS 是异步合成 + 渲染层播放；结束时由 pet 的 tts:ended 通知。
  // 这里留一个兜底计时，避免合成失败或窗口异常时麦克风按钮一直禁用。
  function markTtsStarted(text, talkAnimation = false) {
    const wasBusy = ttsBusy
    ttsTalkAllowed = !!talkAnimation
    setTtsBusy(true)
    if (wasBusy) {
      try {
        onTtsBusyChange(true)
      } catch {}
    }
    clearTtsBusyTimer()
    // 至少覆盖两轮在线合成超时（15s×2）和播放，避免合成还没回来就放开麦克风。
    const ms = Math.min(120000, Math.max(45000, 2000 + String(text || '').length * 260 + 35000))
    ttsBusyTimer = setTimeout(() => {
      ttsBusyTimer = null
      if (!ttsBusy) return
      speechUntil = 0
      speechPriority = 0
      setTtsBusy(false)
    }, ms)
    ttsBusyTimer.unref?.()
  }

  // 在线 edge-tts；渲染层负责播放和音量
  function speakText(text, force = false, priority = 1, talkAnimation = false) {
    if (!force && !ttsEnabled) return
    const t = sanitizeSpeechText(text)
    const win = getWin()
    if (!t || !win || win.isDestroyed()) return
    if (ttsMuted) return
    if (isVoiceRecording()) {
      log('tts skip (voice recording)')
      return
    }
    const now = Date.now()
    // 低优先级（动作气泡）不打断正在播的独白/聊天；聊天最高
    if (!force && now < speechUntil && priority <= speechPriority) {
      log('tts skip (lower priority)')
      return
    }
    if (force || priority >= speechPriority || now >= speechUntil) {
      speechPriority = priority
      speechUntil = now + Math.min(60000, Math.max(2500, 1000 + t.length * 220))
    }
    if (force) log('tts test send: ' + t.slice(0, 40))
    if (ttsVoice === 'offline') {
      if (piperSynth(t)) {
        markTtsStarted(t, talkAnimation)
        if (force) log('tts piper: ' + t.slice(0, 40))
        return
      }
      markTtsStarted(t, talkAnimation)
      void edgeSpeak(t)
      return
    }
    if (force) log('tts edge voice: ' + ttsVoice)
    markTtsStarted(t, talkAnimation)
    void edgeSpeak(t)
  }

  function stopSpeaking() {
    speechUntil = 0
    speechPriority = 0
    setTtsBusy(false)
    stopVoiceEngine()
    try {
      const win = getWin()
      if (win && !win.isDestroyed()) win.webContents.send('pet:do', { op: 'speakStop' })
    } catch {}
  }

  function applyConfig(c0 = {}) {
    if (typeof c0.ttsEnabled === 'boolean') ttsEnabled = c0.ttsEnabled
    if (typeof c0.ttsMuted === 'boolean') ttsMuted = c0.ttsMuted
    if (Number.isFinite(Number(c0.ttsRate))) ttsRate = Math.max(0.5, Math.min(2, Number(c0.ttsRate)))
    if (Number.isFinite(Number(c0.ttsVolume))) ttsVolume = Math.max(0, Math.min(100, Number(c0.ttsVolume)))
    if (typeof c0.chatSpeakReply === 'boolean') chatSpeakReply = c0.chatSpeakReply
    if (typeof c0.interactionModelEnabled === 'boolean') interactionModelEnabled = c0.interactionModelEnabled
    if (typeof c0.stickerModelEnabled === 'boolean') stickerModelEnabled = c0.stickerModelEnabled
    if (typeof c0.ttsVoice === 'string') ttsVoice = c0.ttsVoice
    if (ttsVoice !== 'offline' && !/^zh-CN-[A-Za-z]+Neural$/.test(ttsVoice)) {
      // 旧配置（空 / 已删除的本地音色）默认改成在线晓晓
      ttsVoice = 'zh-CN-XiaoxiaoNeural'
    }
    if (Number.isFinite(Number(c0.actionFrequency))) {
      actionFrequency = snapActionFrequency(Number(c0.actionFrequency))
    } else if (Number.isFinite(Number(c0.actionIntervalScale))) {
      // 旧配置只做一次语义转换：旧 1× 间隔 = 新 1× 频率。
      actionFrequency = actionFrequencyForIntervalScale(Number(c0.actionIntervalScale))
    }
  }

  ipcMain.on('action:frequency', (_e, v) => {
    const n = Number(v)
    if (!Number.isFinite(n)) return
    const next = snapActionFrequency(n)
    const changed = next !== actionFrequency
    actionFrequency = next
    writeConfig({ actionFrequency })
    if (changed) {
      try {
        onActionFrequencyChange(actionFrequency)
      } catch {}
    }
    consoleCtl.broadcastConsoleState()
  })

  ipcMain.on('console:speak', (_e, text) => speakText(String(text || ''), true, 3, true))
  ipcMain.on('console:speak-stop', () => stopSpeaking())
  ipcMain.on('tts:ended', () => {
    speechUntil = 0
    speechPriority = 0
    setTtsBusy(false)
  })
  ipcMain.on('console:tts:set', (_e, v) => {
    if (!v || typeof v !== 'object') return
    if (typeof v.enabled === 'boolean') ttsEnabled = v.enabled
    if (typeof v.muted === 'boolean') {
      ttsMuted = v.muted
      if (ttsMuted) stopSpeaking()
    }
    if (Number.isFinite(Number(v.rate))) ttsRate = Math.max(0.5, Math.min(2, Number(v.rate)))
    if (Number.isFinite(Number(v.volume))) ttsVolume = Math.max(0, Math.min(100, Number(v.volume)))
    if (typeof v.voice === 'string') ttsVoice = v.voice
    writeConfig({ ttsEnabled, ttsMuted, ttsRate, ttsVolume, ttsVoice })
    consoleCtl.broadcastConsoleState()
  })

  ipcMain.on('console:chat:speak:set', (_e, v) => {
    chatSpeakReply = !!v
    writeConfig({ chatSpeakReply })
    consoleCtl.broadcastConsoleState()
  })

  ipcMain.on('console:interaction-model:set', (_e, v) => {
    interactionModelEnabled = !!v
    writeConfig({ interactionModelEnabled })
    consoleCtl.broadcastConsoleState()
  })

  ipcMain.on('console:sticker-model:set', (_e, v) => {
    stickerModelEnabled = !!v
    writeConfig({ stickerModelEnabled })
    consoleCtl.broadcastConsoleState()
  })

  ipcMain.handle('console:schedule:set', (_e, patch) => {
    try {
      const cur = getSchedule()
      const merged = { ...cur, ...(patch && typeof patch === 'object' ? patch : {}) }
      const checked = validateSchedule({
        nightSleepStart: merged.nightSleepStart,
        nightSleepEnd: merged.nightSleepEnd,
        napStart: merged.napStart,
        napEnd: merged.napEnd,
        nightSleepEnabled: merged.nightSleepEnabled,
        napEnabled: merged.napEnabled
      })
      if (!checked.ok) return { ok: false, error: checked.error }
      applyScheduleConfig(checked.schedule)
      writeConfig({ ...checked.schedule })
      consoleCtl.broadcastConsoleState()
      return { ok: true, schedule: getSchedule() }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  })

  return {
    speakText,
    stopSpeaking,
    applyConfig,
    getTtsEnabled: () => ttsEnabled,
    getTtsMuted: () => ttsMuted,
    getTtsBusy: () => ttsBusy,
    getTtsTalkAllowed: () => ttsTalkAllowed,
    getInteractionModelEnabled: () => interactionModelEnabled,
    getStickerModelEnabled: () => stickerModelEnabled,
    getActionFrequency: () => actionFrequency,
    getState: () => ({
      actionFrequency,
      ttsEnabled,
      ttsMuted,
      ttsBusy,
      ttsRate,
      ttsVolume,
      ttsVoice,
      chatSpeakReply,
      interactionModelEnabled,
      stickerModelEnabled
    })
  }
}
