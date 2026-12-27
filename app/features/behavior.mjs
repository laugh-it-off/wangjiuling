import { screen } from 'electron'
import { mood } from '../stores/mood.mjs'
import { currentPhase } from '../stores/schedule.mjs'
import { actionBaseDelayBounds, clampActionDelay } from '../core/action-frequency.mjs'

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms))

export function initBehavior(hooks = {}) {
  const {
    log = () => {},
    getWin = () => null,
    trayCtl,
    getCurrentSkin = () => null,
    maybeBubbleFor = () => {},
    getActionFrequency = () => 1,
    isUserDragging = () => false,
    onSleepChange = () => {}
  } = hooks

  let behaviorSleeping = false // 供 moodTick 用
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

// 行为池：权重 × 心情偏置 × 亲密度（社交动作）× 冷却；只挑"当前形象真的能播"的语义
// moodBias > 0：心情越高越爱做；< 0：心情越低越容易做
// 点击回应、拖拽反馈、碰撞回应由交互或预览触发，不放进自主动作池
const ACTION_POOL = [
  { sem: 'emote.think', weight: 3, minEnergy: 12, moodBias: 0 },
  { sem: 'state.walk', weight: 3, minEnergy: 25, moodBias: 0, move: true },
  { sem: 'emote.play', weight: 2, minEnergy: 35, moodBias: 0.6, social: true },
  { sem: 'emote.eat', weight: 1, minEnergy: 20, moodBias: 0.2 },
  { sem: 'emote.work', weight: 1, minEnergy: 50, moodBias: 0 },
  // 扩充（2026-12-09）：让自主动作更丰富，缺哪个自动跳过
  { sem: 'emote.stretch', weight: 2, minEnergy: 20, moodBias: 0.15 },
  { sem: 'emote.yawn', weight: 2, minEnergy: 8, moodBias: -0.6 },
  // emote.mutter 由主动说话模块触发，不放进自主动作池，避免和碎碎念抢动作
  { sem: 'emote.dance', weight: 2, minEnergy: 30, moodBias: 0.6, social: true },
  { sem: 'emote.spin', weight: 1, minEnergy: 25, moodBias: 0.4 },
  { sem: 'emote.magic', weight: 1, minEnergy: 30, moodBias: 0.3 },
  { sem: 'emote.cat', weight: 1, minEnergy: 30, moodBias: 0.4, social: true },
  { sem: 'emote.mirror', weight: 1, minEnergy: 20, moodBias: 0.3, social: true },
  { sem: 'emote.hum', weight: 1, minEnergy: 20, moodBias: 0.2 },
  { sem: 'emote.bubble', weight: 1, minEnergy: 20, moodBias: 0 },
  { sem: 'emote.snack', weight: 1, minEnergy: 15, moodBias: 0.2 },
  { sem: 'emote.game', weight: 1, minEnergy: 35, moodBias: 0.3 },
  { sem: 'emote.fireworks', weight: 1, minEnergy: 40, moodBias: 0.5 },
  { sem: 'emote.kite', weight: 1, minEnergy: 40, moodBias: 0.4 },
  { sem: 'emote.work.tired', weight: 1, minEnergy: 10, moodBias: -0.6 },
  // 视频形象剩余动作：低权重补全，避免总是那几个
  { sem: 'emote.dance.cute', weight: 1, minEnergy: 30, moodBias: 0.35 },
  { sem: 'emote.dance.swing', weight: 1, minEnergy: 30, moodBias: 0.35 },
  { sem: 'emote.startle', weight: 1, minEnergy: 25, moodBias: 0.1 },
  { sem: 'emote.squat', weight: 1, minEnergy: 18, moodBias: 0.15 },
  { sem: 'emote.knock', weight: 1, minEnergy: 20, moodBias: 0.2 },
  { sem: 'emote.jump', weight: 1, minEnergy: 35, moodBias: 0.35 },
  { sem: 'emote.chess', weight: 1, minEnergy: 28, moodBias: 0.2 },
  { sem: 'emote.summon', weight: 1, minEnergy: 30, moodBias: 0.3 },
  { sem: 'emote.whale', weight: 1, minEnergy: 35, moodBias: 0.35 },
  { sem: 'emote.violin', weight: 1, minEnergy: 25, moodBias: 0.25 },
  { sem: 'emote.flute', weight: 1, minEnergy: 20, moodBias: 0.2 },
  { sem: 'emote.rich', weight: 1, minEnergy: 35, moodBias: 0.4 },
  { sem: 'emote.poor', weight: 1, minEnergy: 20, moodBias: -0.3 },
  { sem: 'emote.count', weight: 1, minEnergy: 20, moodBias: 0.2 },
  { sem: 'emote.work.busy', weight: 1, minEnergy: 45, moodBias: 0 },
  { sem: 'emote.work.celebrate', weight: 1, minEnergy: 30, moodBias: 0.4 },
  { sem: 'emote.write', weight: 1, minEnergy: 25, moodBias: 0.1 },
  { sem: 'emote.snowman', weight: 1, minEnergy: 25, moodBias: 0.3 },
  { sem: 'emote.brush', weight: 1, minEnergy: 18, moodBias: 0.2 },
  { sem: 'emote.crab', weight: 1, minEnergy: 20, moodBias: 0.25 },
  { sem: 'emote.walk.fast', weight: 1, minEnergy: 35, moodBias: 0.3 }
]

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms))

