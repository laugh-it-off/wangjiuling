import {
  DEFAULT_SCHEDULE,
  normalizeSchedule,
  phaseAt,
  isNightClock,
  scheduleSegments,
  nextScheduleChange
} from '../core/schedule.mjs'

let schedule = { ...DEFAULT_SCHEDULE }

export function applyScheduleConfig(cfg = {}) {
  schedule = normalizeSchedule({
    nightSleepStart: cfg && cfg.nightSleepStart,
    nightSleepEnd: cfg && cfg.nightSleepEnd,
    napStart: cfg && cfg.napStart,
    napEnd: cfg && cfg.napEnd,
    nightSleepEnabled: cfg && cfg.nightSleepEnabled,
    napEnabled: cfg && cfg.napEnabled
  })
  return { ...schedule }
}

export function getSchedule() {
  return { ...schedule }
}

export function currentPhase(now = new Date()) {
  return phaseAt(now, schedule)
}

export function currentNightClock(now = new Date()) {
  return isNightClock(now, schedule)
}

export function segmentsBetween(fromMs, toMs) {
  return scheduleSegments(fromMs, toMs, schedule)
}

export function nextScheduleChangeAt(now = new Date()) {
  return nextScheduleChange(now, schedule)
}
