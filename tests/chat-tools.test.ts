import { describe, expect, it } from 'vitest'

function fakeWeb() {
  return {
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
  }
}

describe('聊天工具目录', () => {
  it('schema、允许名单和执行入口来自同一份工具目录', async () => {
    const { createChatToolCatalog } = await import('../app/features/chat-tools.mjs')
    const catalog = await createChatToolCatalog({ web: fakeWeb() })
    expect(catalog.names.slice().sort()).toEqual(['web_fetch', 'web_search'])
    expect(catalog.schemas.map((s: any) => s.function.name).sort()).toEqual(['web_fetch', 'web_search'])
    expect(catalog.allows('web_search')).toBe(true)
    expect(catalog.allows('http_request')).toBe(false)
    expect(catalog.allows('knowledge_search')).toBe(false)

    const denied = await catalog.execute('http_request', {}, { url: 'https://example.com' })
    expect(denied.ok).toBe(false)
    expect(denied.error).toContain('聊天里不支持的工具')
  })

  it('通过统一入口执行只读抓取', async () => {
    const { createChatToolCatalog } = await import('../app/features/chat-tools.mjs')
    const catalog = await createChatToolCatalog({ web: fakeWeb() })
    const result = await catalog.execute(
      'web_fetch',
      { log: () => {}, originalQuestion: '示例' },
      { url: 'https://example.com' }
    )
    expect(result.ok).toBe(true)
    expect(result.text).toContain('正文')
  })
})