function hasAnim(sem) {
  return !!(getCurrentSkin() && getCurrentSkin().anims && getCurrentSkin().anims[sem])
}

function petFace(deg) {
  const win = getWin()
  if (win && !win.isDestroyed()) win.webContents.send('pet:do', { op: 'face', deg })
}

let currentSem = 'state.idle'

function petPlay(sem, opts = {}) {
  const win = getWin()
  currentSem = sem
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
  const cands = ACTION_POOL.filter(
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

// 在当前屏幕工作区内左右走一小段（不出边界）
async function wander(legs = 1) {
  const win = getWin()
  if (!win || win.isDestroyed()) return
  // 视频形象是"正面朝前跑"，移动窗口看着像横着滑；只让它原地跑
  if (getCurrentSkin() && getCurrentSkin().renderer === 'sprite') return

  const total = Math.max(1, Math.min(4, legs))
  let prevDir = 0
  for (let leg = 0; leg < total; leg++) {
    if (!win || win.isDestroyed() || behavior.busy || behavior.sleeping) break
    const b = win.getBounds()
    const d = screen.getDisplayNearestPoint({ x: b.x, y: b.y }).workArea
    const minX = d.x + 4
    const maxX = d.x + d.width - b.width - 4
    if (maxX - minX < 40) break // 屏幕太窄，别硬走

    // 第一段随机方向；后续段强制反向（真正来回踱步）；贴边则朝里走
    let dir = 0
    if (leg === 0) dir = Math.random() < 0.5 ? -1 : 1
    else dir = -prevDir
    const cur = Math.round(b.x)
    if (cur <= minX + 8) dir = 1
    else if (cur >= maxX - 8) dir = -1
    prevDir = dir

    // 转身：模型 yaw ±90° 朝行走方向
    petFace(dir > 0 ? 90 : -90)
    await sleepMs(450)
    // 每段都确认在播 walk：之前若有 idle/别的动作抢过，这里切回来（不走气泡，避免刷屏）
    try {
      if (win && !win.isDestroyed()) win.webContents.send('pet:do', { op: 'play', semantic: 'state.walk' })
    } catch {}

    const room = dir > 0 ? maxX - b.x : b.x - minX
    const want = 80 + Math.round(Math.random() * 80)
    const dist = Math.max(24, Math.min(room, want))
    const target = b.x + dir * dist
    const steps = Math.max(10, Math.round(dist / 4))
    const dx = (target - b.x) / steps
    for (let i = 0; i < steps; i++) {
      if (!win || win.isDestroyed() || behavior.busy || behavior.sleeping) break
      const nb = win.getBounds()
      win.setBounds({ x: Math.round(nb.x + dx), y: nb.y, width: nb.width, height: nb.height }, false)
      await sleepMs(45)
    }
    // 走到边界就转向另一边，形成"巡逻折返"
    if (leg < total - 1) await sleepMs(420)
  }

  // 结束：转回正面并立刻回待机（否则 walk 会一直播到 8 秒超时，看着像"面朝你原地走"）
  // 如果中途已经睡着，别再用 idle 把睡眠顶掉
  petFace(0)
  await sleepMs(140)
  if (!behavior.sleeping) petPlay('state.idle')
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
  const act = pickAction()
  if (!act) {
    behavior.nextAt = now + 60000
    return
  }
  behavior.cooldown.set(act.sem, now)
  behavior.nextAt = now + nextActionDelay()
  petPlay(act.sem)
  log('behavior: ' + act.sem)
  // 自主动作播 8 秒后回 idle（walk 这类是循环片段，不收回来会一直跑）
  const token = (behavior.actionToken = (behavior.actionToken || 0) + 1)
  setTimeout(() => {
    if (!win || win.isDestroyed()) return
    if (behavior.busy || behavior.sleeping) return
    if (behavior.actionToken !== token) return
    petPlay('state.idle')
  }, 8000)
  // 溜达：60% 只走一段，40% 来回踱步 2–3 段
  if (act.move) {
    const r = Math.random()
    const legs = r < 0.6 ? 1 : r < 0.9 ? 2 : 3
    wander(legs)
  }
}

  return {
    petPlay,
    hasAnim,
    petFace,
    wakeUp,
    togglePetSleep,
    wander,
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
    setAnimBusy: (v) => {
      behavior.animBusy = !!v
      if (!waking) return
      if (v) wakeSawBusy = true
      else if (wakeSawBusy) finishWaking()
    },
    wakeForSpeech
  }
}
