import TurndownService from 'turndown'
import { gfm } from '@joplin/turndown-plugin-gfm'
import type { WebFetchResult } from './types.js'
import { extractHtmlTitle, stripTags } from './html.js'
import { formatWeatherBlock, parseWeatherComPage } from './weather.js'

export const WEB_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
export const MAX_FETCH_URL_LENGTH = 2048
export const MAX_RESPONSE_BYTES = 2_000_000
export const MAX_FETCH_CHARS = 30_000
const MAX_REDIRECTS = 3

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-'
})
turndown.use(gfm as never)
turndown.addRule('removeNonVisibleContent', {
  filter(node: any) {
    const name = String(node?.nodeName || '').toUpperCase()
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED'].includes(name)) return true
    if (node?.hasAttribute?.('hidden') || String(node?.getAttribute?.('aria-hidden') || '').toLowerCase() === 'true') {
      return true
    }
    if (name === 'INPUT' && String(node?.getAttribute?.('type') || '').toLowerCase() === 'hidden') return true
    const declarations = String(node?.getAttribute?.('style') || '').split(';')
    return declarations.some((declaration) => {
      const separator = declaration.indexOf(':')
      if (separator === -1) return false
      const property = declaration.slice(0, separator).trim().toLowerCase()
      const value = declaration
        .slice(separator + 1)
        .trim()
        .toLowerCase()
        .replace(/\s*!important\s*$/u, '')
      return (
        (property === 'display' && value === 'none') ||
        (property === 'visibility' && (value === 'hidden' || value === 'collapse'))
      )
    })
  },
  replacement() {
    return ''
  }
})

export interface FetchOptions {
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  timeoutMs?: number
  maxBytes?: number
  maxChars?: number
}

export interface HttpDocument {
  url: string
  finalUrl: string
  statusCode: number
  contentType: string
  kind: 'html' | 'text'
  text: string
  title: string
  truncated: boolean
}

