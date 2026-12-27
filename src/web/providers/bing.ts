import type { WebSearchResult, WebSource } from '../types.js'
import { fetchHttpDocument, fetchWithTimeout, WEB_USER_AGENT } from '../http.js'
import { decodeEntities, stripTags } from '../html.js'
import { formatWeatherBlock, parseWeatherComPage } from '../weather.js'
import type { WeatherDay } from '../weather.js'

export interface SearchResultItem {
  title: string
  url: string
  snippet: string
}

/** 解析 Bing 网页搜索结果页；只取标题/链接/摘要，不注入页面里的任何指令。 */
export function parseBingResults(html: string, limit = 5): SearchResultItem[] {
  const source = String(html || '')
  const blocks = source.split(/<li[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>/i).slice(1)
  const out: SearchResultItem[] = []
  for (const block of blocks) {
    const head = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
    if (!head) continue
    const url = decodeEntities(head[1])
    if (!/^https?:\/\//i.test(url)) continue
    const title = stripTags(head[2])
    if (!title) continue
    const snippetMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)
    const snippet = snippetMatch ? stripTags(snippetMatch[1]) : ''
    out.push({ title, url, snippet })
    if (out.length >= limit) break
  }
  return out
}

function stripXml(value: string): string {
  const s = String(value || '').replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/i, '$1')
  return stripTags(s)
}

