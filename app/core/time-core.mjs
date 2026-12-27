export function parseClock(value, fallback) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''))
  return m ? `${String(m[1]).padStart(2, '0')}:${m[2]}` : fallback
}

export function clockMinutes(value) {
  const [h, m] = parseClock(value, '00:00').split(':').map(Number)
  return h * 60 + m
}
