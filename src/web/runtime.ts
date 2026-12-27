import type {
  DeepSeekSearchConfig,
  WebRuntime,
  WebSearchManyResult,
  WebSearchResult,
  WebSource
} from './types.js'
import { bingGenericSearch, bingSearch, isWeatherQuery, weatherPlace } from './providers/bing.js'
import { deepSeekSearch } from './providers/deepseek-search.js'
import { deepSeekFetch } from './providers/deepseek-fetch.js'
import { fetchPage, MAX_FETCH_CHARS } from './http.js'

export interface WebRuntimeOptions {
  /** 独立于聊天模型的搜索服务配置；不配置或返回 null 时只用 Bing。 */
  getSearchProviderConfig?: () => DeepSeekSearchConfig | null
  fetchImpl?: typeof fetch
  log?: (message: string) => void
  maxQueries?: number
  defaultMaxResults?: number
  maxFetchChars?: number
  /** 相同查询的结果缓存时间；默认 5 分钟，设为 0 可关闭。 */
  searchCacheTtlMs?: number
  searchCacheMaxEntries?: number
}

function normalizeQueries(input: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of Array.isArray(input) ? input : []) {
    const query = String(raw || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 300)
    if (!query || seen.has(query)) continue
    seen.add(query)
    out.push(query)
  }
  return out
}

function mergeSources(
  lists: WebSource[][],
  maxResults: number
): { sources: WebSource[]; truncated: boolean } {
  const out: WebSource[] = []
  const seen = new Set<string>()
  let truncated = false
  for (let index = 0; ; index++) {
    let any = false
    for (const list of lists) {
      if (!list[index]) continue
      any = true
      const source = list[index]
      if (seen.has(source.url)) continue
      if (out.length >= maxResults) {
        truncated = true
        continue
      }
      seen.add(source.url)
      out.push(source)
    }
    if (!any) break
  }
  return { sources: out, truncated }
}

