import { describe, expect, it } from 'vitest'
import { parseClock, clockMinutes } from '../app/core/time-core.mjs'
import { formatModelLabel } from '../app/core/model-core.mjs'
import {
  normalizeSchedule,
  validateSchedule,
  phaseAt,
  scheduleSegments,
  nextScheduleChange
} from '../app/core/schedule.mjs'
import {
  applyCareGain,
  applyMoodGain,
  newDaily,
  clickMoodGain,
  touchMoodGain,
  bondLevelName,
  moodProtectedUntil,
  awakeMoodDecayMinutes,
  sleepMoodRecovery,
  MOOD_PROTECT_MS
} from '../app/core/mood-core.mjs'

const SCHEDULE = normalizeSchedule({})
const at = (h: number, m: number, day = 15) => new Date(2026, 11, day, h, m, 0, 0)

describe('pet schedule', () => {
  it('covers night across midnight, noon nap, and exact boundaries', () => {
    expect(phaseAt(at(21, 59), SCHEDULE)).toBe('awake')
    expect(phaseAt(at(22, 0), SCHEDULE)).toBe('night')
    expect(phaseAt(at(0, 0), SCHEDULE)).toBe('night')
    expect(phaseAt(at(7, 59), SCHEDULE)).toBe('night')
    expect(phaseAt(at(8, 0), SCHEDULE)).toBe('awake')
    expect(phaseAt(at(12, 0), SCHEDULE)).toBe('nap')
    expect(phaseAt(at(12, 59), SCHEDULE)).toBe('nap')
    expect(phaseAt(at(13, 0), SCHEDULE)).toBe('awake')
  })

  it('splits an offline gap by schedule and merges same-phase day chunks', () => {
    const from = at(21, 0).getTime()
    const to = at(1, 0, 16).getTime()
    const segs = scheduleSegments(from, to, SCHEDULE)
    expect(segs.map((s) => s.phase)).toEqual(['awake', 'night'])
    expect((segs[0].end - segs[0].start) / 60000).toBe(60)
    expect((segs[1].end - segs[1].start) / 60000).toBe(180)
  })

  it('finds the next schedule change', () => {
    const beforeBed = nextScheduleChange(at(21, 0), SCHEDULE)
    expect(beforeBed?.phase).toBe('night')
    expect(beforeBed?.at).toBe(at(22, 0).getTime())
    const beforeWake = nextScheduleChange(at(23, 0), SCHEDULE)
    expect(beforeWake?.phase).toBe('awake')
    expect(beforeWake?.at).toBe(at(8, 0, 16).getTime())
    expect(nextScheduleChange(at(12, 0), SCHEDULE)?.at).toBe(at(13, 0).getTime())
  })

  it('rejects equal or overlapping windows', () => {
    expect(validateSchedule(SCHEDULE).ok).toBe(true)
    expect(validateSchedule({ ...SCHEDULE, napStart: '13:00', napEnd: '13:00' }).ok).toBe(false)
    expect(
      validateSchedule({
        ...SCHEDULE,
        napStart: '07:00',
        napEnd: '09:00'
      }).error
    ).toContain('重叠')
    expect(validateSchedule({ ...SCHEDULE, nightSleepStart: '25:00' }).ok).toBe(false)
  })

  it('can disable night sleep and noon nap independently', () => {
    expect(SCHEDULE.nightSleepEnabled).toBe(true)
    expect(SCHEDULE.napEnabled).toBe(true)
    const noNight = normalizeSchedule({ ...SCHEDULE, nightSleepEnabled: false })
    expect(phaseAt(at(23, 0), noNight)).toBe('awake')
    expect(phaseAt(at(12, 30), noNight)).toBe('nap')
    const noNap = normalizeSchedule({ ...SCHEDULE, napEnabled: false })
    expect(phaseAt(at(12, 30), noNap)).toBe('awake')
    expect(phaseAt(at(23, 0), noNap)).toBe('night')
    const none = normalizeSchedule({ ...SCHEDULE, napEnabled: false, nightSleepEnabled: false })
    expect(phaseAt(at(23, 0), none)).toBe('awake')
  })

  it('allows a disabled window to overlap and skips it in next change', () => {
    const noNap = { ...SCHEDULE, napEnabled: false, napStart: '07:00', napEnd: '09:00' }
    expect(validateSchedule(noNap).ok).toBe(true)
    const next = nextScheduleChange(at(11, 0), noNap)
    expect(next?.phase).toBe('night')
    expect(next?.at).toBe(at(22, 0).getTime())
    expect(validateSchedule({ ...SCHEDULE, napEnabled: 'true' }).ok).toBe(false)
  })
})