/** 统一的带超时/可中止请求；外部 signal 中止时抛“已停止”，自身超时抛“请求超时”。 */
export async function fetchWithTimeout(
  url: URL | string,
  init: RequestInit,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  fetchImpl?: typeof fetch
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  try {
    const fn = fetchImpl || fetch
    return await fn(url, { ...init, signal: controller.signal })
  } catch (e) {
    if (signal?.aborted) throw new Error('已停止')
    if (e && (e as Error).name === 'AbortError') {
      throw new Error(`请求超时（${Math.max(1, Math.round(timeoutMs / 1000))} 秒）`)
    }
    throw new Error(e && (e as Error).message ? (e as Error).message : String(e))
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
}

export function validateHttpUrl(raw: string): URL {
  const input = String(raw || '').trim()
  if (!input) throw new Error('缺少网址')
  if (input.length > MAX_FETCH_URL_LENGTH) throw new Error(`网址超过 ${MAX_FETCH_URL_LENGTH} 个字符`)
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new Error(`不是合法网址：${input}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('只支持 http/https 网址')
  if (url.username || url.password) throw new Error('网址里不能带账号或密码')
  return url
}

export function classifyContentType(contentType: string | null): 'html' | 'text' | undefined {
  const mime = String(contentType || '')
    .replace(/;.*$/s, '')
    .trim()
    .toLowerCase()
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'html'
  if (mime.startsWith('text/')) return 'text'
  if (mime === 'application/json' || mime === 'application/xml' || mime.endsWith('+json') || mime.endsWith('+xml')) {
    return 'text'
  }
  return undefined
}

export function parseCharset(contentType: string | null): string | undefined {
  const match = /;\s*charset\s*=\s*"?([^";]+)"?/i.exec(String(contentType || ''))
  return match?.[1]?.trim().toLowerCase()
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

async function readCapped(
  res: Response,
  maxBytes: number
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!res.body) {
    const buffer = new Uint8Array(await res.arrayBuffer())
    if (buffer.byteLength <= maxBytes) return { bytes: buffer, truncated: false }
    return { bytes: buffer.slice(0, maxBytes), truncated: true }
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  let truncated = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      if (total + value.byteLength > maxBytes) {
        const remain = maxBytes - total
        if (remain > 0) {
          chunks.push(value.subarray(0, remain))
          total += remain
        }
        truncated = true
        try {
          await reader.cancel()
        } catch {}
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {}
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { bytes: out, truncated }
}

function decodeBytes(bytes: Uint8Array, charset: string | undefined): string {
  const declared = charset || 'utf-8'
  try {
    return new TextDecoder(declared).decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

export function htmlToMarkdown(html: string): string {
  const source = String(html || '')
  if (!source.trim()) return ''
  let converted = ''
  try {
    converted = String(turndown.turndown(source))
  } catch {
    converted = stripTags(source)
  }
  if (!converted.trim()) converted = stripTags(source)
  return converted
    .replace(/\r/g, '')
    .replace(/_([^_\n]*℃[^_\n]*)_/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 取原始网页（HTML 或文本），不跟随跨域重定向，也不带任何浏览器凭据。 */
export async function fetchHttpDocument(inputUrl: string, opts: FetchOptions = {}): Promise<HttpDocument> {
  let current = validateHttpUrl(inputUrl)
  const maxBytes = opts.maxBytes || MAX_RESPONSE_BYTES
  const timeoutMs = opts.timeoutMs || 20000
  for (let redirects = 0; ; redirects++) {
    const res = await fetchWithTimeout(
      current,
      {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'user-agent': WEB_USER_AGENT,
          accept: 'text/html,application/xhtml+xml,text/*;q=0.9,application/json;q=0.8'
        }
      },
      opts.signal,
      timeoutMs,
      opts.fetchImpl
    )
    if (isRedirectStatus(res.status)) {
      if (redirects >= MAX_REDIRECTS) {
        try {
          await res.body?.cancel()
        } catch {}
        throw new Error(`重定向超过 ${MAX_REDIRECTS} 次`)
      }
      const location = res.headers.get('location')
      if (!location) {
        try {
          await res.body?.cancel()
        } catch {}
        throw new Error(`HTTP ${res.status} 重定向缺少 Location`)
      }
      let next: URL
      try {
        next = validateHttpUrl(new URL(location, current).toString())
      } catch (e) {
        try {
          await res.body?.cancel()
        } catch {}
        throw e
      }
      if (next.origin !== current.origin) {
        try {
          await res.body?.cancel()
        } catch {}
        throw new Error(`不自动跟随跨域重定向（目标 ${next.origin}），请直接抓取目标网址`)
      }
      try {
        await res.body?.cancel()
      } catch {}
      current = next
      continue
    }
    const contentType = res.headers.get('content-type') || ''
    const kind = classifyContentType(contentType)
    if (!kind) {
      try {
        await res.body?.cancel()
      } catch {}
      throw new Error(`不支持的内容类型：${contentType || '无 Content-Type'}`)
    }
    const { bytes, truncated } = await readCapped(res, maxBytes)
    const text = decodeBytes(bytes, parseCharset(contentType))
    return {
      url: inputUrl,
      finalUrl: current.toString(),
      statusCode: res.status,
      contentType,
      kind,
      text,
      title: extractHtmlTitle(text),
      truncated
    }
  }
}

/** 抓一页给模型看：只取正文，HTML 转 Markdown，限制输出长度。 */
export async function fetchPage(inputUrl: string, opts: FetchOptions = {}): Promise<WebFetchResult> {
  const doc = await fetchHttpDocument(inputUrl, opts)
  if (doc.statusCode < 200 || doc.statusCode >= 300) {
    throw new Error(`HTTP ${doc.statusCode}`)
  }
  let raw = doc.kind === 'html' ? htmlToMarkdown(doc.text) : doc.text.trim()
  let forecast = ''
  if (doc.kind === 'html') {
    const days = parseWeatherComPage(doc.text, 4)
    if (days.length) {
      forecast = formatWeatherBlock(days, doc.finalUrl)
      raw = `${forecast}\n\n---\n\n${raw}`
    }
  }
  const maxChars = opts.maxChars || MAX_FETCH_CHARS
  const suffix = '\n…（页面内容已截断）'
  const truncated = doc.truncated || raw.length > maxChars
  const markdown =
    raw.length > maxChars ? raw.slice(0, Math.max(0, maxChars - suffix.length)) + suffix : raw
  return {
    url: inputUrl,
    finalUrl: doc.finalUrl,
    statusCode: doc.statusCode,
    contentType: doc.contentType,
    title: doc.title,
    markdown,
    forecast,
    truncated
  }
}
