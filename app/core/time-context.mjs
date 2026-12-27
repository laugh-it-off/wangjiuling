const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export function localDateStr(now = new Date()) {
  const pad2 = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}

export function localTimeStr(now = new Date()) {
  const pad2 = (n) => String(n).padStart(2, '0')
  return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`
}

export function timeContextLine(now = new Date(), sleepLabel = '') {
  return (
    `当前时间：${localDateStr(now)} ${localTimeStr(now)}（${WEEKDAYS[now.getDay()]}）` +
    (sleepLabel ? `；你现在是「${sleepLabel}」` : '') +
    '。'
  )
}
