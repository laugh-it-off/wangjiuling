import { mood } from '../stores/mood.mjs'
import { currentPhase } from '../stores/schedule.mjs'
import { actionBaseDelayBounds, clampActionDelay } from '../core/action-frequency.mjs'
import {
  getActiveFestivals as defaultGetActiveFestivals,
  localDateKey as defaultLocalDateKey
} from '../core/festival-calendar.mjs'

export function initBehavior(hooks = {}) {
  const {
    log = () => {},
    getWin = () => null,
    trayCtl,
    getCurrentSkin = () => null,
    maybeBubbleFor = () => {},
    getActionFrequency = () => 1,
    isUserDragging = () => false,
    onSleepChange = () => {},
    festivalState = null,
    getActiveFestivals = defaultGetActiveFestivals,
    localDateKey = defaultLocalDateKey
  } = hooks

  let behaviorSleeping = false // 供 moodTick 用
  let speaking = false
  let speakingSem = ''
  let sleepStartedAt = 0
  let sleepKind = null // night | nap，决定回精力速度和自然醒时间
  let sleepReason = null // schedule-night | schedule-nap | manual | low
  let waking = false // 起床动作还没播完：用户消息先等它演完再回复
  let wakeSawBusy = false
  let wakeTimer = null
  const wakeWaiters = []

/* ---------- 行为调度器（P1.6-3）：idle 时自己找事做 ---------- */
const ACTION_COOLDOWN = 5 * 60 * 1000
// 当前起床片段约 10 秒，播到八成左右就可以接回复；若片段提前结束则提前开口
const WAKE_SPEECH_AT_MS = 8000
const behavior = {
  sleeping: false,
  busy: false,
  animBusy: false,
  nextAt: Date.now() + 15000,
  cooldown: new Map(),
  sleepStart: 0,
  sleepBlockedUntil: 0 // 刚被点醒后 5 分钟内不再自动睡，避免"醒了又倒"
}

function hasAnim(sem) {
  return !!(getCurrentSkin() && getCurrentSkin().anims && getCurrentSkin().anims[sem])
}

let currentSem = 'state.idle'

function petPlay(sem, opts = {}) {
  const win = getWin()
  currentSem = sem
  // 任何新的手动/状态播放都要让上一条自主动作的兜底回 idle 定时器失效。
  // 否则动作结束后再被拖起来，旧定时器会在拖拽中途把“被拖起”动画顶回 idle。
  behavior.actionToken = (behavior.actionToken || 0) + 1
  const wasSleeping = behaviorSleeping
  // 睡着时也要告诉调度器"在睡"，否则自主动作会把它顶掉。
  if (sem === 'state.sleep' || sem === 'state.sleep.start') {
    const phase = currentPhase(new Date())
    sleepKind = opts.kind || (phase === 'night' ? 'night' : 'nap')
    sleepReason =
      opts.reason ||
      (opts.manual === false
        ? sleepKind === 'night'
          ? 'schedule-night'
          : 'schedule-nap'
        : 'manual')
    behaviorSleeping = true
    if (typeof behavior !== 'undefined') {
      behavior.sleeping = true
      sleepStartedAt = Date.now()
    }
  } else if (sem === 'state.idle') {
    behaviorSleeping = false
    sleepKind = null
    sleepReason = null
    if (typeof behavior !== 'undefined') behavior.sleeping = false
  } else if (behaviorSleeping) {
    // 播别的动作 = 睡眠被打断，别再按"睡着"回精力；5 分钟内不自动倒回去
    behaviorSleeping = false
    sleepKind = null
    sleepReason = null
    if (typeof behavior !== 'undefined') {
      behavior.sleeping = false
      behavior.sleepBlockedUntil = Date.now() + 5 * 60 * 1000
      behavior.nextAt = Date.now() + 15000 // 先把手动这一下播完
    }
  }
  // 睡眠被别的动作打断（拖拽、点击等）时，托盘菜单也得从“叫醒”切回“睡觉”
  if (wasSleeping !== behaviorSleeping) {
    trayCtl.scheduleTrayMenu()
    try {
      onSleepChange(behaviorSleeping)
    } catch {}
  }
  if (win && !win.isDestroyed()) {
    win.webContents.send('pet:do', {
      op: 'play',
      semantic: sem,
      loop: !!opts.loop,
      hold: !!opts.hold,
      fall: !!opts.fall
    })
  }
  if (!opts.silentBubble) maybeBubbleFor(sem, !!opts.forceBubble, !!opts.manualBubble)
}
function pickAction() {
  const now = Date.now()
  const cands = customAutoCandidates().filter(
    (a) => hasAnim(a.sem) && mood.energy >= a.minEnergy && now - (behavior.cooldown.get(a.sem) || 0) > ACTION_COOLDOWN
  )
  if (!cands.length) return null
  // 心情是"每个动作自己的偏置"，不再用全局乘数（全局乘数在加权随机里会约掉）
  const moodNorm = (mood.mood - 50) / 50 // -1 ~ +1
  const bondMul = 0.7 + (mood.bond / 100) * 0.6 // 0.7 ~ 1.3，只给社交动作
  const items = cands.map((a) => {
    const moodMul = 1 + (a.moodBias || 0) * moodNorm
    const w = Math.max(0.05, a.weight * moodMul * (a.social ? bondMul : 1))
    return { a, w }
  })
  const total = items.reduce((s, it) => s + it.w, 0)
  let r = Math.random() * total
  for (const it of items) {
    r -= it.w
    if (r <= 0) return it.a
  }
  return items[items.length - 1].a
}

function startSpeaking() {
  if (speaking || behaviorSleeping || isUserDragging()) return
  if (behavior.animBusy && currentSem !== 'emote.mutter') return
  if (!hasAnim('emote.mutter')) return
  speaking = true
  speakingSem = 'emote.mutter'
  petPlay('emote.mutter', { loop: true, hold: true, silentBubble: true })
}

function stopSpeaking() {
  if (!speaking) return
  speaking = false
  const sem = speakingSem
  speakingSem = ''
  if (sem && currentSem === sem) {
    petPlay('state.idle', { silentBubble: true })
    behavior.nextAt = Date.now() + 15000
  }
}

function setAnimBusy(value) {
  behavior.animBusy = !!value
  if (!waking) return
  if (value) wakeSawBusy = true
  else if (wakeSawBusy) finishWaking()
}

function customAutoCandidates() {
  const skin = getCurrentSkin()
  const list = skin && skin.actions && Array.isArray(skin.actions.customActions) ? skin.actions.customActions : []
  const out = []
  for (const action of list) {
    if (!action || action.enabled === false) continue
    for (const trigger of action.autoTriggers || []) {
      out.push({
        sem: action.semantic,
        weight: trigger.weight,
        minEnergy: trigger.minEnergy,
        moodBias: trigger.moodBias,
        social: trigger.social === true
      })
    }
  }
  return out
}

function pickFestivalAction(now) {
  if (!festivalState || typeof festivalState.hasFired !== 'function') return null
  const skin = getCurrentSkin()
  const list = skin && skin.actions && Array.isArray(skin.actions.customActions) ? skin.actions.customActions : []
  if (!list.length) return null
  const active = new Map(getActiveFestivals(new Date(now)).map((festival) => [festival.id, festival]))
  if (!active.size) return null
  const dateKey = localDateKey(new Date(now))
  for (const action of list) {
    if (!action || action.enabled === false || !hasAnim(action.semantic)) continue
    for (const trigger of action.festivalTriggers || []) {
      if (!active.has(trigger.holiday)) continue
      const key = `${skin.id || ''}:${action.semantic}:${trigger.holiday}:${dateKey}`
      if (festivalState.hasFired(key)) continue
      return { sem: action.semantic, name: action.name || action.semantic, key }
    }
  }
  return null
}

// 下一段自主动作的间隔：精力越低越慢；心情好略快，亲密高略黏人
function nextActionDelay() {
  const e = mood.energy
  const { lo, hi } = actionBaseDelayBounds(e)
  const moodMul = 1.15 - (mood.mood / 100) * 0.3 // 0.85 ~ 1.15
  const bondMul = 1.1 - (mood.bond / 100) * 0.2 // 0.9 ~ 1.1
  const actionFrequency = Math.max(0.0001, Number(getActionFrequency()) || 1)
  const ms = ((lo + Math.random() * (hi - lo)) * moodMul * bondMul) / actionFrequency
  return clampActionDelay(ms, actionFrequency)
}

function rescheduleNextAction() {
  if (behaviorSleeping) return
  const delay = nextActionDelay()
  behavior.nextAt = Date.now() + delay
  log(`behavior: frequency changed, next action in ${Math.round(delay / 1000)}s`)
}

function togglePetSleep() {
  if (behavior.sleeping || behaviorSleeping || currentSem === 'state.sleep' || currentSem === 'state.sleep.start') {
    wakeUp()
    return
  }
  const kind = currentPhase(new Date()) === 'night' ? 'night' : 'nap'
  petPlay('state.sleep', { manual: true, kind, reason: 'manual', manualBubble: true })
  log(`behavior: 手动去睡（${kind === 'night' ? '夜眠，到点自动醒' : '小睡，精力 90 或 60 分钟后自动醒'}）`)
  trayCtl.buildTrayMenu()
}

function beginWaking() {
  waking = true
  wakeSawBusy = !!behavior.animBusy
  if (wakeTimer) clearTimeout(wakeTimer)
  wakeTimer = setTimeout(finishWaking, WAKE_SPEECH_AT_MS)
}

function finishWaking() {
  if (!waking) return
  waking = false
  wakeSawBusy = false
  if (wakeTimer) {
    clearTimeout(wakeTimer)
    wakeTimer = null
  }
  const waiters = wakeWaiters.splice(0)
  for (const resolve of waiters) {
    try {
      resolve()
    } catch {}
  }
}

function wakeForSpeech() {
  const sleepingNow =
    behaviorSleeping || currentSem === 'state.sleep' || currentSem === 'state.sleep.start'
  if (sleepingNow) wakeUp({ silentBubble: true })
  if (!waking) return Promise.resolve()
  return new Promise((resolve) => wakeWaiters.push(resolve))
}

function wakeUp(opts = {}) {
  // 没在睡就什么都不做——否则每次点击都会发 idle，把点击的回应动作打断
  const sleepingNow = behaviorSleeping || currentSem === 'state.sleep' || currentSem === 'state.sleep.start'
  if (!sleepingNow) return
  behavior.sleeping = false
  behaviorSleeping = false
  sleepKind = null
  sleepReason = null
  const wakeSem = hasAnim('state.sleep.end') ? 'state.sleep.end' : 'state.idle'
  const win = getWin()
  if (wakeSem === 'state.sleep.end' && win && !win.isDestroyed()) beginWaking()
  petPlay(wakeSem, opts.silentBubble ? { silentBubble: true } : {})
  behavior.nextAt = Date.now() + 15000 // 醒来段播完前不插别的动作
  behavior.sleepBlockedUntil = Date.now() + 5 * 60 * 1000 // 被叫醒后先活动 5 分钟，仍在睡点会再睡
  trayCtl.buildTrayMenu()
  log('behavior: 被叫醒')
  try {
    onSleepChange(false)
  } catch {}
}

function sleepReasonLabel(kind, reason) {
  if (reason === 'low') return '低精力打盹'
  if (kind === 'night') return '夜眠'
  if (reason === 'manual') return '小睡'
  return '午睡'
}

function getSleepLabel() {
  if (!behaviorSleeping) return '清醒'
  if (sleepKind === 'night') return '夜眠中'
  if (sleepReason === 'manual') return '小睡中'
  if (sleepReason === 'low') return '打盹中'
  return '午睡中'
}

function startAutonomousAction(act, now) {
  behavior.cooldown.set(act.sem, now)
  behavior.nextAt = now + nextActionDelay()
  petPlay(act.sem)
  log('behavior: ' + act.sem)
  // 自定义动作由渲染层按完整视频时长播完回 idle；这里留 3 秒兜底，避免首次裁边采样延迟把动作截断。
  const skin = getCurrentSkin()
  const entry =
    skin && skin.actions && skin.actions.animations ? skin.actions.animations[act.sem] : null
  const duration = Number(entry && entry.duration)
  const returnDelay =
    Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) + 3000 : 16000
  const token = (behavior.actionToken = (behavior.actionToken || 0) + 1)
  setTimeout(() => {
    const win = getWin()
    if (!win || win.isDestroyed()) return
    if (behavior.busy || behavior.sleeping) return
    if (behavior.actionToken !== token) return
    if (isUserDragging() || currentSem === 'emote.dragged') return
    if (currentSem === 'state.idle') return
    petPlay('state.idle')
  }, returnDelay)
}

