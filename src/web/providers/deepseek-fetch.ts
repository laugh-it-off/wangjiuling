import type { DeepSeekSearchConfig } from '../types.js'
import { fetchWithTimeout } from '../http.js'

export const DEEPSEEK_FETCH_PROVIDER_ID = 'deepseek-fetch-api'

export function deepSeekFetchEndpoint(baseURL: string): string {
  const base = String(baseURL || '')
    .trim()
    .replace(/\/+$/, '')
  if (!base) throw new Error('DeepSeek 抓取地址为空')
  if (/\/v1$/i.test(base)) return `${base}/tools/fetch`
  if (/\/tools$/i.test(base)) return `${base}/fetch`
  return `${base}/v1/tools/fetch`
}

export async function deepSeekFetch({
  url,
  credential,
  signal,
  fetchImpl
}: {
  url: string
  credential: DeepSeekSearchConfig
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<{ title: string; markdown: string }> {
  if (!credential || !String(credential.apiKey || '').trim()) {
    throw new Error('DeepSeek 抓取密钥未配置')
  }
  let target: URL
  try {
    target = new URL(String(url || ''))
  } catch {
    throw new Error('不是合法网址')
  }
  if (!['http:', 'https:'].includes(target.protocol)) throw new Error('只支持 http/https 网址')
  if (target.username || target.password) throw new Error('网址不能包含用户名或密码')
  if (target.toString().length > 8192) throw new Error('网址过长')
  const endpoint = deepSeekFetchEndpoint(credential.baseURL)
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
      body: JSON.stringify({ url: target.toString() })
    },
    signal,
    25000,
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
    throw new Error(`DeepSeek Fetch HTTP ${res.status}${detail ? `：${detail.slice(0, 200)}` : ''}`)
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('DeepSeek Fetch 返回格式不对')
  }
  const page = data as { title?: unknown; content?: unknown }
  const title = typeof page.title === 'string' ? page.title.trim() : ''
  const markdown = typeof page.content === 'string' ? page.content : ''
  if (!markdown.trim()) throw new Error('DeepSeek Fetch 没有返回正文')
  return { title, markdown }
}
