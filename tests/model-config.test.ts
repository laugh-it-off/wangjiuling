import { describe, expect, it } from 'vitest'
import {
  MODEL_PROTOCOLS,
  PROVIDER_PRESETS,
  defaultModelsConfig,
  defaultReasoningLevels,
  getModelChain,
  getVisionChain,
  getSelectedContextTokens,
  normalizeModelsConfig,
  presetForProvider
} from '../app/features/model-config.mjs'

describe('model config migration and routing', () => {
  it('migrates v1 flat models into providers and keeps keys and routing', () => {
    const old = {
      models: [
        {
          id: 'deepseek',
          name: 'DeepSeek',
          provider: 'openai-compatible',
          baseURL: 'https://api.deepseek.com/v1',
          model: 'deepseek-flash',
          reasoning: 'low',
          keyEnc: 'ZmFrZS1rZXk=',
          keyTail: '792f'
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
    }
    const cfg = normalizeModelsConfig(old)
    expect(cfg.version).toBe(2)
    expect(cfg.modelEnabled).toBe(true)
    expect(cfg.preferCloud).toBe(true)
    expect(cfg.providers).toHaveLength(2)
    expect(cfg.providers[0]).toMatchObject({
      id: 'deepseek',
      name: 'DeepSeek',
      protocol: 'openai-completions',
      baseURL: 'https://api.deepseek.com/v1',
      keyEnc: 'ZmFrZS1rZXk=',
      keyTail: '792f'
    })
    expect(cfg.providers[1]).toMatchObject({ id: 'ollama' })
    expect(cfg.models.map((m) => m.model)).toEqual(['deepseek-flash', 'qwen2.5:7b'])
    expect(cfg.models[0]).toMatchObject({
      providerId: 'deepseek',
      reasoning: 'low',
      contextWindow: 1048576,
      maxOutputTokens: 262144,
      inputTypes: ['text']
    })
    expect(cfg.models[1]).toMatchObject({ contextWindow: 0, maxOutputTokens: 0 })
    expect(cfg.limits).toEqual({ inputTokens: 16384, outputTokens: 8192 })
    expect(cfg.routing).toEqual({
      online: 'deepseek/deepseek-flash',
      local: 'ollama/qwen2.5:7b',
      visionOnline: '',
      visionLocal: ''
    })
  })

  it('groups old models that share base URL and key into one provider', () => {
    const old = {
      models: [
        { id: 'deepseek', name: 'DeepSeek', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat', keyEnc: 'x' },
        { id: 'deepseek2', name: 'DeepSeek 2', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-reasoner', keyEnc: 'x' }
      ]
    }
    const cfg = normalizeModelsConfig(old)
    expect(cfg.providers).toHaveLength(1)
    expect(cfg.models.map((m) => `${m.providerId}/${m.model}`)).toEqual([
      'deepseek/deepseek-chat',
      'deepseek/deepseek-reasoner'
    ])
  })

  it('honours the model switch and online preference when building the chain', () => {
    const cfg = normalizeModelsConfig({
      version: 2,
      modelEnabled: true,
      preferCloud: true,
      routing: { online: 'p/m1', local: 'q/m2' },
      providers: [
        { id: 'p', name: 'Cloud', protocol: 'openai-completions', baseURL: 'https://a/v1' },
        { id: 'q', name: 'Local', protocol: 'openai-completions', baseURL: 'http://127.0.0.1:11434/v1' }
      ],
      models: [
        { id: 'p/m1', providerId: 'p', model: 'm1', contextWindow: 128000, maxOutputTokens: 8192 },
        { id: 'q/m2', providerId: 'q', model: 'm2', contextWindow: 4096 }
      ]
    })
    expect(getModelChain(cfg).map((x) => x.model.id)).toEqual(['p/m1', 'q/m2'])
    expect(getSelectedContextTokens(cfg)).toBe(4096)

    const localOnly = normalizeModelsConfig({ ...cfg, preferCloud: false })
    expect(getModelChain(localOnly).map((x) => x.model.id)).toEqual(['q/m2'])
    expect(getSelectedContextTokens(localOnly)).toBe(4096)

    const switchedOff = normalizeModelsConfig({ ...cfg, modelEnabled: false })
    expect(getModelChain(switchedOff)).toEqual([])

    const cleared = normalizeModelsConfig({ ...cfg, routing: { online: '', local: '' } })
    expect(getModelChain(cleared)).toEqual([])
  })

  it('allows any configured model in either slot and clears missing models', () => {
    const cfg = normalizeModelsConfig({
      version: 2,
      modelEnabled: true,
      preferCloud: true,
      routing: { online: 'q/local', local: 'p/cloud' },
      providers: [
        { id: 'p', protocol: 'openai-completions', baseURL: 'https://a/v1' },
        { id: 'q', protocol: 'openai-completions', baseURL: 'http://127.0.0.1:11434/v1' }
      ],
      models: [
        { id: 'p/cloud', providerId: 'p', model: 'cloud' },
        { id: 'q/local', providerId: 'q', model: 'local' }
      ]
    })
    expect(cfg.routing).toEqual({
      online: 'q/local',
      local: 'p/cloud',
      visionOnline: '',
      visionLocal: ''
    })
    expect(getModelChain(cfg).map((x) => x.model.id)).toEqual(['q/local', 'p/cloud'])

    const missing = normalizeModelsConfig({ ...cfg, routing: { online: 'missing', local: 'p/cloud' } })
    expect(missing.routing).toEqual({
      online: '',
      local: 'p/cloud',
      visionOnline: '',
      visionLocal: ''
    })
  })

  it('keeps online/local vision routes only for image models and follows preferCloud', () => {
    const cfg = normalizeModelsConfig({
      version: 2,
      modelEnabled: true,
      preferCloud: true,
      routing: {
        online: 'p/text',
        local: 'q/text',
        visionOnline: 'p/image',
        visionLocal: 'q/image'
      },
      providers: [
        { id: 'p', protocol: 'openai-completions', baseURL: 'https://a/v1' },
        { id: 'q', protocol: 'openai-completions', baseURL: 'http://127.0.0.1:11434/v1' }
      ],
      models: [
        { id: 'p/image', providerId: 'p', model: 'image', inputTypes: ['text', 'image'] },
        { id: 'p/text', providerId: 'p', model: 'text', inputTypes: ['text'] },
        { id: 'q/image', providerId: 'q', model: 'image', inputTypes: ['text', 'image'] },
        { id: 'q/text', providerId: 'q', model: 'text', inputTypes: ['text'] }
      ]
    })
    expect(cfg.routing).toEqual({
      online: 'p/text',
      local: 'q/text',
      visionOnline: 'p/image',
      visionLocal: 'q/image'
    })
    expect(getVisionChain(cfg).map((x) => x.model.id)).toEqual(['p/image', 'q/image'])
    expect(getModelChain(cfg).map((x) => x.model.id)).toEqual(['p/text', 'q/text'])

    const localOnly = normalizeModelsConfig({ ...cfg, preferCloud: false })
    expect(getVisionChain(localOnly).map((x) => x.model.id)).toEqual(['q/image'])

    const notImageOnline = normalizeModelsConfig({
      ...cfg,
      routing: { ...cfg.routing, visionOnline: 'p/text' }
    })
    expect(notImageOnline.routing.visionOnline).toBe('')
    expect(getVisionChain(notImageOnline).map((x) => x.model.id)).toEqual(['q/image'])

    const notImageLocal = normalizeModelsConfig({
      ...cfg,
      routing: { ...cfg.routing, visionLocal: 'q/text' }
    })
    expect(notImageLocal.routing.visionLocal).toBe('')
    expect(getVisionChain(notImageLocal).map((x) => x.model.id)).toEqual(['p/image'])

    const legacy = normalizeModelsConfig({
      ...cfg,
      routing: { online: 'p/text', local: 'q/text', vision: 'p/image' }
    })
    expect(legacy.routing.visionOnline).toBe('p/image')
    expect(legacy.routing.visionLocal).toBe('')

    expect(getVisionChain(normalizeModelsConfig({ ...cfg, modelEnabled: false }))).toEqual([])
  })

  it('normalizes unified call limits without breaking old configs', () => {
    expect(
      normalizeModelsConfig({ version: 2, limits: { inputTokens: 20000, outputTokens: 6000 } }).limits
    ).toEqual({ inputTokens: 20000, outputTokens: 6000 })
    expect(
      normalizeModelsConfig({ version: 2, limits: { inputTokens: 1, outputTokens: 0 } }).limits
    ).toEqual({ inputTokens: 16384, outputTokens: 8192 })
    const defaults = defaultModelsConfig()
    expect(defaults.limits).toEqual({ inputTokens: 16384, outputTokens: 8192 })
  })

  it('handles reasoning levels and capability fields', () => {
    const cfg = normalizeModelsConfig({
      version: 2,
      providers: [{ id: 'p', protocol: 'anthropic-messages', baseURL: 'https://api.anthropic.com' }],
      models: [
        {
          id: 'p/m',
          providerId: 'p',
          model: 'm',
          reasoning: 'high',
          reasoningLevels: [{ level: 'low', apiValue: '1024' }, { level: 'high', apiValue: '4096' }],
          contextWindow: '200000',
          maxOutputTokens: '8192',
          inputTypes: ['text', 'image']
        }
      ]
    })
    const model = cfg.models[0]
    expect(model.reasoning).toBe('high')
    expect(model.reasoningLevels).toEqual([
      { level: 'low', apiValue: '1024' },
      { level: 'high', apiValue: '4096' }
    ])
    expect(model.contextWindow).toBe(200000)
    expect(model.maxOutputTokens).toBe(8192)
    expect(model.inputTypes).toEqual(['text', 'image'])

    const invalid = normalizeModelsConfig({
      version: 2,
      providers: [{ id: 'p', protocol: 'openai-completions', baseURL: 'https://a/v1' }],
      models: [{ id: 'p/m', providerId: 'p', model: 'm', reasoning: 'unknown' }]
    })
    expect(invalid.models[0].reasoning).toBe('off')
    expect(invalid.models[0].reasoningLevels.length).toBeGreaterThan(0)
    expect(invalid.models[0].contextWindow).toBe(1000000)
    expect(invalid.models[0].maxOutputTokens).toBe(128000)
  })

  it('fills preset defaults for capabilities but keeps explicit values', () => {
    const cfg = normalizeModelsConfig({
      version: 2,
      providers: [{ id: 'p', protocol: 'anthropic-messages', baseURL: 'https://api.anthropic.com/' }],
      models: [{ id: 'p/m', providerId: 'p', model: 'm' }]
    })
    expect(cfg.models[0].contextWindow).toBe(1000000)
    expect(cfg.models[0].maxOutputTokens).toBe(128000)

    const explicit = normalizeModelsConfig({
      version: 2,
      providers: [{ id: 'p', protocol: 'anthropic-messages', baseURL: 'https://api.anthropic.com' }],
      models: [{ id: 'p/m', providerId: 'p', model: 'm', contextWindow: 200000, maxOutputTokens: 8192 }]
    })
    expect(explicit.models[0].contextWindow).toBe(200000)
    expect(explicit.models[0].maxOutputTokens).toBe(8192)
  })

  it('keeps a custom endpoint custom and uses fallback capacities', () => {
    const cfg = normalizeModelsConfig({
      version: 2,
      modelEnabled: true,
      preferCloud: true,
      providers: [
        {
          id: 'qwen-token',
          name: 'Qwen Token Plan',
          protocol: 'openai-completions',
          baseURL: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'
        }
      ],
      models: [
        {
          id: 'qwen-token/deepseek-v4.1-flash-1214',
          providerId: 'qwen-token',
          model: 'deepseek-v4.1-flash-1214'
        }
      ]
    })
    expect(presetForProvider(cfg.providers[0])).toBeNull()
    expect(cfg.models[0]).toMatchObject({ contextWindow: 1000000, maxOutputTokens: 128000 })
  })

  it('keeps an intentionally empty provider list without falling back to defaults', () => {
    const cfg = normalizeModelsConfig({ version: 2, providers: [], models: [], routing: {}, modelEnabled: false })
    expect(cfg.providers).toEqual([])
    expect(cfg.models).toEqual([])
  })

  it('normalizes optional embedding slots and clears a missing online provider', () => {
    const cfg = normalizeModelsConfig({
      version: 2,
      providers: [{ id: 'p', protocol: 'openai-completions', baseURL: 'https://a/v1' }],
      models: [],
      embedding: {
        online: { providerId: 'p', model: ' text-embedding-3-small ' },
        local: { providerId: ' ollama ', model: ' bge-m3 ' },
        customModels: [' custom-a ', 'custom-a', '', 'custom-b']
      }
    })
    expect(cfg.embedding).toEqual({
      online: { providerId: 'p', model: 'text-embedding-3-small' },
      local: { providerId: 'ollama', model: 'bge-m3' },
      customModels: ['custom-a', 'custom-b']
    })
    const missing = normalizeModelsConfig({ ...cfg, providers: [] })
    expect(missing.embedding.online).toEqual({ providerId: '', model: '' })
    expect(missing.embedding.local).toEqual({ providerId: 'ollama', model: 'bge-m3' })
    expect(defaultModelsConfig().embedding).toEqual({
      online: { providerId: '', model: '' },
      local: { providerId: '', model: '' },
      customModels: []
    })
  })

  it('exposes protocols, presets and defaults', () => {
    expect(MODEL_PROTOCOLS.map((p) => p.id)).toEqual([
      'openai-completions',
      'openai-responses',
      'anthropic-messages',
      'google-generative-ai'
    ])
    expect(PROVIDER_PRESETS.some((p) => p.id === 'deepseek')).toBe(true)
    expect(PROVIDER_PRESETS.find((p) => p.id === 'deepseek')?.defaults).toEqual({
      contextWindow: 1048576,
      maxOutputTokens: 262144
    })
    expect(defaultReasoningLevels('anthropic-messages')[0].apiValue).toBe('1024')
    const defaults = defaultModelsConfig()
    expect(defaults.version).toBe(2)
    expect(defaults.providers).toEqual([])
    expect(defaults.models).toEqual([])
    expect(defaults.routing).toEqual({ online: '', local: '', visionOnline: '', visionLocal: '' })
  })

  it('starts clean with no configured provider or selected chat model', () => {
    const defaults = defaultModelsConfig()
    expect(defaults.providers).toEqual([])
    expect(defaults.models).toEqual([])
    expect(defaults.routing).toEqual({ online: '', local: '', visionOnline: '', visionLocal: '' })
    expect(defaults.modelEnabled).toBe(false)
    expect(getModelChain(defaults)).toEqual([])
  })
})
