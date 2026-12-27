import { describe, expect, it } from 'vitest'
import {
  createWebRuntime,
  deepSeekFetch,
  deepSeekFetchEndpoint,
  deepSeekSearch,
  deepSeekSearchEndpoint,
  fetchPage
} from '../src/web/index.js'
import { createBuiltinTools } from '../src/tools/builtin/index.js'
import { webTools } from '../src/tools/builtin/web-tools.js'
import { resolveToolRisk } from '../src/tools/registry.js'

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>
const asFetch = (fn: FetchLike) => fn as unknown as typeof fetch

function rss(items: Array<{ title: string; link: string; desc?: string }>): string {
  return (
    '<rss><channel>' +
    items
      .map(
        (x) =>
          `<item><title>${x.title}</title><link>${x.link}</link><description>${x.desc || ''}</description></item>`
      )
      .join('') +
    '</channel></rss>'
  )
}

function deepSeekJson(): string {
  return JSON.stringify({
    results: [
      {
        title: '嘉兴南湖攻略',
        url: 'https://example.com/nanhu',
        snippet: '南湖攻略',
        summary: '南湖是嘉兴的 5A 景区。',
        date: '2026-12-17'
      }
    ]
  })
}

const deepseekConfig = {
  baseURL: 'https://api.deepseek.com/v1',
  apiKey: 'test-key'
}

