/**
 * 状态数值里的纯规则：不读写文件，方便单测和离线模拟。
 */
export const DAILY_BOND_CAP = 2.0
export const CLICK_BOND_DAILY_CAP = 1.2
export const CHAT_BOND_DAILY_CAP = 0.5
export const TASK_BOND_DAILY_CAP = 0.8
export const CHAT_MOOD_GAIN = 0.5
export const CHAT_MOOD_DAILY_CAP = 2
export const TASK_MOOD_GAIN = 1
export const TASK_MOOD_DAILY_CAP = 3
export const MOOD_DECAY_AVG_PER_MIN = 0.03
export const MOOD_PROTECT_MINUTES = 30
export const MOOD_PROTECT_MS = MOOD_PROTECT_MINUTES * 60 * 1000
export const SLEEP_MOOD_RECOVER_PER_HOUR = 1
export const SLEEP_MOOD_RECOVER_CAP = 70

function round2(v) {
  return Math.round(v * 100) / 100
}

export function localDateKey(now = Date.now()) {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function newDaily(now = Date.now()) {
  return {
    date: localDateKey(now),
    clicks: 0,
    chats: 0,
    tasks: 0,
    bondClick: 0,
    bondChat: 0,
    bondTask: 0,
    moodChat: 0,
    moodTask: 0
  }
}

export function normalizeDaily(daily, now = Date.now()) {
  const date = localDateKey(now)
  if (!daily || daily.date !== date) return newDaily(now)
  const count = (v) => Math.max(0, Math.floor(Number(v) || 0))
  const gain = (v) => Math.max(0, round2(Number(v) || 0))
  return {
    date,
    clicks: count(daily.clicks),
    chats: count(daily.chats),
    tasks: count(daily.tasks),
    bondClick: gain(daily.bondClick),
    bondChat: gain(daily.bondChat),
    bondTask: gain(daily.bondTask),
    moodChat: gain(daily.moodChat),
    moodTask: gain(daily.moodTask)
  }
}

/** 点击摸头的即时心情收益：心情越高加得越少。 */
export function clickMoodGain(moodValue) {
  const v = Number(moodValue) || 0
  if (v < 30) return 3
  if (v < 60) return 2
  if (v < 85) return 1
  return 0.3
}

export const touchMoodGain = clickMoodGain

/** 心情保护期结束时刻；没有互动记录时不保护。 */
export function moodProtectedUntil(lastCareAt) {
  const t = Number(lastCareAt) || 0
  return t > 0 ? t + MOOD_PROTECT_MS : 0
}

/** 清醒时段里真正会扣心情的分钟数；保护期内的部分不算。 */
export function awakeMoodDecayMinutes(fromMs, toMs, protectedUntil) {
  const from = Number(fromMs)
  const to = Number(toMs)
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return 0
  const start = Math.max(from, Number(protectedUntil) || 0)
  return Math.max(0, to - start) / 60000
}

/** 睡眠恢复心情：每小时 +1，最多 70；已经高于 70 时不往下压。 */
export function sleepMoodRecovery(moodValue, minutes) {
  const v = Math.max(0, Number(moodValue) || 0)
  const mins = Number(minutes) || 0
  if (!(mins > 0) || v >= SLEEP_MOOD_RECOVER_CAP) return round2(v)
  return round2(Math.min(SLEEP_MOOD_RECOVER_CAP, v + (mins / 60) * SLEEP_MOOD_RECOVER_PER_HOUR))
}

export function bondLevelName(bond) {
  const v = Number(bond) || 0
  if (v >= 100) return '灵魂伴侣'
  if (v >= 80) return '挚友'
  if (v >= 60) return '好友'
  if (v >= 40) return '朋友'
  if (v >= 20) return '认识'
  return '陌生'
}

/**
 * 记一次照顾并计算亲密增长：受单类上限、每日总上限和点击边际递减约束。
 * 返回新的 daily（不改入参）和本次实际增长。
 */
export function applyCareGain(daily, kind, now = Date.now()) {
  const d = normalizeDaily(daily, now)
  const kindKey = kind === 'click' || kind === 'chat' || kind === 'task' ? kind : null
  if (!kindKey) return { gain: 0, daily: d }

  const counters = { click: 'clicks', chat: 'chats', task: 'tasks' }
  const bonds = { click: 'bondClick', chat: 'bondChat', task: 'bondTask' }
  const caps = {
    click: CLICK_BOND_DAILY_CAP,
    chat: CHAT_BOND_DAILY_CAP,
    task: TASK_BOND_DAILY_CAP
  }

  const before = d[counters[kindKey]]
  const raw = kindKey === 'click' ? (before < 3 ? 0.3 : 0.05) : kindKey === 'chat' ? 0.1 : 0.2
  const usedTotal = round2(d.bondClick + d.bondChat + d.bondTask)
  const roomTotal = Math.max(0, DAILY_BOND_CAP - usedTotal)
  const roomKind = Math.max(0, caps[kindKey] - d[bonds[kindKey]])
  const gain = round2(Math.max(0, Math.min(raw, roomKind, roomTotal)))

  return {
    gain,
    daily: {
      ...d,
      [counters[kindKey]]: before + 1,
      [bonds[kindKey]]: round2(d[bonds[kindKey]] + gain)
    }
  }
}

/** 聊天/任务成功带来的少量心情回报，按日封顶。 */
export function applyMoodGain(daily, kind, now = Date.now()) {
  const d = normalizeDaily(daily, now)
  if (kind !== 'chat' && kind !== 'task') return { gain: 0, daily: d }
  const key = kind === 'chat' ? 'moodChat' : 'moodTask'
  const raw = kind === 'chat' ? CHAT_MOOD_GAIN : TASK_MOOD_GAIN
  const cap = kind === 'chat' ? CHAT_MOOD_DAILY_CAP : TASK_MOOD_DAILY_CAP
  const used = Number(d[key]) || 0
  const gain = round2(Math.max(0, Math.min(raw, cap - used)))
  return {
    gain,
    daily: { ...d, [key]: round2(used + gain) }
  }
}
