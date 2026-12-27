import { stripTags } from './html.js'

export interface WeatherDay {
  day: string
  weather: string
  temp: string
  wind: string
}

/** 解析中国天气网城市页的 7 天预报列表（只取日期、天气、温度、风）。 */
export function parseWeatherComPage(html: string, limit = 4): WeatherDay[] {
  const source = String(html || '')
  const listMatch = source.match(
    /<ul[^>]*class="[^"]*\bt\b[^"]*clearfix[^"]*"[^>]*>([\s\S]*?)<\/ul>/i
  )
  if (!listMatch) return []
  const blocks = listMatch[1].split(/<li[\s>]/i).slice(1)
  const days: WeatherDay[] = []
  for (const block of blocks) {
    const day = stripTags(block.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '')
    if (!day) continue
    const weather = stripTags(
      block.match(/<p[^>]*class="[^"]*\bwea\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i)?.[1] || ''
    )
    const temp = stripTags(
      block.match(/<p[^>]*class="[^"]*\btem\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i)?.[1] || ''
    )
    const winHtml =
      block.match(/<p[^>]*class="[^"]*\bwin\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i)?.[1] || ''
    const windTitle = winHtml.match(/<span[^>]*title="([^"]+)"/i)?.[1] || ''
    // 风力写法是 <i><3级</i>，直接 stripTags 会把 <3级 当成标签删掉，所以先取 <i> 里的内容。
    const windLevel = stripTags(winHtml.match(/<i[^>]*>([\s\S]*?)<\/i>/i)?.[1] || '')
    const wind = [stripTags(windTitle), windLevel].filter(Boolean).join(' ')
    days.push({ day, weather, temp, wind })
    if (days.length >= limit) break
  }
  return days
}

export function formatWeatherBlock(days: WeatherDay[], source: string): string {
  const lines = days.map((d) =>
    [d.day, d.weather, d.temp, d.wind ? `风：${d.wind}` : ''].filter(Boolean).join(' ')
  )
  return `【天气预报】\n${lines.join('\n')}\n来源：${source}`
}
