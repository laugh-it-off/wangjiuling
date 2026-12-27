/** 网页搜索/抓取的公共类型：工具层只认这里，具体找谁搜、怎么抓由 provider 决定。 */

export interface WebSource {
  title?: string
  url: string
  snippet?: string
  summary?: string
  publishedAt?: string
}

export interface DeepSeekSearchConfig {
  providerId?: string
  baseURL: string
  apiKey: string
}

export interface WebSearchResult {
  provider: string
  sources: WebSource[]
  truncated?: boolean
  /** 本次操作是否实际发起了 DeepSeek Search 请求。 */
  usedDeepSeek?: boolean
}

export interface WebSearchManyResult {
  sources: WebSource[]
  providers: string[]
  failures: string[]
  truncated: boolean
  /** 本次 web_search 是否实际发起过 DeepSeek Search 请求。 */
  usedDeepSeek?: boolean
}

export interface WebFetchResult {
  url: string
  finalUrl: string
  statusCode: number
  contentType: string
  title?: string
  markdown: string
  /** 如果是天气页面，这里给出解析好的【天气预报】块，供聊天预取只注入这部分。 */
  forecast?: string
  truncated: boolean
  /** 本次 web_fetch 是否实际发起过 DeepSeek Fetch 请求。 */
  usedDeepSeek?: boolean
}

export interface WebRuntime {
  searchMany(request: {
    queries: string[]
    maxResults?: number
    originalQuestion?: string
    signal?: AbortSignal
  }): Promise<WebSearchManyResult>
  fetch(request: { url: string; signal?: AbortSignal }): Promise<WebFetchResult>
}