describe('web provider runtime', () => {
  it('builds the DeepSeek Search API request and maps summaries', async () => {
    expect(deepSeekSearchEndpoint('https://api.deepseek.com/v1')).toBe(
      'https://api.deepseek.com/v1/tools/search'
    )
    expect(deepSeekSearchEndpoint('https://api.deepseek.com')).toBe(
      'https://api.deepseek.com/v1/tools/search'
    )
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fetchImpl = asFetch(async (input, init) => {
      calls.push({ url: String(input), init })
      return new Response(deepSeekJson(), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    })
    const res = await deepSeekSearch({
      query: '嘉兴天气',
      maxResults: 3,
      originalQuestion: '  明天   嘉兴会不会下雨 ',
      credential: { baseURL: 'https://api.deepseek.com/v1', apiKey: 'test-key' },
      fetchImpl
    })
    expect(calls[0].url).toBe('https://api.deepseek.com/v1/tools/search')
    const headers = calls[0].init?.headers as Record<string, string>
    expect(headers.authorization).toBe('Bearer test-key')
    const body = JSON.parse(String(calls[0].init?.body))
    expect(body.query).toBe('嘉兴天气')
    expect(body.count).toBe(3)
    expect(body.need_content).toBe(false)
    expect(body.ori_question).toBe('明天 嘉兴会不会下雨')
    expect(res.provider).toBe('deepseek-search-api')
    expect(res.sources[0]).toMatchObject({
      title: '嘉兴南湖攻略',
      url: 'https://example.com/nanhu',
      summary: '南湖是嘉兴的 5A 景区。',
      publishedAt: '2026-12-17'
    })
  })

  it('builds the DeepSeek Fetch API request and maps content', async () => {
    expect(deepSeekFetchEndpoint('https://api.deepseek.com/v1')).toBe(
      'https://api.deepseek.com/v1/tools/fetch'
    )
    expect(deepSeekFetchEndpoint('https://api.deepseek.com')).toBe(
      'https://api.deepseek.com/v1/tools/fetch'
    )
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fetchImpl = asFetch(async (input, init) => {
      calls.push({ url: String(input), init })
      return new Response(
        JSON.stringify({ title: '示例文章', content: '# 示例文章\n\n正文内容' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    })
    const res = await deepSeekFetch({
      url: 'https://example.com/article',
      credential: deepseekConfig,
      fetchImpl
    })
    expect(calls[0].url).toBe('https://api.deepseek.com/v1/tools/fetch')
    const headers = calls[0].init?.headers as Record<string, string>
    expect(headers.authorization).toBe('Bearer test-key')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      url: 'https://example.com/article'
    })
    expect(res).toEqual({ title: '示例文章', markdown: '# 示例文章\n\n正文内容' })
  })

  it('prefers DeepSeek Fetch API for web_fetch and falls back to direct fetch', async () => {
    const seen: string[] = []
    const fetchImpl = asFetch(async (input) => {
      const url = String(input)
      seen.push(url)
      if (url.includes('api.deepseek.com/v1/tools/fetch')) {
        return new Response(JSON.stringify({ title: '示例文章', content: 'DeepSeek 正文' }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      }
      throw new Error('unexpected fetch: ' + url)
    })
    const runtime = createWebRuntime({
      getSearchProviderConfig: () => deepseekConfig,
      fetchImpl
    })
    const res = await runtime.fetch({ url: 'https://example.com/a' })
    expect(res.statusCode).toBe(200)
    expect(res.usedDeepSeek).toBe(true)
    expect(res.title).toBe('示例文章')
    expect(res.markdown).toContain('DeepSeek 正文')
    expect(seen).toEqual(['https://api.deepseek.com/v1/tools/fetch'])

    const fallbackSeen: string[] = []
    const fallbackFetch = asFetch(async (input) => {
      const url = String(input)
      fallbackSeen.push(url)
      if (url.includes('api.deepseek.com/v1/tools/fetch')) {
        return new Response('denied', { status: 401 })
      }
      if (url === 'https://example.com/b') {
        return new Response('<h1>直连正文</h1>', {
          status: 200,
          headers: { 'content-type': 'text/html' }
        })
      }
      throw new Error('unexpected fetch: ' + url)
    })
    const fallback = createWebRuntime({
      getSearchProviderConfig: () => deepseekConfig,
      fetchImpl: fallbackFetch
    })
    const fallbackRes = await fallback.fetch({ url: 'https://example.com/b' })
    expect(fallbackRes.markdown).toContain('直连正文')
    expect(fallbackRes.usedDeepSeek).toBe(true)
    expect(fallbackSeen).toContain('https://api.deepseek.com/v1/tools/fetch')
    expect(fallbackSeen).toContain('https://example.com/b')
  })

  it('uses the configured DeepSeek Search API before Bing', async () => {
    const seen: string[] = []
    const fetchImpl = asFetch(async (input) => {
      const url = String(input)
      seen.push(url)
      if (url.includes('api.deepseek.com/v1/tools/search')) {
        return new Response(deepSeekJson(), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      }
      throw new Error('unexpected fetch: ' + url)
    })
    const runtime = createWebRuntime({
      getSearchProviderConfig: () => deepseekConfig,
      fetchImpl
    })
    const res = await runtime.searchMany({ queries: ['嘉兴南湖旅游攻略'] })
    expect(res.providers).toEqual(['deepseek-search-api'])
    expect(res.usedDeepSeek).toBe(true)
    expect(res.sources[0].summary).toContain('5A')
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBe('https://api.deepseek.com/v1/tools/search')
  })

  it('reuses the same query result within the cache window', async () => {
    let calls = 0
    const fetchImpl = asFetch(async () => {
      calls++
      return new Response(deepSeekJson(), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    })
    const runtime = createWebRuntime({
      getSearchProviderConfig: () => deepseekConfig,
      fetchImpl,
      searchCacheTtlMs: 60_000
    })
    const first = await runtime.searchMany({ queries: ['嘉兴南湖旅游攻略'] })
    const second = await runtime.searchMany({ queries: ['嘉兴 南湖 旅游攻略'] })
    expect(calls).toBe(1)
    expect(first.usedDeepSeek).toBe(true)
    expect(second.usedDeepSeek).toBe(false)
    expect(second.sources[0].url).toBe(first.sources[0].url)
  })

  it('falls back to Bing when DeepSeek Search API fails', async () => {
    const seen: string[] = []
    const logs: string[] = []
    const fetchImpl = asFetch(async (input) => {
      const url = String(input)
      seen.push(url)
      if (url.includes('api.deepseek.com')) return new Response('denied', { status: 401 })
      if (url.includes('bing.com/search')) {
        return new Response(rss([{ title: '嘉兴旅游攻略', link: 'https://example.com/jx', desc: '嘉兴景点' }]))
      }
      throw new Error('unexpected fetch: ' + url)
    })
    const runtime = createWebRuntime({
      getSearchProviderConfig: () => deepseekConfig,
      fetchImpl,
      log: (msg) => logs.push(msg)
    })
    const res = await runtime.searchMany({ queries: ['嘉兴旅游'] })
    expect(res.sources[0].title).toBe('嘉兴旅游攻略')
    expect(res.providers).toEqual(['bing'])
    expect(res.usedDeepSeek).toBe(true)
    expect(seen.some((u) => u.includes('api.deepseek.com'))).toBe(true)
    expect(seen.some((u) => u.includes('bing.com/search'))).toBe(true)
    expect(logs.some((x) => x.includes('search provider failed'))).toBe(true)
  })

  it('keeps the weather page first even when a search provider is configured', async () => {
    let deepseekCalls = 0
    const fetchImpl = asFetch(async (input) => {
      const url = String(input)
      if (url.includes('api.deepseek.com')) {
        deepseekCalls++
        throw new Error('search provider should not be used first')
      }
      if (url.includes('bing.com/search')) {
        return new Response(
          rss([
            {
              title: '浙江嘉兴天气预报',
              link: 'https://www.weather.com.cn/weather/101210301.shtml',
              desc: '嘉兴天气预报'
            }
          ])
        )
      }
      if (url.includes('weather.com.cn/weather/101210301.shtml')) {
        return new Response(
          '<ul class="t clearfix"><li><h1>18日（明天）</h1>' +
            '<p class="wea">中雨转小雨</p><p class="tem"><span>7℃</span>/<i>4℃</i></p></li></ul>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
        )
      }
      throw new Error('unexpected fetch: ' + url)
    })
    const runtime = createWebRuntime({
      getSearchProviderConfig: () => deepseekConfig,
      fetchImpl
    })
    const res = await runtime.searchMany({ queries: ['明天浙江嘉兴的天气怎么样'] })
    expect(res.providers).toEqual(['bing'])
    expect(res.usedDeepSeek).toBe(false)
    expect(res.sources[0].summary).toContain('18日（明天）')
    expect(deepseekCalls).toBe(0)
  })

  it('dedupes queries and merges duplicate source URLs', async () => {
    let bingCalls = 0
    const fetchImpl = asFetch(async (input) => {
      const url = String(input)
      if (url.includes('bing.com/search')) {
        bingCalls++
        return new Response(
          rss([{ title: '嘉兴旅游攻略', link: 'https://example.com/same', desc: '嘉兴景点和旅游' }])
        )
      }
      throw new Error('unexpected fetch: ' + url)
    })
    const runtime = createWebRuntime({ fetchImpl })
    const res = await runtime.searchMany({ queries: ['嘉兴旅游', '嘉兴旅游', '嘉兴景点'] })
    expect(res.sources).toHaveLength(1)
    expect(res.usedDeepSeek).toBe(false)
    expect(bingCalls).toBe(2)
  })

  it('fetches HTML as Markdown and drops script/style/hidden content', async () => {
    const fetchImpl = asFetch(async () =>
      new Response(
        '<html><head><title>示例页面</title><style>.x{color:red}</style></head><body>' +
          '<script>alert(1)</script><div style="display:none">隐藏内容</div>' +
          '<h1>标题</h1><p>正文 <a href="https://example.com/x">链接</a></p></body></html>',
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
      )
    )
    const res = await fetchPage('https://example.com/a', { fetchImpl })
    expect(res.statusCode).toBe(200)
    expect(res.title).toBe('示例页面')
    expect(res.markdown).toContain('标题')
    expect(res.markdown).toContain('正文')
    expect(res.markdown).toContain('https://example.com/x')
    expect(res.markdown).not.toContain('alert(1)')
    expect(res.markdown).not.toContain('隐藏内容')
  })

  it('prepends the parsed forecast when fetching a weather page', async () => {
    const fetchImpl = asFetch(async () =>
      new Response(
        '<html><head><title>嘉兴天气预报</title></head><body>' +
          '<ul class="t clearfix"><li><h1>18日（明天）</h1>' +
          '<p class="wea">中雨转小雨</p>' +
          '<p class="tem"><span>7℃</span>/<i>4℃</i></p>' +
          '<p class="win"><em><span title="东北风"></span></em><i>&lt;3级</i></p></li></ul>' +
          '</body></html>',
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
      )
    )
    const res = await fetchPage('https://www.weather.com.cn/weather/101210301.shtml', { fetchImpl })
    expect(res.markdown.startsWith('【天气预报】')).toBe(true)
    expect(res.forecast).toContain('【天气预报】')
    expect(res.forecast).toContain('18日（明天） 中雨转小雨 7℃ / 4℃')
    expect(res.markdown).toContain('18日（明天） 中雨转小雨 7℃ / 4℃ 风：东北风 <3级')
    expect(res.markdown).not.toContain('_4℃_')
  })

  it('blocks cross-origin redirects instead of following them automatically', async () => {
    const fetchImpl = asFetch(async (input) => {
      if (String(input).includes('example.com')) {
        return new Response('', {
          status: 302,
          headers: { location: 'https://other.example/x' }
        })
      }
      throw new Error('must not follow')
    })
    await expect(fetchPage('https://example.com/a', { fetchImpl })).rejects.toThrow('跨域重定向')
  })

  it('exposes web_fetch as a read-only built-in tool', async () => {
    const fetchImpl = asFetch(async () =>
      new Response('<h1>标题</h1><p>正文</p>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' }
      })
    )
    const runtime = createWebRuntime({ fetchImpl })
    const tools = webTools(runtime)
    const fetchTool = tools.find((t) => t.name === 'web_fetch')!
    expect(resolveToolRisk(fetchTool)).toBe('green')
    const res = await fetchTool.execute({}, { url: 'https://example.com' })
    expect(res.ok).toBe(true)
    expect(res.text).toContain('【网页正文】')
    expect(res.text).toContain('正文')

    const builtin = createBuiltinTools({ web: runtime })
    expect(builtin.some((t) => t.name === 'web_fetch')).toBe(true)
  })

  it('reports web_search and web_fetch tool calls to the caller', async () => {
    const calls: string[] = []
    const runtime = {
      searchMany: async () => ({
        sources: [{ title: '示例', url: 'https://example.com', snippet: '摘要' }],
        providers: ['fake'],
        failures: [],
        truncated: false
      }),
      fetch: async () => ({
        url: 'https://example.com',
        finalUrl: 'https://example.com',
        statusCode: 200,
        contentType: 'text/html',
        title: '示例',
        markdown: '正文',
        truncated: false
      })
    } as any
    const tools = createBuiltinTools({
      web: runtime,
      onWebToolCall: (name) => calls.push(name)
    })
    await tools.find((t) => t.name === 'web_search')!.execute({}, { query: '测试' })
    await tools.find((t) => t.name === 'web_fetch')!.execute({}, { url: 'https://example.com' })
    expect(calls).toEqual(['web_search', 'web_fetch'])
  })

  it('formats web_search sources from the DeepSeek search provider', async () => {
    const fetchImpl = asFetch(async () =>
      new Response(deepSeekJson(), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    )
    const runtime = createWebRuntime({ getSearchProviderConfig: () => deepseekConfig, fetchImpl })
    const tool = webTools(runtime).find((t) => t.name === 'web_search')!
    const res = await tool.execute({ originalQuestion: '嘉兴南湖旅游攻略' }, { query: '嘉兴南湖旅游攻略' })
    expect(res.ok).toBe(true)
    expect(res.text).toContain('搜索服务：deepseek-search-api')
    expect(res.text).toContain('嘉兴南湖攻略')
    expect(res.text).toContain('https://example.com/nanhu')
    expect(res.text).toContain('南湖是嘉兴的 5A 景区。')
  })
})
