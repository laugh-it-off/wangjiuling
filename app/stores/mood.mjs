import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from '../core/data-store.mjs'
import { writeTextAtomic } from '../core/fs-util.mjs'
import { scheduleSegments } from '../core/schedule.mjs'
import {
  applyCareGain,
  applyMoodGain,
  newDaily,
  normalizeDaily,
  touchMoodGain,
  moodProtectedUntil,
  awakeMoodDecayMinutes,
  sleepMoodRecovery,
  MOOD_DECAY_AVG_PER_MIN,
  bondLevelName
} from '../core/mood-core.mjs'
import { currentPhase, getSchedule } from './schedule.mjs'

const MOOD_DEFAULT = { energy: 80, mood: 70, bond: 10 }
const MOOD_SCHEMA_VERSION = 2

// 每分钟的精力变化；数值按 2026-12-15 定的作息试跑，之后可按手感再调。
const ENERGY = {
  awakeDay: 0.08,
  awakeNight: 0.12,
  nap: 0.4,
  night: 0.15,
  napCap: 90
}
const BOND_DECAY_AFTER_MS = 48 * 60 * 60 * 1000
const BOND_DECAY_PER_DAY = 1.0

export let mood = { ...MOOD_DEFAULT }
let moodBootPending = true
let moodSaveTimer = null
let lastMoodDecayLog = 0
let hooks = {
  isSleeping: () => false,
  getSleepKind: () => null,
  getSleepLabel: () => '清醒',
  getPersonaName: () => '',
  onChange: () => {},
  log: () => {}
}

export function clampMood(v) {
  return Math.max(0, Math.min(100, Math.round(v * 100) / 100))
}

function defaultMood(now = Date.now()) {
  return {
    ...MOOD_DEFAULT,
    updatedAt: now,
    lastCareAt: now,
    schemaVersion: MOOD_SCHEMA_VERSION,
    daily: newDaily(now)
  }
}

function moodFile() {
  return path.join(DATA_DIR, 'persona', 'mood.json')
}

function moodTooltip() {
  const state = hooks.getSleepLabel ? hooks.getSleepLabel() : '清醒'
  const name = hooks.getPersonaName ? hooks.getPersonaName() : ''
  // 托盘提示只显示“名字 + 当前状态”，精力/心情/亲密度放设置页和控制台，不在托盘里刷信息。
  return `${name || '桌宠'} · ${state}`
}

export function touchCare(now = Date.now()) {
  mood.lastCareAt = now
}

function loadMood() {
  const now = Date.now()
  try {
    const j = JSON.parse(fs.readFileSync(moodFile(), 'utf8'))
    if (!(Number(j.schemaVersion) >= MOOD_SCHEMA_VERSION)) {
      // 2026-12-15 明确重置旧存档：亲密 100 / 心情 100 会被新宠物默认值覆盖
      mood = defaultMood(now)
      hooks.log('mood reset: old schema -> new pet defaults')
      return
    }
    const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d)
    mood = {
      energy: clampMood(num(j.energy, MOOD_DEFAULT.energy)),
      mood: clampMood(num(j.mood, MOOD_DEFAULT.mood)),
      bond: clampMood(num(j.bond, MOOD_DEFAULT.bond)),
      updatedAt: num(j.updatedAt, now),
      lastCareAt: num(j.lastCareAt, now),
      schemaVersion: MOOD_SCHEMA_VERSION,
      daily: normalizeDaily(j.daily, now)
    }
  } catch {
    mood = defaultMood(now)
    hooks.log('mood reset: mood.json missing or invalid -> new pet defaults')
  }
}

function saveMoodSoon() {
  if (moodSaveTimer) return
  moodSaveTimer = setTimeout(() => {
    moodSaveTimer = null
    try {
      mood.updatedAt = Date.now()
      writeTextAtomic(moodFile(), JSON.stringify({ ...mood, updatedAt: mood.updatedAt }, null, 2))
    } catch (e) {
      hooks.log('mood save fail: ' + (e && e.message ? e.message : e))
    }
  }, 2000)
}

export function saveMoodNow() {
  if (moodSaveTimer) {
    clearTimeout(moodSaveTimer)
    moodSaveTimer = null
  }
  try {
    mood.updatedAt = Date.now()
    writeTextAtomic(moodFile(), JSON.stringify({ ...mood, updatedAt: mood.updatedAt }, null, 2))
  } catch (e) {
    hooks.log('mood save fail: ' + (e && e.message ? e.message : e))
  }
}

export function bumpMood(delta) {
  for (const k of ['energy', 'mood', 'bond']) {
    if (typeof delta[k] === 'number') mood[k] = clampMood(mood[k] + delta[k])
  }
  saveMoodSoon()
  hooks.onChange()
  hooks.log('mood: ' + JSON.stringify({ energy: mood.energy, mood: mood.mood, bond: mood.bond }))
}

