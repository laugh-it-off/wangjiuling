import type { DeepSeekSearchConfig, WebSearchResult, WebSource } from '../types.js'
import { fetchWithTimeout } from '../http.js'

export const DEEPSEEK_SEARCH_PROVIDER_ID = 'deepseek-search-api'
const ORIGINAL_QUESTION_MAX_CHARS = 128

export function deepSeekSearchEndpoint(baseURL: string): string {
  const base = String(baseURL || '')
    .trim()
    .replace(/\/+$/, '')
  if (!base) throw new Error('DeepSeek 搜索地址为空')
  if (/\/v1$/i.test(base)) return `${base}/tools/search`
  if (/\/tools$/i.test(base)) return `${base}/search`
  return `${base}/v1/tools/search`
}

function boundQuestion(value: string | undefined): string | undefined {
  const collapsed = String(value || '')
    .replace(/\s+/gu, ' ')
    .trim()
  if (!collapsed) return undefined
  return Array.from(collapsed).slice(0, ORIGINAL_QUESTION_MAX_CHARS).join('')
}

/** 校验 Search API 响应并转成来源列表；格式不对直接报错，交给上层回退 Bing。 */
export function mapDeepSeekSearchResponse(data: unknown): WebSource[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('DeepSeek Search 返回格式不对')
  }
  const results = (data as { results?: unknown }).results
  if (!Array.isArray(results)) throw new Error('DeepSeek Search 返回格式不对（缺少 results）')
  const out: WebSource[] = []
  for (const item of results) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const raw = item as Record<string, unknown>
    if (typeof raw.url !== 'string' || !raw.url.trim()) continue
    if (typeof raw.title !== 'string' || typeof raw.snippet !== 'string') continue
    if (raw.summary !== undefined && typeof raw.summary !== 'string') continue
    if (raw.date !== null && raw.date !== undefined && typeof raw.date !== 'string') continue
    const source: WebSource = { url: raw.url }
    if (raw.title.trim()) source.title = raw.title
    if (raw.snippet.trim()) source.snippet = raw.snippet
    if (typeof raw.summary === 'string' && raw.summary.trim()) source.summary = raw.summary
    if (typeof raw.date === 'string' && raw.date.trim()) source.publishedAt = raw.date
    out.push(source)
  }
  return out
}

export async function deepSeekSearch({
  query,
  maxResults = 5,
  originalQuestion,
  credential,
  signal,
  fetchImpl
}: {
  query: string
  maxResults?: number
  originalQuestion?: string
  credential: DeepSeekSearchConfig
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<WebSearchResult> {
  if (!credential || !String(credential.apiKey || '').trim()) {
    throw new Error('DeepSeek 搜索密钥未配置')
  }
  const endpoint = deepSeekSearchEndpoint(credential.baseURL)
  const count = Math.max(1, Math.min(10, Number(maxResults) || 5))
  const question = boundQuestion(originalQuestion)
  const body: Record<string, unknown> = {
    query: String(query || '').trim(),
    count,
    need_content: false
  }
  if (question) body.ori_question = question
  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${String(credential.apiKey).trim()}`,
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': 'wangjiuling/0.1'
      },
      body: JSON.stringify(body)
    },
    signal,
    20000,
    fetchImpl
  )
  const text = await res.text()
  let data: unknown = null
  try {
    data = JSON.parse(text)
  } catch {}
  if (!res.ok) {
    const detail =
      data && typeof data === 'object'
        ? String(
            (data as { error?: { message?: string } | string }).error &&
              typeof (data as { error?: unknown }).error === 'object'
              ? (data as { error: { message?: string } }).error.message || ''
              : (data as { error?: string }).error || (data as { message?: string }).message || ''
          )
        : ''
    throw new Error(`DeepSeek Search HTTP ${res.status}${detail ? `：${detail.slice(0, 200)}` : ''}`)
  }
  const sources = mapDeepSeekSearchResponse(data)
  return {
    provider: DEEPSEEK_SEARCH_PROVIDER_ID,
    sources,
    truncated: false
  }
}
