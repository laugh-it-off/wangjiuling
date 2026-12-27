import { parseClock, clockMinutes } from './time-core.mjs'

/**
 * 宠物作息（本地时间）：夜眠跨午夜，午睡在白天。
 * 只保存时间，不在文件里存时间戳。
 */
export const DEFAULT_SCHEDULE = {
  nightSleepStart: '22:00',
  nightSleepEnd: '08:00',
  napStart: '12:00',
  napEnd: '13:00',
  nightSleepEnabled: true,
  napEnabled: true
}

export const TIME_KEYS = ['nightSleepStart', 'nightSleepEnd', 'napStart', 'napEnd']
export const ENABLE_KEYS = ['nightSleepEnabled', 'napEnabled']
export const SCHEDULE_KEYS = [...TIME_KEYS, ...ENABLE_KEYS]

export function normalizeSchedule(input = {}) {
  const out = {}
  for (const key of TIME_KEYS) {
    out[key] = parseClock(input && input[key], DEFAULT_SCHEDULE[key])
  }
  for (const key of ENABLE_KEYS) {
    out[key] = input && typeof input[key] === 'boolean' ? input[key] : DEFAULT_SCHEDULE[key]
  }
  return out
}

function inClockWindow(start, end, curMinutes) {
  const s = clockMinutes(start)
  const e = clockMinutes(end)
  if (s === e) return false
  if (s < e) return curMinutes >= s && curMinutes < e
  return curMinutes >= s || curMinutes < e
}

/** 只看钟点是否在夜眠时段内，不受夜眠开关影响（用于“深夜”语气的判断）。 */
export function isNightClock(now = new Date(), schedule = DEFAULT_SCHEDULE) {
  return inClockWindow(schedule.nightSleepStart, schedule.nightSleepEnd, now.getHours() * 60 + now.getMinutes())
}

export function windowsOverlap(aStart, aEnd, bStart, bEnd) {
  for (let m = 0; m < 1440; m++) {
    if (inClockWindow(aStart, aEnd, m) && inClockWindow(bStart, bEnd, m)) return true
  }
  return false
}

export function validateSchedule(input = {}) {
  const picked = {}
  for (const key of TIME_KEYS) {
    const value = parseClock(input && input[key], null)
    if (!value) return { ok: false, error: `时间格式不对：${key}` }
    picked[key] = value
  }
  for (const key of ENABLE_KEYS) {
    const raw = input && input[key]
    if (raw !== undefined && typeof raw !== 'boolean') {
      return { ok: false, error: `开关必须是 true/false：${key}` }
    }
    picked[key] = raw !== false
  }
  if (picked.nightSleepEnabled && picked.nightSleepStart === picked.nightSleepEnd) {
    return { ok: false, error: '夜眠起止时间不能相同' }
  }
  if (picked.napEnabled && picked.napStart === picked.napEnd) {
    return { ok: false, error: '午睡起止时间不能相同' }
  }
  if (
    picked.nightSleepEnabled &&
    picked.napEnabled &&
    windowsOverlap(picked.nightSleepStart, picked.nightSleepEnd, picked.napStart, picked.napEnd)
  ) {
    return { ok: false, error: '午睡不能和夜眠重叠' }
  }
  return { ok: true, schedule: picked }
}

/** 返回 'awake' | 'nap' | 'night'；夜眠优先于午睡。 */
export function phaseAt(now = new Date(), schedule = DEFAULT_SCHEDULE) {
  const cur = now.getHours() * 60 + now.getMinutes()
  if (schedule.nightSleepEnabled !== false && inClockWindow(schedule.nightSleepStart, schedule.nightSleepEnd, cur)) {
    return 'night'
  }
  if (schedule.napEnabled !== false && inClockWindow(schedule.napStart, schedule.napEnd, cur)) return 'nap'
  return 'awake'
}

/**
 * 把任意时间区间切成连续的作息段，用于离线结算。
 * 按本地自然日切边界，跨午夜窗口也能正确分段；相邻同相位的段会合并。
 */
export function scheduleSegments(fromMs, toMs, schedule = DEFAULT_SCHEDULE) {
  const out = []
  if (!(toMs > fromMs)) return out

  const base = new Set([0, 1440])
  for (const [s, e] of [
    [schedule.nightSleepStart, schedule.nightSleepEnd],
    [schedule.napStart, schedule.napEnd]
  ]) {
    const sm = clockMinutes(s)
    const em = clockMinutes(e)
    if (sm !== em) {
      base.add(sm)
      base.add(em)
    }
  }
  const boundaries = [...base].sort((a, b) => a - b)

  let cursor = fromMs
  while (cursor < toMs) {
    const d = new Date(cursor)
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const nextDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
    const dayEnd = Math.min(toMs, nextDayStart)

    for (let i = 0; i < boundaries.length - 1; i++) {
      const start = Math.max(cursor, dayStart + boundaries[i] * 60000)
      const end = Math.min(dayEnd, dayStart + boundaries[i + 1] * 60000)
      if (end <= start) continue
      const phase = phaseAt(new Date(start + (end - start) / 2), schedule)
      const last = out[out.length - 1]
      if (last && last.phase === phase && last.end === start) last.end = end
      else out.push({ start, end, phase })
    }

    cursor = dayEnd
  }
  return out
}

/** 下一次作息切换（清醒→睡，或睡→醒）；找不到返回 null。 */
export function nextScheduleChange(now = new Date(), schedule = DEFAULT_SCHEDULE) {
  const current = phaseAt(now, schedule)
  const from = now.getTime()
  const segments = scheduleSegments(from, from + 2 * 24 * 60 * 60 * 1000, schedule)
  const next = segments.find((s) => s.phase !== current)
  return next ? { at: next.start, phase: next.phase } : null
}