/** 记一次照顾（点击/聊天/任务成功），返回本次实际增加的亲密。 */
export function recordCare(kind, now = Date.now()) {
  const r = applyCareGain(mood.daily, kind, now)
  mood.daily = r.daily
  touchCare(now)
  return r.gain
}

/** 聊天/任务成功带来的少量心情回报；每日上限在 mood-core 里。 */
export function recordMoodCare(kind, now = Date.now()) {
  const r = applyMoodGain(mood.daily, kind, now)
  mood.daily = r.daily
  return r.gain
}

export function nextTouchMoodGain() {
  return touchMoodGain(mood.mood)
}

export function nextClickMoodGain() {
  return nextTouchMoodGain()
}

function ensureDaily(now = Date.now()) {
  mood.daily = normalizeDaily(mood.daily, now)
}

function bondDecayFor(fromMs, toMs) {
  const start = Math.max(fromMs, (mood.lastCareAt || 0) + BOND_DECAY_AFTER_MS)
  if (toMs <= start) return 0
  return ((toMs - start) / 60000) * (BOND_DECAY_PER_DAY / 1440)
}

function applySleepGain(kind, mins) {
  if (!(mins > 0)) return
  if (kind === 'night') {
    mood.energy = clampMood(Math.min(100, mood.energy + mins * ENERGY.night))
  } else if (mood.energy < ENERGY.napCap) {
    mood.energy = clampMood(Math.min(ENERGY.napCap, mood.energy + mins * ENERGY.nap))
  }
  mood.mood = clampMood(sleepMoodRecovery(mood.mood, mins))
}

function simulateOffline(fromMs, toMs) {
  if (!(toMs > fromMs)) return
  const segments = scheduleSegments(fromMs, toMs, getSchedule())
  const protectedUntil = moodProtectedUntil(mood.lastCareAt)
  for (const seg of segments) {
    const mins = (seg.end - seg.start) / 60000
    if (!(mins > 0)) continue
    if (seg.phase === 'night') applySleepGain('night', mins)
    else if (seg.phase === 'nap') applySleepGain('nap', mins)
    else {
      mood.energy = clampMood(mood.energy - mins * ENERGY.awakeDay)
      const decayMins = awakeMoodDecayMinutes(seg.start, seg.end, protectedUntil)
      if (decayMins > 0) mood.mood = clampMood(mood.mood - decayMins * MOOD_DECAY_AVG_PER_MIN)
    }
  }
  mood.bond = clampMood(mood.bond - bondDecayFor(fromMs, toMs))
}

export function moodTick() {
  const now = Date.now()
  const mins = Math.max(0, (now - (mood.updatedAt || now)) / 60000)
  mood.updatedAt = now
  if (!Number.isFinite(mins) || mins <= 0) {
    if (moodBootPending) moodBootPending = false
    return
  }

  // 启动后的第一跳按作息结算离线时间：离线不等于一律睡觉
  if (moodBootPending) {
    moodBootPending = false
    simulateOffline(now - mins * 60000, now)
    ensureDaily(now)
    saveMoodSoon()
    hooks.onChange()
    if (mins >= 1) {
      hooks.log(
        `mood offline sim: ${Math.round(mins)}min -> energy=${mood.energy.toFixed(2)} mood=${mood.mood.toFixed(2)} bond=${mood.bond.toFixed(2)}`
      )
    }
    return
  }

  if (hooks.isSleeping()) {
    const kind = hooks.getSleepKind() === 'night' ? 'night' : 'nap'
    applySleepGain(kind, mins)
  } else {
    // 夜里被叫醒时精力掉得更快；午睡/白天被叫醒都按白天速率
    const phase = currentPhase(new Date(now))
    const rate = phase === 'night' ? ENERGY.awakeNight : ENERGY.awakeDay
    mood.energy = clampMood(mood.energy - mins * rate)
    const decayMins = awakeMoodDecayMinutes(
      now - mins * 60000,
      now,
      moodProtectedUntil(mood.lastCareAt)
    )
    if (decayMins > 0) {
      mood.mood = clampMood(mood.mood - decayMins * (0.02 + Math.random() * 0.02))
    }
  }

  mood.bond = clampMood(mood.bond - bondDecayFor(now - mins * 60000, now))
  ensureDaily(now)
  saveMoodSoon()
  hooks.onChange()
  if (now - lastMoodDecayLog > 30 * 60 * 1000) {
    lastMoodDecayLog = now
    hooks.log(
      `mood tick: energy=${mood.energy.toFixed(2)} mood=${mood.mood.toFixed(2)} bond=${mood.bond.toFixed(2)} sleeping=${hooks.isSleeping()} kind=${hooks.getSleepKind() || '-'}`
    )
  }
}

export function initMood(nextHooks = {}) {
  hooks = { ...hooks, ...nextHooks }
  loadMood()
  moodTick()
  saveMoodSoon()
  const timer = setInterval(moodTick, 60000)
  return timer
}

export { moodTooltip }
