// 内置节日日历。公历节日按公历日期，农历节日用 lunar-javascript 的农历转换。
// 不开放用户自定义日期；日期口径固定为 Asia/Shanghai，避免跨时区日期漂移。
import lunarPkg from 'lunar-javascript'

const { Solar } = lunarPkg

export const FESTIVALS = Object.freeze([
  { id: 'new-year', name: '元旦', rule: { calendar: 'solar', month: 1, day: 1 } },
  { id: 'spring-festival', name: '春节', rule: { calendar: 'lunar', month: 1, day: 1 } },
  { id: 'lantern-festival', name: '元宵节', rule: { calendar: 'lunar', month: 1, day: 15 } },
  { id: 'dragon-boat', name: '端午节', rule: { calendar: 'lunar', month: 5, day: 5 } },
  { id: 'qixi', name: '七夕', rule: { calendar: 'lunar', month: 7, day: 7 } },
  { id: 'mid-autumn', name: '中秋节', rule: { calendar: 'lunar', month: 8, day: 15 } },
  { id: 'national-day', name: '国庆节', rule: { calendar: 'solar', month: 10, day: 1 } },
  { id: 'christmas', name: '圣诞节', rule: { calendar: 'solar', month: 12, day: 25 } }
])

export const FESTIVAL_IDS = new Set(FESTIVALS.map((item) => item.id))

export const FESTIVAL_TIME_ZONE = 'Asia/Shanghai'

const formatterCache = new Map()

function getSolarFormatter(timeZone) {
  const key = timeZone || FESTIVAL_TIME_ZONE
  let fmt = formatterCache.get(key)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: key,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    })
    formatterCache.set(key, fmt)
  }
  return fmt
}

function partsToMap(parts) {
  const out = {}
  for (const part of parts) {
    if (part.type && part.type !== 'literal') out[part.type] = part.value
  }
  return out
}

function numericPart(value) {
  const m = String(value || '').match(/\d+/)
  return m ? Number(m[0]) : NaN
}

export function getCalendarParts(date, { timeZone = FESTIVAL_TIME_ZONE } = {}) {
  const solarParts = partsToMap(getSolarFormatter(timeZone).formatToParts(date))
  const solar = {
    year: numericPart(solarParts.year),
    month: numericPart(solarParts.month),
    day: numericPart(solarParts.day)
  }
  let lunar = { month: NaN, day: NaN, leap: false }
  if (Number.isFinite(solar.year) && Number.isFinite(solar.month) && Number.isFinite(solar.day)) {
    try {
      const raw = Solar.fromYmd(solar.year, solar.month, solar.day).getLunar()
      const month = Number(raw.getMonth())
      lunar = {
        month: Math.abs(month),
        day: Number(raw.getDay()),
        leap: month < 0
      }
    } catch {}
  }
  return { solar, lunar }
}

export function localDateKey(date, options = {}) {
  const { solar } = getCalendarParts(date, options)
  const pad = (n) => String(n).padStart(2, '0')
  if (!Number.isFinite(solar.year) || !Number.isFinite(solar.month) || !Number.isFinite(solar.day)) {
    return ''
  }
  return `${solar.year}-${pad(solar.month)}-${pad(solar.day)}`
}

export function getActiveFestivals(date, options = {}) {
  const { solar, lunar } = getCalendarParts(date, options)
  const out = []
  for (const festival of FESTIVALS) {
    const rule = festival.rule
    const match =
      rule.calendar === 'solar'
        ? solar.month === rule.month && solar.day === rule.day
        : !lunar.leap && lunar.month === rule.month && lunar.day === rule.day
    if (match) out.push({ id: festival.id, name: festival.name })
  }
  return out
}
