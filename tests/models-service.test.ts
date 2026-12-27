import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8')
  }
}))

let tmpDir = ''
let oldDataDir: string | undefined
let svc: {
  readConfig: () => any
  publicConfig: () => any
  getRunnableChain: () => Array<{ id: string; apiKey: string; label: string }>
  getRunnableVisionChain: () => Array<{ id: string; apiKey: string; label: string }>
  getSearchProviderConfig: () => { baseURL: string; apiKey: string } | null
  getWebToolsEnabled: () => boolean
  getModelEnabled: () => boolean
  getModelBudget: (route?: string) => {
    inputTokens: number
    outputTokens: number
    maxPromptChars: number
    contextTokens: number
    maxOutputTokens: number
  }
  setRouting: (patch: Record<string, string>) => { ok: boolean; error?: string }
  setPreferCloud: (v: boolean) => { ok: boolean; error?: string }
  setModelEnabled: (v: boolean) => { ok: boolean; error?: string }
  setWebSearchEnabled: (v: boolean) => { ok: boolean; enabled?: boolean; error?: string }
  setWebSearchProvider: (id: string) => { ok: boolean; providerId?: string; error?: string }
  getEmbeddingRuntimeConfig: () => {
    enabled?: boolean
    modelEnabled?: boolean
    preferCloud?: boolean
    active: string
    online: {
      providerId: string
      baseURL: string
      apiKey: string
      model: string
      error: string
      configured: boolean
      transport?: string
    }
    local: {
      providerId?: string
      baseURL: string
      model: string
      error: string
      configured: boolean
      transport?: string
    }
  }
  setEmbedding: (patch: Record<string, unknown>) => { ok: boolean; error?: string; embedding?: any }
  setModelLimits: (patch: Record<string, unknown>) => { ok: boolean; error?: string }
  saveProvider: (form: Record<string, unknown>) => { ok: boolean; id?: string; error?: string }
  deleteProvider: (id: string) => { ok: boolean; error?: string }
  listModels: (form: Record<string, unknown>, apiKey?: string) => Promise<{ ok: boolean; models?: string[]; error?: string }>
  listEmbeddingModels: (target?: {
    source: 'online' | 'local'
    providerId: string
  }) => Promise<{
    ok: boolean
    local?: { baseURL: string; models: string[]; error?: string }
    online?: { providers: Array<{ id: string; name: string; models: string[]; error?: string }> }
  }>
}

beforeAll(async () => {
  const root = path.join(process.cwd(), '.tmp')
  fs.mkdirSync(root, { recursive: true })
  tmpDir = fs.mkdtempSync(path.join(root, 'models-service-test-'))
  oldDataDir = process.env.WANGJIULING_DATA_DIR
  process.env.WANGJIULING_DATA_DIR = tmpDir
  fs.writeFileSync(
    path.join(tmpDir, 'models.json'),
    JSON.stringify(
      {
        models: [
          {
            id: 'deepseek',
            name: 'DeepSeek',
            provider: 'openai-compatible',
            baseURL: 'https://api.deepseek.com/v1',
            model: 'deepseek-flash',
            reasoning: 'low',
            keyPlain: 'old-cloud-key',
            keyTail: 'key'
          },
          {
            id: 'ollama',
            name: '本地 Ollama',
            provider: 'openai-compatible',
            baseURL: 'http://127.0.0.1:11434/v1',
            model: 'qwen2.5:7b',
            reasoning: 'off'
          }
        ],
        modelEnabled: true,
        preferCloud: true,
        defaultCloudId: 'deepseek',
        defaultLocalId: 'ollama'
      },
      null,
      2
    )
  )
  vi.resetModules()
  const mod = await import('../app/features/models-service.mjs')
  svc = mod.createModelsService({ log: () => {} })
})