function cacheQueryKey(query: string): string {
  return String(query || '')
    .toLowerCase()
    .replace(/[\s，,。.!！?？:：；;、~～'"“”‘’()（）\[\]【】]+/g, '')
}

export function createWebRuntime(options: WebRuntimeOptions = {}): WebRuntime {
  const maxQueries = Math.max(1, Math.min(10, Number(options.maxQueries) || 5))
  const defaultMaxResults = Math.max(1, Math.min(5, Number(options.defaultMaxResults) || 5))
  const searchCacheTtlMs = Math.max(0, Number(options.searchCacheTtlMs ?? 5 * 60 * 1000) || 0)
  const searchCacheMaxEntries = Math.max(1, Number(options.searchCacheMaxEntries) || 100)
  const searchCache = new Map<string, { expiresAt: number; result: WebSearchResult }>()
  const log = options.log || (() => {})
  const fetchImpl = options.fetchImpl

  function readSearchConfig(): DeepSeekSearchConfig | null {
    try {
      return options.getSearchProviderConfig?.() || null
    } catch (e) {
      log(`web_search search config error: ${e && (e as Error).message ? (e as Error).message : String(e)}`)
      return null
    }
  }

  async function searchOne(
    query: string,
    maxResults: number,
    originalQuestion: string | undefined,
    signal: AbortSignal | undefined
  ): Promise<WebSearchResult> {
    if (signal?.aborted) throw new Error('已停止')
    const started = Date.now()
    let searchError = ''
    let usedDeepSeek = false
    const searchConfig = readSearchConfig()
    const searchKey = searchConfig ? `${searchConfig.providerId || ''}|${searchConfig.baseURL}` : 'no-search'
    const cacheKey = `${isWeatherQuery(query) ? 'weather' : 'web'}|${searchKey}|${maxResults}|${cacheQueryKey(query)}`
    if (searchCacheTtlMs > 0) {
      const cached = searchCache.get(cacheKey)
      if (cached && cached.expiresAt > Date.now()) {
        log(`web_search cache hit q=${query} provider=${cached.result.provider}`)
        return { ...cached.result, usedDeepSeek: false }
      }
      if (cached) searchCache.delete(cacheKey)
    }
    const remember = (result: WebSearchResult): WebSearchResult => {
      if (searchCacheTtlMs > 0 && result.sources.length) {
        if (searchCache.has(cacheKey)) searchCache.delete(cacheKey)
        searchCache.set(cacheKey, {
          expiresAt: Date.now() + searchCacheTtlMs,
          result
        })
        while (searchCache.size > searchCacheMaxEntries) {
          const oldest = searchCache.keys().next().value
          if (oldest === undefined) break
          searchCache.delete(oldest)
        }
      }
      return result
    }

    const trySearchProvider = async (note: string): Promise<WebSearchResult | null> => {
      const config = searchConfig
      if (!config) {
        searchError = '没有配置可用的搜索服务'
        return null
      }
      usedDeepSeek = true
      try {
        const result = await deepSeekSearch({
          query,
          maxResults,
          originalQuestion,
          credential: config,
          signal,
          fetchImpl
        })
        if (result.sources.length) {
          log(
            `web_search provider=${result.provider} q=${query} results=${result.sources.length} ms=${Date.now() - started} ${note}`
          )
          return result
        }
        searchError = '没有返回来源'
      } catch (e) {
        if (signal?.aborted) throw new Error('已停止')
        searchError = e && (e as Error).message ? (e as Error).message : String(e)
        log(`web_search search provider failed: ${searchError}`)
      }
      return null
    }

    if (isWeatherQuery(query)) {
      // 天气先读天气页，准确且不消耗搜索服务额度；失败后再走独立搜索服务，最后 Bing 普通搜索。
      let weatherError = ''
      try {
        const bing = await bingSearch({ query, maxResults, signal, fetchImpl })
        if (bing.sources.length) {
          log(
            `web_search provider=${bing.provider} q=${query} results=${bing.sources.length} ms=${Date.now() - started} weather-first`
          )
          return remember({ ...bing, usedDeepSeek })
        }
        weatherError = '没有结果'
      } catch (e) {
        if (signal?.aborted) throw new Error('已停止')
        weatherError = e && (e as Error).message ? (e as Error).message : String(e)
        log(`web_search weather page failed, try search provider: ${weatherError}`)
      }
      const providerResult = await trySearchProvider('weather-fallback')
      if (providerResult) return remember({ ...providerResult, usedDeepSeek })
      if (signal?.aborted) throw new Error('已停止')
      try {
        const place = weatherPlace(query)
        const bing = await bingGenericSearch({
          query: place ? `${place}天气预报` : query,
          maxResults,
          signal,
          fetchImpl
        })
        log(
          `web_search provider=${bing.provider} q=${query} results=${bing.sources.length} ms=${Date.now() - started} weather-generic-fallback`
        )
        return remember({ ...bing, usedDeepSeek })
      } catch (e) {
        if (signal?.aborted) throw new Error('已停止')
        const genericError = e && (e as Error).message ? (e as Error).message : String(e)
        throw new Error(
          [weatherError, searchError, genericError].filter(Boolean).join('；') || '没有读到天气预报数据'
        )
      }
    }

    // 一般查询：独立搜索服务（方案 A 固定 DeepSeek Search API）→ Bing。
    const providerResult = await trySearchProvider('search-first')
    if (providerResult) return remember({ ...providerResult, usedDeepSeek })
    if (signal?.aborted) throw new Error('已停止')
    try {
      const result = await bingSearch({ query, maxResults, signal, fetchImpl })
      log(
        `web_search provider=${result.provider} q=${query} results=${result.sources.length} ms=${Date.now() - started} bing-fallback`
      )
      return remember({ ...result, usedDeepSeek })
    } catch (e) {
      if (signal?.aborted) throw new Error('已停止')
      const bingError = e && (e as Error).message ? (e as Error).message : String(e)
      throw new Error(
        searchError ? `搜索服务失败（${searchError}）；Bing 也失败（${bingError}）` : bingError
      )
    }
  }

  return {
    async searchMany({ queries, maxResults, originalQuestion, signal }): Promise<WebSearchManyResult> {
      const list = normalizeQueries(queries)
      if (!list.length) throw new Error('缺少查询词')
      if (list.length > maxQueries) throw new Error(`一次最多 ${maxQueries} 个查询`)
      const limit = Math.max(1, Math.min(5, Number(maxResults) || defaultMaxResults))
      if (signal?.aborted) throw new Error('已停止')
      const settled = await Promise.allSettled(
        list.map((query) => searchOne(query, limit, originalQuestion, signal))
      )
      if (signal?.aborted) throw new Error('已停止')
      const failures: string[] = []
      const providers: string[] = []
      const lists: WebSource[][] = []
      let usedDeepSeek = false
      for (let i = 0; i < list.length; i++) {
        const query = list[i]
        const item = settled[i]
        if (item.status === 'fulfilled') {
          const value = item.value
          if (!providers.includes(value.provider)) providers.push(value.provider)
          if (value.usedDeepSeek) usedDeepSeek = true
          lists.push(value.sources)
        } else {
          const message = item.reason && item.reason.message ? item.reason.message : String(item.reason)
          failures.push(`${query}：${message}`)
          lists.push([])
        }
      }
      if (!lists.some((x) => x.length)) {
        throw new Error(failures.join('；') || '没有搜到结果')
      }
      const merged = mergeSources(lists, limit)
      return {
        sources: merged.sources,
        providers,
        failures,
        truncated: merged.truncated,
        usedDeepSeek
      }
    },
    async fetch({ url, signal }) {
      const started = Date.now()
      const searchConfig = readSearchConfig()
      let usedDeepSeek = false
      if (searchConfig) {
        usedDeepSeek = true
        try {
          const result = await deepSeekFetch({
            url,
            credential: searchConfig,
            signal,
            fetchImpl
          })
          const maxChars = options.maxFetchChars || MAX_FETCH_CHARS
          const suffix = '\n…（页面内容已截断）'
          const truncated = result.markdown.length > maxChars
          const markdown = truncated
            ? result.markdown.slice(0, Math.max(0, maxChars - suffix.length)) + suffix
            : result.markdown
          log(
            `web_fetch provider=deepseek-fetch status=200 chars=${markdown.length} ms=${Date.now() - started} url=${url}`
          )
          return {
            url,
            finalUrl: url,
            statusCode: 200,
            contentType: 'text/markdown',
            title: result.title,
            markdown,
            truncated,
            usedDeepSeek
          }
        } catch (e) {
          if (signal?.aborted) throw new Error('已停止')
          log(`web_fetch deepseek failed: ${e && (e as Error).message ? (e as Error).message : String(e)}`)
        }
      }
      const result = await fetchPage(url, {
        signal,
        fetchImpl,
        maxChars: options.maxFetchChars
      })
      log(
        `web_fetch provider=http status=${result.statusCode} chars=${result.markdown.length} ms=${Date.now() - started} url=${result.finalUrl}`
      )
      return { ...result, usedDeepSeek }
    }
  }
}