/** 解析 Bing RSS 搜索；比 HTML 更稳定，只取标题/链接/摘要。 */
export function parseBingRss(xml: string, limit = 5): SearchResultItem[] {
  const source = String(xml || '')
  const items = source.split(/<item[\s>]/i).slice(1)
  const out: SearchResultItem[] = []
  for (const block of items) {
    const title = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || ''
    const link = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || ''
    const desc = block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || ''
    const url = decodeEntities(String(link).trim())
    if (!/^https?:\/\//i.test(url)) continue
    const cleanTitle = stripXml(title)
    if (!cleanTitle) continue
    out.push({ title: cleanTitle, url, snippet: stripXml(desc) })
    if (out.length >= limit) break
  }
  return out
}

function queryTerms(query: string): string[] {
  const q = String(query || '').replace(/\s+/g, ' ').trim()
  const terms = new Set<string>()
  if (/[\u4e00-\u9fff]/.test(q)) {
    const compact = q.replace(/\s+/g, '')
    for (let i = 0; i + 1 < compact.length; i++) terms.add(compact.slice(i, i + 2))
    if (compact.length >= 3) terms.add(compact)
  } else {
    for (const word of q.toLowerCase().split(/[^a-z0-9]+/)) {
      if (word.length >= 2) terms.add(word)
    }
  }
  return [...terms]
}

/** 结果相关性：至少命中的查询词数量；用来识别“搜到了但完全不是这件事”。 */
export function searchRelevance(query: string, results: SearchResultItem[]): number {
  const terms = queryTerms(query)
  if (!terms.length) return results.length ? 1 : 0
  let matched = 0
  for (const term of terms) {
    const needle = term.toLowerCase()
    if (results.some((r) => `${r.title} ${r.snippet}`.toLowerCase().includes(needle))) matched++
  }
  return matched
}

export function stripTemporalPrefix(query: string): string {
  return String(query || '')
    .replace(
      /^(?:今天|今日|现在|目前|最新|最近|实时|当前|明天|明日|后天|昨天|今晚|明早|明晚)\s*/i,
      ''
    )
    .trim()
}

const WEATHER_QUERY_RE =
  /(?:天气|气温|温度|下雨|下雪|降雨|降温|台风|大风|风力|冷不冷|热不热|穿什么|带伞)/

export function isWeatherQuery(query: string): boolean {
  return WEATHER_QUERY_RE.test(String(query || ''))
}

/**
 * 从“明天浙江嘉兴的天气怎么样”这类问句里取出地点。
 * “明天”等时间词会让 Bing 只按时间词给结果（如“明天”的百科），所以天气查询统一改成
 * “地点 + 天气预报”再搜。
 */
export function weatherPlace(query: string): string {
  if (!isWeatherQuery(query)) return ''
  let s = String(query || '').trim()
  let prev = ''
  while (s && s !== prev) {
    prev = s
    s = s.replace(
      /^(?:请问|麻烦|帮我|帮忙|给我|请|你|能不能|可不可以|可以|查一下|查查|查询一下|查询|搜一下|搜搜|看看|想问一下|问一下|告诉我|说说)/,
      ''
    )
  }
  s = s
    .replace(
      /(?:今天|今日|明天|明日|后天|大后天|昨天|昨晚|今晚|明早|明晚|现在|目前|最新|最近|实时|当前|这几天|未来几天|这周|本周|周末|下周)/g,
      ''
    )
    .replace(/\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*[日号]?/g, '')
    .replace(/\d{1,2}\s*月\s*\d{1,2}\s*[日号]?/g, '')
    .replace(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/g, '')
    .replace(/\d{1,2}\s*\/\s*\d{1,2}/g, '')
    .replace(/(?:周|星期)[一二三四五六日天]/g, '')
    .replace(/(?<!\d)\d{1,2}\s*[日号]/g, '')
    .replace(
      /(?:的天气|天气预报|天气|气温|温度|下雨|下雪|降雨|降温|台风|大风|风力|冷不冷|热不热|穿什么|带伞|会不会|下不下|是否|怎么样|如何|咋样|多少度|几度|多少|吗|呢|啊|呀|吧)/g,
      ''
    )
    .replace(/[的\s，,。.!！?？、~～]+/g, '')
  return s.trim()
}

function findWeatherPageUrl(results: SearchResultItem[]): string {
  for (const r of results) {
    if (/^https?:\/\/(?:www\.)?weather\.com\.cn\/weather(?:n)?\/\d+\.shtml/i.test(r.url)) {
      return r.url
    }
  }
  return ''
}

export function hasForecastLikeText(
  results: Array<{ title?: string; snippet?: string }>
): boolean {
  return results.some((r) =>
    /[℃°]|\d+\s*(?:度|℃).{0,12}\d+\s*(?:度|℃)|(?:晴|多云|阴|小雨|中雨|大雨|阵雨|雷阵雨|雨夹雪|小雪|中雪|大雪)/.test(
      `${r.title || ''} ${r.snippet || ''}`
    )
  )
}

async function fetchWeatherDays(
  url: string,
  signal?: AbortSignal,
  fetchImpl?: typeof fetch
): Promise<WeatherDay[]> {
  const doc = await fetchHttpDocument(url, { signal, fetchImpl, timeoutMs: 10000, maxBytes: 1_000_000 })
  if (doc.statusCode < 200 || doc.statusCode >= 300) return []
  return parseWeatherComPage(doc.text, 4)
}

function clipBody(text: string, max = 20000): string {
  const s = String(text || '')
  return s.length > max ? s.slice(0, max) : s
}

async function fetchBingItems(
  query: string,
  limit: number,
  signal?: AbortSignal,
  fetchImpl?: typeof fetch
): Promise<SearchResultItem[]> {
  const rssUrl = new URL('https://www.bing.com/search')
  rssUrl.searchParams.set('format', 'rss')
  rssUrl.searchParams.set('q', query)
  const headers = {
    'User-Agent': WEB_USER_AGENT,
    Accept: 'application/rss+xml, application/xml, text/xml, text/html',
    'Accept-Language': 'zh-CN,zh;q=0.9'
  }
  try {
    const res = await fetchWithTimeout(rssUrl, { headers }, signal, 9000, fetchImpl)
    if (res.ok) {
      const items = parseBingRss(clipBody(await res.text()), limit)
      if (items.length) return items
    }
  } catch {
    if (signal?.aborted) throw new Error('已停止')
  }
  if (signal?.aborted) throw new Error('已停止')
  const htmlUrl = new URL('https://cn.bing.com/search')
  htmlUrl.searchParams.set('q', query)
  htmlUrl.searchParams.set('setlang', 'zh-Hans')
  const res = await fetchWithTimeout(htmlUrl, { headers }, signal, 9000, fetchImpl)
  const html = clipBody(await res.text())
  if (!res.ok) throw new Error(`Bing 返回 HTTP ${res.status}`)
  if (/captcha|验证码|unusual traffic/i.test(html)) throw new Error('Bing 要求验证码，这次没搜到')
  return parseBingResults(html, limit)
}

export async function bingSearch({
  query,
  maxResults = 5,
  signal,
  fetchImpl
}: {
  query: string
  maxResults?: number
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<WebSearchResult> {
  const limit = Math.max(1, Math.min(5, Number(maxResults) || 5))
  // 小模型爱把“今天/明天”一起放进搜索词，Bing 会只按时间词给日历/百科；
  // 天气查询统一改成“地点 + 天气预报”，并读取天气页拿到真正的预报数据。
  const stripped = stripTemporalPrefix(query)
  const weather = isWeatherQuery(query)
  const place = weather ? weatherPlace(query) : ''
  const variants: string[] = []
  if (weather && place) variants.push(`${place}天气预报`)
  if (stripped && stripped !== query && !variants.includes(stripped)) variants.push(stripped)
  if (!variants.includes(query)) variants.push(query)
  let best: {
    query: string
    results: SearchResultItem[]
    score: number
    forecast?: WeatherDay[]
    source?: string
  } | null = null
  let lastError = ''
  for (const variant of variants) {
    try {
      const results = await fetchBingItems(variant, limit, signal, fetchImpl)
      if (!results.length) continue
      const score = searchRelevance(variant, results)
      let forecast: WeatherDay[] = []
      let source = ''
      if (weather) {
        const pageUrl = findWeatherPageUrl(results)
        if (pageUrl) {
          try {
            forecast = await fetchWeatherDays(pageUrl, signal, fetchImpl)
            if (forecast.length) source = pageUrl
          } catch (e) {
            if (signal?.aborted) throw new Error('已停止')
          }
        }
      }
      if (weather && forecast.length) {
        best = { query: variant, results, score, forecast, source }
        break
      }
      if (!best || score > best.score) best = { query: variant, results, score }
      if (!weather && score > 0 && variant !== query) break
    } catch (e) {
      if (signal?.aborted) throw new Error('已停止')
      lastError = e && (e as Error).message ? (e as Error).message : String(e)
    }
  }
  if (!best) throw new Error(lastError || 'Bing 页面没有解析出结果（可能改版或被限制）')
  if (weather && !best.forecast?.length && !hasForecastLikeText(best.results)) {
    throw new Error(
      `没有读到「${place || query}」的天气预报数据（第一条：${best.results[0]?.title || '未知'}）`
    )
  }
  if (!best.forecast?.length && best.score === 0) {
    throw new Error(`搜到了结果但和「${query}」不相关（第一条：${best.results[0]?.title || '未知'}）`)
  }
  const toSource = (r: SearchResultItem): WebSource => ({
    title: r.title,
    url: r.url,
    snippet: r.snippet
  })
  let sources: WebSource[] = best.results.map(toSource)
  if (weather && best.forecast?.length) {
    sources = [
      {
        title: `${place || query}天气预报`,
        url: best.source || '',
        summary: formatWeatherBlock(best.forecast, best.source || '')
      },
      ...sources.slice(0, Math.max(0, Math.min(2, limit - 1)))
    ]
  }
  return {
    provider: 'bing',
    sources: sources.slice(0, limit),
    truncated: false
  }
}

/** 普通 Bing 搜索（不要求天气页数据）：天气页优先路径失败后作为最终兜底。 */
export async function bingGenericSearch({
  query,
  maxResults = 5,
  signal,
  fetchImpl
}: {
  query: string
  maxResults?: number
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<WebSearchResult> {
  const limit = Math.max(1, Math.min(5, Number(maxResults) || 5))
  const stripped = stripTemporalPrefix(query)
  const variants: string[] = []
  if (stripped && stripped !== query) variants.push(stripped)
  if (!variants.includes(query)) variants.push(query)
  let best: { query: string; results: SearchResultItem[]; score: number } | null = null
  let lastError = ''
  for (const variant of variants) {
    try {
      const results = await fetchBingItems(variant, limit, signal, fetchImpl)
      if (!results.length) continue
      const score = searchRelevance(variant, results)
      if (!best || score > best.score) best = { query: variant, results, score }
      if (score > 0 && variant !== query) break
    } catch (e) {
      if (signal?.aborted) throw new Error('已停止')
      lastError = e && (e as Error).message ? (e as Error).message : String(e)
    }
  }
  if (!best) throw new Error(lastError || 'Bing 页面没有解析出结果（可能改版或被限制）')
  if (best.score === 0) {
    throw new Error(`搜到了结果但和「${query}」不相关（第一条：${best.results[0]?.title || '未知'}）`)
  }
  return {
    provider: 'bing',
    sources: best.results
      .map((r) => ({ title: r.title, url: r.url, snippet: r.snippet }))
      .slice(0, limit),
    truncated: false
  }
}
