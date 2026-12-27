import { describe, expect, it, vi } from 'vitest'
import { createEmbeddingProvider } from '../app/features/embedding-provider.mjs'

describe('embedding provider', () => {
  it('does not build a provider when embedding is off or the model switch is closed', () => {
    expect(createEmbeddingProvider(null).provider).toBeNull()
    expect(
      createEmbeddingProvider({
        modelEnabled: false,
        active: 'online',
        online: { baseURL: 'https://a/v1', apiKey: 'k', model: 'm', error: '' },
        local: { baseURL: 'http://127.0.0.1:11434', model: 'm', error: '' }
      }).provider
    ).toBeNull()
    expect(
      createEmbeddingProvider({
        modelEnabled: true,
        active: 'online',
        online: { baseURL: '', apiKey: '', model: '', error: '缺少 API 密钥' },
        local: { baseURL: '', model: '', error: '' }
      })
    ).toEqual({ provider: null, error: '缺少 API 密钥' })
  })

  it('calls the OpenAI-compatible /embeddings endpoint', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: [{ index: 0, embedding: [1, 2, 3] }] })
    }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const { provider, error } = createEmbeddingProvider({
        modelEnabled: true,
        active: 'online',
        online: {
          providerId: 'p',
          baseURL: 'https://api.example.com/v1/',
          apiKey: 'test-key',
          model: 'embed-test',
          error: ''
        },
        local: { baseURL: 'http://127.0.0.1:11434', model: '', error: '' }
      })
      expect(error).toBe('')
      expect(provider).toBeTruthy()
      expect(provider.maxBatchSize).toBe(10)
      await expect(provider.embed(['hello'])).resolves.toEqual([[1, 2, 3]])
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect(url).toBe('https://api.example.com/v1/embeddings')
      expect(init.headers).toMatchObject({ Authorization: 'Bearer test-key' })
      expect(JSON.parse(String(init.body))).toEqual({ model: 'embed-test', input: ['hello'] })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('calls Ollama /api/embed after normalizing the provider base URL', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ embeddings: [[4, 5]] })
    }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const { provider } = createEmbeddingProvider({
        modelEnabled: true,
        active: 'local',
        online: { providerId: '', baseURL: '', apiKey: '', model: '', error: '' },
        local: { baseURL: 'http://127.0.0.1:11434/v1', model: 'bge-m3', error: '' }
      })
      expect(provider.modelKey).toContain('local:bge-m3')
      expect(provider.maxBatchSize).toBe(32)
      await expect(provider.embed(['你好'])).resolves.toEqual([[4, 5]])
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect(url).toBe('http://127.0.0.1:11434/api/embed')
      expect(JSON.parse(String(init.body))).toEqual({ model: 'bge-m3', input: ['你好'] })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('uses model-specific online batch limits', () => {
    const batchOf = (model: string) =>
      createEmbeddingProvider({
        modelEnabled: true,
        active: 'online',
        online: {
          providerId: 'p',
          baseURL: 'https://a/v1',
          apiKey: 'k',
          model,
          error: ''
        },
        local: { baseURL: '', model: '', error: '' }
      }).provider?.maxBatchSize
    expect(batchOf('qwen3.7-text-embedding')).toBe(20)
    expect(batchOf('qwen3.7-text-embedding-flash')).toBe(20)
    expect(batchOf('text-embedding-v2')).toBe(25)
    expect(batchOf('text-embedding-v4')).toBe(10)
    expect(batchOf('embed-test')).toBe(10)
  })

  it('follows the providers transport instead of the slot name', async () => {
    const calls: Array<[string, RequestInit]> = []
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([String(url), init || {}])
      return String(url).endsWith('/api/embed')
        ? {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ embeddings: [[1]] })
          }
        : {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ data: [{ index: 0, embedding: [2] }] })
          }
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      const onlineOllama = createEmbeddingProvider({
        modelEnabled: true,
        active: 'online',
        online: {
          providerId: 'ollama',
          baseURL: 'http://127.0.0.1:11434/v1',
          apiKey: '',
          model: 'bge-m3',
          transport: 'ollama',
          error: ''
        },
        local: { baseURL: '', model: '', error: '' }
      }).provider
      expect(onlineOllama.modelKey).toContain('local:bge-m3')
      expect(onlineOllama.maxBatchSize).toBe(32)
      await expect(onlineOllama.embed(['x'])).resolves.toEqual([[1]])
      expect(calls[0][0]).toBe('http://127.0.0.1:11434/api/embed')

      const localOpenAI = createEmbeddingProvider({
        modelEnabled: true,
        active: 'local',
        online: { providerId: '', baseURL: '', apiKey: '', model: '', error: '' },
        local: {
          providerId: 'p',
          baseURL: 'https://a/v1',
          apiKey: 'k',
          model: 'qwen3.7-text-embedding',
          transport: 'openai',
          error: ''
        }
      }).provider
      expect(localOpenAI.modelKey).toContain('online:p:qwen3.7-text-embedding')
      expect(localOpenAI.maxBatchSize).toBe(20)
      await expect(localOpenAI.embed(['y'])).resolves.toEqual([[2]])
      expect(calls[1][0]).toBe('https://a/v1/embeddings')
      expect(calls[1][1].headers).toMatchObject({ Authorization: 'Bearer k' })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