afterAll(() => {
  if (oldDataDir === undefined) delete process.env.WANGJIULING_DATA_DIR
  else process.env.WANGJIULING_DATA_DIR = oldDataDir
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('models service integration', () => {
  it('reads and migrates old config, including key references', () => {
    const cfg = svc.readConfig()
    expect(cfg.version).toBe(2)
    expect(cfg.providers.map((p: { id: string }) => p.id)).toEqual(['deepseek', 'ollama'])
    expect(svc.getModelEnabled()).toBe(true)
    expect(cfg.limits).toEqual({ inputTokens: 16384, outputTokens: 8192 })
    expect(svc.publicConfig().budget).toMatchObject({ inputTokens: 16384, outputTokens: 8192 })
    const chain = svc.getRunnableChain()
    expect(chain.map((x) => x.id)).toEqual(['deepseek/deepseek-flash', 'ollama/qwen2.5:7b'])
    expect(chain[0].apiKey).toBe('old-cloud-key')
    expect(chain[0].label).toBe('DeepSeek · deepseek-flash')
    expect(chain[1].label).toBe('本地 Ollama · qwen2.5:7b')
  })

  it('saves unified model call limits and rejects invalid values', () => {
    const saved = svc.setModelLimits({ inputTokens: 20000, outputTokens: 6000 })
    expect(saved).toMatchObject({ ok: true, limits: { inputTokens: 20000, outputTokens: 6000 } })
    expect(svc.getModelBudget()).toMatchObject({ inputTokens: 20000, outputTokens: 6000 })
    expect(svc.publicConfig().limits).toEqual({ inputTokens: 20000, outputTokens: 6000 })
    const onDisk = JSON.parse(fs.readFileSync(path.join(tmpDir, 'models.json'), 'utf8'))
    expect(onDisk.limits).toEqual({ inputTokens: 20000, outputTokens: 6000 })

    expect(svc.setModelLimits({ inputTokens: 0 }).ok).toBe(false)
    expect(svc.setModelLimits({ outputTokens: 0 }).ok).toBe(false)
    expect(svc.getModelBudget()).toMatchObject({ inputTokens: 20000, outputTokens: 6000 })

    expect(svc.setModelLimits({ inputTokens: 16384, outputTokens: 8192 }).ok).toBe(true)
  })

  it('toggles web search tools and reports persisted call counts', async () => {
    expect(svc.publicConfig().webSearch).toMatchObject({
      enabled: true,
      provider: 'deepseek',
      providerId: '',
      providers: [{ id: 'deepseek', name: 'DeepSeek', keyTail: 'key' }],
      usage: { webSearch: 0, webFetch: 0 }
    })
    expect(svc.getWebToolsEnabled()).toBe(true)
    expect(svc.getSearchProviderConfig()).toBeNull()
    expect(svc.setWebSearchProvider('ollama').ok).toBe(false)
    expect(svc.setWebSearchProvider('deepseek')).toMatchObject({
      ok: true,
      providerId: 'deepseek'
    })
    expect(svc.getWebToolsEnabled()).toBe(true)
    expect(svc.setWebSearchEnabled(false)).toMatchObject({ ok: true, enabled: false })
    expect(svc.getWebToolsEnabled()).toBe(false)
    expect(svc.publicConfig().webSearch.enabled).toBe(false)

    const usage = await import('../app/features/web-usage.mjs')
    usage.recordWebToolCall('web_search')
    usage.recordWebToolCall('web_search')
    usage.recordWebToolCall('web_fetch')
    expect(svc.publicConfig().webSearch.usage).toEqual({ webSearch: 2, webFetch: 1 })
    expect(JSON.parse(fs.readFileSync(path.join(tmpDir, 'web-tool-usage.json'), 'utf8'))).toEqual({
      webSearch: 2,
      webFetch: 1
    })

    expect(svc.setWebSearchEnabled(true)).toMatchObject({ ok: true, enabled: true })
    expect(svc.getWebToolsEnabled()).toBe(true)
    expect(svc.publicConfig().webSearch.enabled).toBe(true)
    expect(svc.publicConfig().webSearch.providerId).toBe('deepseek')
  })

  it('creates providers, routes, switches fallback and preserves keys on edit', () => {
    const created = svc.saveProvider({
      mode: 'create',
      id: 'openai',
      name: 'OpenAI',
      protocol: 'openai-completions',
      baseURL: 'https://api.openai.com/v1',
      apiKey: 'new-cloud-key',
      models: [
        { model: 'gpt-test', name: 'GPT Test' },
        {
          model: 'gpt-vision',
          name: 'GPT Vision',
          inputTypes: ['text', 'image'],
          contextWindow: 8000,
          maxOutputTokens: 1000
        }
      ]
    })
    expect(created).toMatchObject({ ok: true, id: 'openai' })
    const saved = JSON.parse(fs.readFileSync(path.join(tmpDir, 'models.json'), 'utf8'))
    expect(saved.version).toBe(2)
    expect(saved.providers.find((p: { id: string }) => p.id === 'openai').keyPlain).toBe('new-cloud-key')
    expect(saved.models.some((m: { id: string }) => m.id === 'openai/gpt-test')).toBe(true)
    expect(saved.models.some((m: { id: string }) => m.id === 'openai/gpt-vision')).toBe(true)

    const duplicate = svc.saveProvider({
      mode: 'create',
      id: 'openai',
      name: 'Duplicate',
      protocol: 'openai-completions',
      baseURL: 'https://api.openai.com/v1',
      models: [{ model: 'x' }]
    })
    expect(duplicate.ok).toBe(false)
    expect(duplicate.error).toContain('已存在')

    expect(svc.setRouting({ online: 'openai/gpt-test' }).ok).toBe(true)
    expect(svc.publicConfig().routing.online).toBe('openai/gpt-test')
    expect(svc.getRunnableChain().map((x) => x.id)).toEqual(['openai/gpt-test', 'ollama/qwen2.5:7b'])
    expect(svc.setRouting({ visionOnline: 'openai/gpt-vision' }).ok).toBe(true)
    expect(svc.setRouting({ visionLocal: 'openai/gpt-vision' }).ok).toBe(true)
    expect(svc.publicConfig().routing.visionOnline).toBe('openai/gpt-vision')
    expect(svc.publicConfig().routing.visionLocal).toBe('openai/gpt-vision')
    expect(svc.publicConfig().routes.vision).toEqual(['openai/gpt-vision'])
    expect(svc.getRunnableVisionChain().map((x) => x.id)).toEqual(['openai/gpt-vision'])
    expect(svc.getModelBudget('vision')).toMatchObject({
      inputTokens: 6936,
      outputTokens: 1000,
      contextTokens: 8000,
      maxOutputTokens: 1000
    })
    expect(svc.getModelBudget().inputTokens).toBe(16384)
    expect(svc.setRouting({ visionOnline: 'openai/gpt-test' }).ok).toBe(false)
    expect(svc.setRouting({ visionLocal: 'openai/gpt-test' }).ok).toBe(false)
    expect(svc.setWebSearchProvider('deepseek')).toMatchObject({
      ok: true,
      providerId: 'deepseek'
    })
    expect(svc.getSearchProviderConfig()).toMatchObject({
      baseURL: 'https://api.deepseek.com/v1',
      apiKey: 'old-cloud-key'
    })

    expect(svc.setPreferCloud(false).ok).toBe(true)
    expect(svc.getRunnableChain().map((x) => x.id)).toEqual(['ollama/qwen2.5:7b'])
    expect(svc.setModelEnabled(false).ok).toBe(true)
    expect(svc.getRunnableChain()).toEqual([])
    expect(svc.setModelEnabled(true).ok).toBe(true)
    expect(svc.setPreferCloud(true).ok).toBe(true)

    const edited = svc.saveProvider({
      mode: 'edit',
      id: 'openai',
      name: 'OpenAI 2',
      protocol: 'openai-completions',
      baseURL: 'https://api.openai.com/v1',
      models: [{ id: 'openai/gpt-test', model: 'gpt-test', name: 'GPT Test 2' }]
    })
    expect(edited.ok).toBe(true)
    const pub = svc.publicConfig()
    const provider = pub.providers.find((p: { id: string }) => p.id === 'openai')
    expect(provider).toMatchObject({ name: 'OpenAI 2', hasKey: true })
    expect(pub.models.find((m: { id: string }) => m.id === 'openai/gpt-test')?.name).toBe('GPT Test 2')
  })

  it('fetches available models with the saved provider key', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: [{ id: 'gpt-a' }, { id: 'gpt-b' }] })
    }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const result = await svc.listModels(
        {
          id: 'openai',
          baseURL: 'https://api.openai.com/v1',
          protocol: 'openai-completions'
        },
        ''
      )
      expect(result).toEqual({ ok: true, models: ['gpt-a', 'gpt-b'] })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }]
      expect(url).toBe('https://api.openai.com/v1/models')
      expect(init.headers.Authorization).toBe('Bearer new-cloud-key')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('lists local embedding models and discoverable online embedding models', async () => {
    const response = (data: unknown) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(data)
    })
    const fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
      if (url === 'http://127.0.0.1:11434/api/tags') {
        return response({ models: [{ name: 'bge-m3:latest' }, { name: 'qwen2.5:7b' }] })
      }
      if (url === 'http://127.0.0.1:11434/api/show') {
        const name = JSON.parse(String(init?.body || '{}')).name
        return response({
          capabilities: String(name).startsWith('bge') ? ['embedding'] : ['completion', 'tools']
        })
      }
      if (url === 'https://api.deepseek.com/v1/models') {
        return response({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-embedding' }] })
      }
      if (url === 'https://api.openai.com/v1/models') {
        return response({
          data: [
            { id: 'gpt-test' },
            { id: 'text-embedding-3-small' },
            { id: 'bge-reranker-v2-m3' }
          ]
        })
      }
      throw new Error(`unexpected URL ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      const result = await svc.listEmbeddingModels()
      expect(result).toEqual({
        ok: true,
        local: { baseURL: 'http://127.0.0.1:11434', models: ['bge-m3'], error: '' },
        online: {
          providers: [
            { id: 'deepseek', name: 'DeepSeek', models: ['deepseek-embedding'] },
            { id: 'openai', name: 'OpenAI 2', models: ['text-embedding-3-small'] }
          ]
        }
      })
      const onlineOnly = await svc.listEmbeddingModels({
        source: 'online',
        providerId: 'openai'
      })
      expect(onlineOnly).toEqual({
        ok: true,
        local: { baseURL: '', models: [], error: '' },
        online: {
          providers: [
            { id: 'openai', name: 'OpenAI 2', models: ['text-embedding-3-small'] }
          ]
        }
      })
      const localOnly = await svc.listEmbeddingModels({
        source: 'local',
        providerId: 'ollama'
      })
      expect(localOnly).toEqual({
        ok: true,
        local: { baseURL: 'http://127.0.0.1:11434', models: ['bge-m3'], error: '' },
        online: { providers: [] }
      })
      const onlineOllama = await svc.listEmbeddingModels({
        source: 'online',
        providerId: 'ollama'
      })
      expect(onlineOllama).toEqual({
        ok: true,
        local: { baseURL: '', models: [], error: '' },
        online: {
          providers: [{ id: 'ollama', name: '本地 Ollama', models: ['bge-m3'] }]
        }
      })
      const localOpenAI = await svc.listEmbeddingModels({
        source: 'local',
        providerId: 'openai'
      })
      expect(localOpenAI).toEqual({
        ok: true,
        local: {
          baseURL: 'https://api.openai.com/v1',
          models: ['text-embedding-3-small'],
          error: ''
        },
        online: { providers: [] }
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('deletes providers and clears invalid selections', () => {
    const removed = svc.deleteProvider('openai')
    expect(removed.ok).toBe(true)
    const pub = svc.publicConfig()
    expect(pub.providers.some((p: { id: string }) => p.id === 'openai')).toBe(false)
    expect(pub.models.some((m: { id: string }) => m.id === 'openai/gpt-test')).toBe(false)
    expect(pub.routing.online).toBe('')
    expect(pub.routing.visionOnline).toBe('')
    expect(pub.routing.visionLocal).toBe('')
  })

  it('saves optional embedding slots and reports the runtime selection', () => {
    expect(svc.publicConfig().embedding).toMatchObject({
      active: 'off',
      online: { providerId: '', model: '' },
      local: { model: '' }
    })
    expect(
      svc.setEmbedding({ online: { providerId: 'deepseek', model: '' } }).ok
    ).toBe(true)
    expect(
      svc.setEmbedding({ online: { providerId: '', model: 'embed-test' } }).ok
    ).toBe(false)
    expect(
      svc.setEmbedding({ online: { providerId: 'ollama', model: 'embed-test' } }).ok
    ).toBe(true)
    expect(svc.getEmbeddingRuntimeConfig().online).toMatchObject({
      providerId: 'ollama',
      transport: 'ollama',
      configured: true
    })
    expect(
      svc.setEmbedding({ local: { providerId: 'missing-local', model: 'bge-m3' } }).ok
    ).toBe(false)

    const saved = svc.setEmbedding({
      online: { providerId: 'deepseek', model: 'text-embedding-test' },
      local: { providerId: 'ollama', model: 'bge-m3' },
      customModels: ['custom-a', ' custom-a ', 'custom-b']
    })
    expect(saved.ok).toBe(true)
    const runtime = svc.getEmbeddingRuntimeConfig()
    expect(runtime.active).toBe('online')
    expect(runtime.online).toMatchObject({
      providerId: 'deepseek',
      baseURL: 'https://api.deepseek.com/v1',
      apiKey: 'old-cloud-key',
      model: 'text-embedding-test'
    })
    expect(runtime.local.baseURL).toContain('11434')
    expect(runtime.local.model).toBe('bge-m3')
    expect(runtime.local.providerId).toBe('ollama')
    expect(runtime.local.transport).toBe('ollama')
    const pub = svc.publicConfig().embedding
    expect(pub.providers).toEqual([
      { id: 'deepseek', name: 'DeepSeek', keyTail: 'key', hasKey: true },
      { id: 'ollama', name: '本地 Ollama', keyTail: '', hasKey: false }
    ])
    expect(pub.customModels).toEqual(['custom-a', 'custom-b'])
    expect(JSON.stringify(pub)).not.toContain('old-cloud-key')

    const customOnly = svc.setEmbedding({ customModels: ['custom-c', 'custom-c'] })
    expect(customOnly.ok).toBe(true)
    expect(svc.getEmbeddingRuntimeConfig().online.model).toBe('text-embedding-test')
    expect(svc.publicConfig().embedding.customModels).toEqual(['custom-c'])

    const remoteLocal = svc.setEmbedding({
      local: { providerId: 'deepseek', model: 'local-embed' }
    })
    expect(remoteLocal.ok).toBe(true)
    expect(svc.getEmbeddingRuntimeConfig().local).toMatchObject({
      providerId: 'deepseek',
      transport: 'openai',
      model: 'local-embed'
    })

    expect(svc.setPreferCloud(false).ok).toBe(true)
    expect(svc.getEmbeddingRuntimeConfig().active).toBe('local')
    expect(svc.setPreferCloud(true).ok).toBe(true)
    expect(svc.setEmbedding({ online: { providerId: '', model: '' }, local: { model: '' } }).ok).toBe(true)
    expect(svc.getEmbeddingRuntimeConfig().active).toBe('off')
  })
})