describe('mood and bond rules', () => {
  it('parses clocks', () => {
    expect(parseClock('9:05', '')).toBe('09:05')
    expect(clockMinutes('04:00')).toBe(240)
  })

  it('reduces click mood gain as mood gets higher', () => {
    expect(clickMoodGain(10)).toBe(3)
    expect(clickMoodGain(40)).toBe(2)
    expect(clickMoodGain(70)).toBe(1)
    expect(clickMoodGain(90)).toBe(0.3)
  })

  it('maps bond values to levels', () => {
    expect(bondLevelName(0)).toBe('陌生')
    expect(bondLevelName(20)).toBe('认识')
    expect(bondLevelName(40)).toBe('朋友')
    expect(bondLevelName(60)).toBe('好友')
    expect(bondLevelName(80)).toBe('挚友')
    expect(bondLevelName(100)).toBe('灵魂伴侣')
  })

  it('caps click bond gain per day and eases off after three clicks', () => {
    const now = at(10, 0).getTime()
    let daily = newDaily(now)
    const gains: number[] = []
    for (let i = 0; i < 30; i++) {
      const r = applyCareGain(daily, 'click', now)
      daily = r.daily
      gains.push(r.gain)
    }
    expect(gains.slice(0, 4)).toEqual([0.3, 0.3, 0.3, 0.05])
    expect(gains.reduce((a, b) => a + b, 0)).toBeCloseTo(1.2, 5)
  })

  it('caps chat bond gain and resets counters on a new day', () => {
    const now = at(10, 0).getTime()
    let daily = newDaily(now)
    let total = 0
    for (let i = 0; i < 20; i++) {
      const r = applyCareGain(daily, 'chat', now)
      daily = r.daily
      total += r.gain
    }
    expect(total).toBeCloseTo(0.5, 5)
    const nextDay = at(10, 0, 16).getTime()
    const r = applyCareGain(daily, 'click', nextDay)
    expect(r.gain).toBe(0.3)
    expect(r.daily.date).toBe('2026-12-16')
    expect(r.daily.clicks).toBe(1)
  })

  it('caps total daily bond gain at 2', () => {
    const now = at(10, 0).getTime()
    let daily = newDaily(now)
    let total = 0
    const add = (kind: string, n: number) => {
      for (let i = 0; i < n; i++) {
        const r = applyCareGain(daily, kind, now)
        daily = r.daily
        total += r.gain
      }
    }
    add('click', 30)
    add('chat', 20)
    add('task', 30)
    expect(total).toBeCloseTo(2.0, 5)
  })

  it('keeps touch mood gain shared by click and drag', () => {
    expect(touchMoodGain(10)).toBe(3)
    expect(touchMoodGain(90)).toBe(0.3)
  })

  it('protects mood for 30 minutes after the last interaction', () => {
    const now = at(10, 0).getTime()
    const until = moodProtectedUntil(now)
    expect(until - now).toBe(MOOD_PROTECT_MS)
    expect(awakeMoodDecayMinutes(now, now + 29 * 60000, until)).toBe(0)
    expect(awakeMoodDecayMinutes(now, now + 45 * 60000, until)).toBeCloseTo(15, 5)
    expect(awakeMoodDecayMinutes(now + 31 * 60000, now + 40 * 60000, until)).toBeCloseTo(9, 5)
    expect(awakeMoodDecayMinutes(now, now + 60 * 60000, moodProtectedUntil(0))).toBe(60)
  })

  it('recovers mood while sleeping up to 70 without lowering a higher mood', () => {
    expect(sleepMoodRecovery(10, 600)).toBe(20)
    expect(sleepMoodRecovery(65, 600)).toBe(70)
    expect(sleepMoodRecovery(80, 600)).toBe(80)
    expect(sleepMoodRecovery(10, 30)).toBe(10.5)
    expect(sleepMoodRecovery(10, 0)).toBe(10)
  })

  it('caps chat and task mood gains per day and resets on a new day', () => {
    const now = at(10, 0).getTime()
    let daily = newDaily(now)
    expect(daily.moodChat).toBe(0)
    expect(daily.moodTask).toBe(0)
    let chatTotal = 0
    for (let i = 0; i < 20; i++) {
      const r = applyMoodGain(daily, 'chat', now)
      daily = r.daily
      chatTotal += r.gain
    }
    expect(chatTotal).toBeCloseTo(2, 5)
    expect(applyMoodGain(daily, 'chat', now).gain).toBe(0)
    let taskTotal = 0
    for (let i = 0; i < 20; i++) {
      const r = applyMoodGain(daily, 'task', now)
      daily = r.daily
      taskTotal += r.gain
    }
    expect(taskTotal).toBeCloseTo(3, 5)
    expect(applyMoodGain(daily, 'task', now).gain).toBe(0)
    const nextDay = at(10, 0, 16).getTime()
    const next = applyMoodGain(daily, 'chat', nextDay)
    expect(next.gain).toBe(0.5)
    expect(next.daily.date).toBe('2026-12-16')
    expect(next.daily.moodChat).toBe(0.5)
  })
})

describe('model labels', () => {
  it('does not duplicate the local prefix', () => {
    expect(formatModelLabel('本地 Ollama', 'qwen2.5:7b', true)).toBe('本地 Ollama · qwen2.5:7b')
    expect(formatModelLabel('Ollama', 'qwen2.5:7b', true)).toBe('本地 Ollama · qwen2.5:7b')
    expect(formatModelLabel('DeepSeek', 'deepseek-flash', false)).toBe('DeepSeek · deepseek-flash')
  })
})