function behaviorTick() {
  const win = getWin()
  if (!win || win.isDestroyed()) return
  const now = Date.now()
  const phase = currentPhase(new Date(now))

  // 睡着时先处理自然醒：即使渲染层动画还在 busy，也要能按作息到点醒。
  if (behaviorSleeping) {
    if (!sleepKind) sleepKind = phase === 'night' ? 'night' : 'nap'
    if (!sleepReason) sleepReason = sleepKind === 'night' ? 'schedule-night' : 'schedule-nap'
    // 页面重载/切形象后 renderer 会回到 idle；补回睡眠动画，避免状态与画面不一致
    if (currentSem !== 'state.sleep' && currentSem !== 'state.sleep.start') {
      try {
        win.webContents.send('pet:do', { op: 'play', semantic: 'state.sleep', loop: false, hold: false, fall: false })
        currentSem = 'state.sleep'
      } catch {}
    }
    if (sleepKind === 'night') {
      if (phase !== 'night') {
        wakeUp()
        return
      }
    } else if (sleepKind === 'nap') {
      if (sleepReason === 'manual' || sleepReason === 'low') {
        if (phase === 'night') {
          sleepKind = 'night'
          sleepReason = 'schedule-night'
        } else if (sleepReason === 'low') {
          if (phase === 'nap') sleepReason = 'schedule-nap'
          else if (now - sleepStartedAt >= 20 * 60 * 1000) {
            wakeUp()
            return
          }
        } else {
          if (now - sleepStartedAt >= 60 * 60 * 1000) {
            wakeUp()
            return
          }
          if (now - sleepStartedAt >= 60 * 1000 && mood.energy >= 90) {
            wakeUp()
            return
          }
        }
      } else if (phase !== 'nap') {
        wakeUp()
        return
      }
    }
    return
  }

  if (speaking) return

  if (behavior.busy || behavior.animBusy || isUserDragging()) return

  // 到点就睡；白天精力特别低时允许打盹 20 分钟兜底
  const lowEnergy = mood.energy < 10
  if ((phase !== 'awake' || lowEnergy) && now > behavior.sleepBlockedUntil) {
    const kind = phase === 'night' ? 'night' : 'nap'
    const reason = phase === 'night' ? 'schedule-night' : phase === 'nap' ? 'schedule-nap' : 'low'
    if (!behavior.sleeping) {
      const hasSleepAnim = hasAnim('state.sleep')
      petPlay('state.sleep', { manual: false, kind, reason })
      log(
        'behavior: 睡着了（' +
          sleepReasonLabel(kind, reason) +
          '，精力 ' +
          mood.energy +
          (hasSleepAnim ? '' : '，无 state.sleep 动画，使用待机画面') +
          '）'
      )
    }
    return
  }

  if (now < behavior.nextAt) return
  const festivalAction = pickFestivalAction(now)
  if (festivalAction) {
    try {
      if (festivalState && typeof festivalState.markFired === 'function') {
        festivalState.markFired(festivalAction.key, now)
      }
    } catch {}
    startAutonomousAction({ sem: festivalAction.sem }, now)
    return
  }
  const act = pickAction()
  if (!act) {
    behavior.nextAt = now + 60000
    return
  }
  startAutonomousAction(act, now)
}

  function onSkinChanged() {
    // 切换形象后旧形象的动作池/冷却/待机兜底定时器全部失效，按新形象重新排期。
    behavior.cooldown.clear()
    speaking = false
    speakingSem = ''
    behavior.actionToken = (behavior.actionToken || 0) + 1
    behavior.nextAt = Date.now() + 15000
  }

  return {
    petPlay,
    hasAnim,
    startSpeaking,
    stopSpeaking,
    wakeUp,
    togglePetSleep,
    behaviorTick,
    rescheduleNextAction,
    getBehavior: () => behavior,
    getCurrentSem: () => currentSem,
    setCurrentSem: (sem) => {
      currentSem = sem
    },
    isBehaviorSleeping: () => behaviorSleeping,
    getSleepKind: () => sleepKind,
    getSleepReason: () => sleepReason,
    getSleepLabel,
    isAnimBusy: () => behavior.animBusy,
    setAnimBusy,
    wakeForSpeech,
    onSkinChanged
  }
}
