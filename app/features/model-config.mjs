/**
 * 模型配置（v2）：供应商 → 模型；联网/本地/视觉各选一个模型。
 * 纯数据逻辑，不依赖 Electron；读写和密钥加解密在 chat.mjs。
 */

import { DEFAULT_MODEL_LIMITS, normalizeModelLimits } from '../core/model-limits.mjs'

const OPENAI_LEVELS = [
  { level: 'low', apiValue: 'low' },
  { level: 'high', apiValue: 'high' },
  { level: 'max', apiValue: 'max' }
]
const THINKING_BUDGET_LEVELS = [
  { level: 'low', apiValue: '1024' },
  { level: 'high', apiValue: '4096' },
  { level: 'max', apiValue: '8192' }
]

export const MODEL_PROTOCOLS = [
  {
    id: 'openai-completions',
    label: 'OpenAI Chat Completions',
    hint: 'API 地址通常以 /v1 结尾，例如 https://api.deepseek.com/v1',
    defaultReasoningLevels: OPENAI_LEVELS
  },
  {
    id: 'openai-responses',
    label: 'OpenAI Responses',
    hint: 'API 地址通常以 /v1 结尾',
    defaultReasoningLevels: OPENAI_LEVELS
  },
  {
    id: 'anthropic-messages',
    label: 'Anthropic Messages',
    hint: '填官方域名即可，程序会拼 /v1/messages；也可直接填到 /v1',
    defaultReasoningLevels: THINKING_BUDGET_LEVELS
  },
  {
    id: 'google-generative-ai',
    label: 'Google Gemini',
    hint: 'API 地址需包含版本，例如 https://generativelanguage.googleapis.com/v1beta',
    defaultReasoningLevels: THINKING_BUDGET_LEVELS
  }
]

export const PROVIDER_PRESETS = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai-completions',
    baseURL: 'https://api.deepseek.com/v1',
    defaults: { contextWindow: 1048576, maxOutputTokens: 262144 }
  },
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai-completions',
    baseURL: 'https://api.openai.com/v1',
    defaults: { contextWindow: 400000, maxOutputTokens: 128000 }
  },
  {
    id: 'kimi',
    name: 'Kimi / Moonshot',
    protocol: 'openai-completions',
    baseURL: 'https://api.moonshot.cn/v1',
    defaults: { contextWindow: 1048576, maxOutputTokens: 1048576 }
  },
  {
    id: 'qwen',
    name: '通义千问',
    protocol: 'openai-completions',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaults: { contextWindow: 1000000, maxOutputTokens: 65536 }
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    protocol: 'openai-completions',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    defaults: { contextWindow: 1000000, maxOutputTokens: 131072 }
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow',
    protocol: 'openai-completions',
    baseURL: 'https://api.siliconflow.cn/v1',
    defaults: { contextWindow: 128000, maxOutputTokens: 32768 }
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    protocol: 'anthropic-messages',
    baseURL: 'https://api.anthropic.com',
    defaults: { contextWindow: 1000000, maxOutputTokens: 128000 }
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    protocol: 'google-generative-ai',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    defaults: { contextWindow: 1048576, maxOutputTokens: 65536 }
  },
  { id: 'ollama', name: '本地 Ollama', protocol: 'openai-completions', baseURL: 'http://127.0.0.1:11434/v1' },
  { id: 'lmstudio', name: 'LM Studio', protocol: 'openai-completions', baseURL: 'http://127.0.0.1:1234/v1' }
]

export function isDeepSeekProviderBase(provider) {
  try {
    return (
      new URL(String((provider && provider.baseURL) || '')).hostname.toLowerCase() ===
      'api.deepseek.com'
    )
  } catch {
    return false
  }
}

/** 自定义供应商没有匹配到预设时的回退能力，和 DSH 的自定义供应商默认值一致。 */
export const DEFAULT_MODEL_CAPACITIES = { contextWindow: 1000000, maxOutputTokens: 128000 }

export function protocolMeta(id) {
  return MODEL_PROTOCOLS.find((x) => x.id === id) || MODEL_PROTOCOLS[0]
}

export function normalizeProtocol(raw) {
  const s = String(raw || '').trim().toLowerCase()
  if (s === 'openai-compatible' || s === 'openai-completions' || s === 'openai') return 'openai-completions'
  if (s === 'openai-responses' || s === 'responses') return 'openai-responses'
  if (s === 'anthropic-messages' || s === 'anthropic' || s === 'claude') return 'anthropic-messages'
  if (s === 'google-generative-ai' || s === 'gemini' || s === 'google') return 'google-generative-ai'
  return 'openai-completions'
}

function sameBaseURL(a, b) {
  const normalize = (raw) => String(raw || '').trim().replace(/\/+$/, '')
  return normalize(a) === normalize(b)
}

/** 供应商的协议 + API 地址（含预设别名）与某个内置预设一致时，返回该预设。 */
export function presetForProvider(provider) {
  if (!provider) return null
  const protocol = normalizeProtocol(provider.protocol)
  return (
    PROVIDER_PRESETS.find((preset) => {
      if (preset.protocol !== protocol) return false
      if (sameBaseURL(preset.baseURL, provider.baseURL)) return true
      return Array.isArray(preset.aliases) && preset.aliases.some((alias) => sameBaseURL(alias, provider.baseURL))
    }) || null
  )
}

export function defaultReasoningLevels(protocol) {
  return protocolMeta(normalizeProtocol(protocol)).defaultReasoningLevels.map((x) => ({ ...x }))
}

export function isLocalBaseURL(raw) {
  const s = String(raw || '').trim()
  if (!s) return false
  try {
    const host = new URL(s).hostname.toLowerCase()
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || host === '0.0.0.0'
  } catch {
    return /(^|\/\/)(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(s)
  }
}

export function normalizeProviderId(raw) {
  let s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!s) s = 'provider'
  if (!/^[a-z]/.test(s)) s = 'p-' + s
  return s.slice(0, 64).replace(/-+$/g, '') || 'provider'
}

function positiveInt(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.floor(n)
}

function normalizeInputTypes(raw) {
  const list = Array.isArray(raw) ? raw.map((x) => String(x).toLowerCase()) : []
  const out = ['text']
  if (list.includes('image') || list.includes('vision')) out.push('image')
  return out
}

function normalizeReasoningLevels(raw, protocol) {
  const defaults = defaultReasoningLevels(protocol)
  if (!Array.isArray(raw)) return defaults
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const level = String(item.level ?? item.name ?? '').trim()
    const apiValue = String(item.apiValue ?? item.api_value ?? item.value ?? '').trim()
    if (!level || !apiValue || level === 'off' || seen.has(level)) continue
    seen.add(level)
    out.push({ level, apiValue })
    if (out.length >= 12) break
  }
  return out.length ? out : defaults
}

function normalizeModel(raw, provider, providerId) {
  if (!raw || typeof raw !== 'object') return null
  const remote = String(raw.model ?? '').trim()
  if (!remote) return null
  const reasoningLevels = normalizeReasoningLevels(raw.reasoningLevels ?? raw.reasoningEfforts, provider.protocol)
  let reasoning = String(raw.reasoning ?? 'off').trim()
  if (reasoning !== 'off' && !reasoningLevels.some((x) => x.level === reasoning)) reasoning = 'off'
  const preset = presetForProvider(provider)
  const presetDefaults = preset ? preset.defaults || {} : DEFAULT_MODEL_CAPACITIES
  return {
    id: String(raw.id || '').trim(),
    providerId,
    model: remote,
    name: String(raw.name || '').trim() || remote,
    reasoning,
    reasoningLevels,
    contextWindow: positiveInt(raw.contextWindow) || positiveInt(presetDefaults.contextWindow),
    maxOutputTokens: positiveInt(raw.maxOutputTokens) || positiveInt(presetDefaults.maxOutputTokens),
    inputTypes: normalizeInputTypes(raw.inputTypes)
  }
}

/** 给 models-service 用：把单个模型草稿规范化到指定供应商下（id 由调用方生成）。 */
export function normalizeModelEntry(raw, provider) {
  if (!provider) return null
  return normalizeModel(raw, provider, provider.id)
}

function uniqueModelId(cfg, baseId, providerId, remote) {
  const used = new Set((cfg.models || []).map((m) => m.id))
  let base = String(baseId || '').trim()
  if (!base) base = `${providerId}/${remote}`
  let id = base
  let n = 2
  while (used.has(id)) id = `${base}-${n++}`
  return id
}

function cleanProvider(raw, usedIds) {
  if (!raw || typeof raw !== 'object') return null
  const baseURL = String(raw.baseURL || '').trim()
  const protocol = normalizeProtocol(raw.protocol ?? raw.api ?? raw.provider)
  let id = normalizeProviderId(raw.id || raw.name)
  let unique = id
  let n = 2
  while (usedIds.has(unique)) unique = `${id}-${n++}`
  usedIds.add(unique)
  const provider = {
    id: unique,
    name: String(raw.name || unique).trim() || unique,
    protocol,
    baseURL
  }
  if (raw.keyTail) provider.keyTail = String(raw.keyTail)
  if (raw.keyEnc) provider.keyEnc = String(raw.keyEnc)
  if (raw.keyPlain) provider.keyPlain = String(raw.keyPlain)
  return provider
}

function emptyRouting() {
  return { online: '', local: '', visionOnline: '', visionLocal: '' }
}

function normalizeEmbeddingConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const online = source.online && typeof source.online === 'object' ? source.online : {}
  const local = source.local && typeof source.local === 'object' ? source.local : {}
  const customModels = []
  const seen = new Set()
  if (Array.isArray(source.customModels)) {
    for (const item of source.customModels) {
      const name = String(item || '').trim().slice(0, 200)
      if (!name || seen.has(name)) continue
      seen.add(name)
      customModels.push(name)
      if (customModels.length >= 100) break
    }
  }
  return {
    online: {
      providerId: String(online.providerId || '').trim().slice(0, 64),
      model: String(online.model || '').trim().slice(0, 200)
    },
    local: {
      providerId: String(local.providerId || '').trim().slice(0, 64),
      model: String(local.model || '').trim().slice(0, 200)
    },
    customModels
  }
}

function DEFAULT_CONFIG() {
  return {
    version: 2,
    modelEnabled: false,
    preferCloud: false,
    webSearchEnabled: true,
    webSearchProviderId: '',
    limits: { ...DEFAULT_MODEL_LIMITS },
    routing: emptyRouting(),
    embedding: normalizeEmbeddingConfig({}),
    providers: [],
    models: []
  }
}

export function defaultModelsConfig() {
  return DEFAULT_CONFIG()
}

function migrateV1(raw) {
  const oldModels = Array.isArray(raw.models)
    ? raw.models.filter((m) => m && typeof m.id === 'string' && typeof m.baseURL === 'string' && m.baseURL.trim())
    : []
  const groups = new Map()
  for (const m of oldModels) {
    const protocol = normalizeProtocol(m.provider)
    const baseURL = String(m.baseURL || '').trim()
    const keySig = [m.keyEnc || '', m.keyPlain || '', m.keyTail || ''].join('|')
    const groupKey = `${protocol}|${baseURL}|${keySig}`
    let group = groups.get(groupKey)
    if (!group) {
      group = { protocol, baseURL, keyEnc: m.keyEnc, keyPlain: m.keyPlain, keyTail: m.keyTail, entries: [] }
      groups.set(groupKey, group)
    }
    group.entries.push(m)
  }

  const cfg = {
    version: 2,
    modelEnabled: raw.modelEnabled === true,
    preferCloud: raw.preferCloud === true,
    webSearchEnabled: raw.webSearchEnabled !== false,
    webSearchProviderId: '',
    limits: normalizeModelLimits(raw.limits),
    routing: emptyRouting(),
    embedding: normalizeEmbeddingConfig(raw.embedding),
    providers: [],
    models: []
  }
  const usedProviderIds = new Set()
  const oldIdToModelId = new Map()
  const usedOldIds = new Set()
  for (const group of groups.values()) {
    const first = group.entries[0]
    let providerId = normalizeProviderId(first.id || first.name || 'provider')
    let uniqueProvider = providerId
    let n = 2
    while (usedProviderIds.has(uniqueProvider)) uniqueProvider = `${providerId}-${n++}`
    usedProviderIds.add(uniqueProvider)
    const provider = {
      id: uniqueProvider,
      name: String(first.name || uniqueProvider).trim() || uniqueProvider,
      protocol: group.protocol,
      baseURL: group.baseURL
    }
    if (group.keyTail) provider.keyTail = String(group.keyTail)
    if (group.keyEnc) provider.keyEnc = String(group.keyEnc)
    if (group.keyPlain) provider.keyPlain = String(group.keyPlain)
    cfg.providers.push(provider)
    for (const old of group.entries) {
      const remote = String(old.model || '').trim()
      if (!remote) continue
      const model = normalizeModel(
        {
          model: remote,
          name: remote,
          reasoning: old.reasoning ?? 'off',
          reasoningLevels: old.reasoningLevels ?? old.reasoningEfforts,
          contextWindow: old.contextWindow,
          maxOutputTokens: old.maxOutputTokens,
          inputTypes: old.inputTypes
        },
        provider,
        uniqueProvider
      )
      if (!model) continue
      model.id = uniqueModelId(cfg, '', uniqueProvider, remote)
      cfg.models.push(model)
      if (!usedOldIds.has(String(old.id)) && old.id) {
        usedOldIds.add(String(old.id))
        oldIdToModelId.set(String(old.id), model.id)
      }
    }
  }

  const baseOfModel = (m) => cfg.providers.find((x) => x.id === m.providerId)?.baseURL || ''
  const onlineModels = cfg.models.filter((m) => !isLocalBaseURL(baseOfModel(m)))
  const localModels = cfg.models.filter((m) => isLocalBaseURL(baseOfModel(m)))
  cfg.routing.online =
    oldIdToModelId.get(String(raw.defaultCloudId || '')) || (onlineModels[0] ? onlineModels[0].id : '')
  cfg.routing.local =
    oldIdToModelId.get(String(raw.defaultLocalId || '')) || (localModels[0] ? localModels[0].id : '')
  return cfg
}

function normalizeV2(raw) {
  const cfg = {
    version: 2,
    modelEnabled: raw.modelEnabled === true,
    preferCloud: raw.preferCloud === true,
    webSearchEnabled: raw.webSearchEnabled !== false,
    limits: normalizeModelLimits(raw.limits),
    routing: emptyRouting(),
    embedding: normalizeEmbeddingConfig(raw.embedding),
    providers: [],
    models: []
  }
  const providerIdMap = new Map()
  const usedProviderIds = new Set()
  for (const rawProvider of Array.isArray(raw.providers) ? raw.providers : []) {
    const before = rawProvider && typeof rawProvider === 'object' ? String(rawProvider.id || rawProvider.name || '') : ''
    const provider = cleanProvider(rawProvider, usedProviderIds)
    if (!provider) continue
    cfg.providers.push(provider)
    if (before && !providerIdMap.has(before)) providerIdMap.set(before, provider.id)
  }
  for (const rawModel of Array.isArray(raw.models) ? raw.models : []) {
    if (!rawModel || typeof rawModel !== 'object') continue
    const oldProviderId = String(rawModel.providerId || '')
    const providerId = providerIdMap.get(oldProviderId) || (cfg.providers.some((p) => p.id === oldProviderId) ? oldProviderId : '')
    const provider = cfg.providers.find((p) => p.id === providerId)
    if (!provider) continue
    const model = normalizeModel(rawModel, provider, providerId)
    if (!model) continue
    model.id = uniqueModelId(cfg, rawModel.id, providerId, model.model)
    cfg.models.push(model)
  }
  cfg.routing.online = validateSelection(cfg, raw.routing && raw.routing.online)
  cfg.routing.local = validateSelection(cfg, raw.routing && raw.routing.local)
  // 兼容旧版单个 vision 槽：迁移为视觉联网槽。
  const rawVisionOnline = raw.routing && (raw.routing.visionOnline ?? raw.routing.vision)
  cfg.routing.visionOnline = validateVisionSelection(cfg, rawVisionOnline)
  cfg.routing.visionLocal = validateVisionSelection(cfg, raw.routing && raw.routing.visionLocal)
  if (
    cfg.embedding.online.providerId &&
    !cfg.providers.some((provider) => provider.id === cfg.embedding.online.providerId)
  ) {
    cfg.embedding.online = { providerId: '', model: '' }
  }
  const searchProvider = cfg.providers.find((p) => p.id === String(raw.webSearchProviderId || ''))
  cfg.webSearchProviderId =
    searchProvider && isDeepSeekProviderBase(searchProvider) ? searchProvider.id : ''
  return cfg
}

function validateSelection(cfg, modelId) {
  const id = String(modelId || '')
  if (!id) return ''
  const model = cfg.models.find((m) => m.id === id)
  if (!model) return ''
  return id
}

function validateVisionSelection(cfg, modelId) {
  const id = validateSelection(cfg, modelId)
  if (!id) return ''
  const model = cfg.models.find((m) => m.id === id)
  return model && Array.isArray(model.inputTypes) && model.inputTypes.includes('image') ? id : ''
}

export function normalizeModelsConfig(raw) {
  if (!raw || typeof raw !== 'object') return defaultModelsConfig()
  if (Array.isArray(raw.providers) || raw.version === 2) return normalizeV2(raw)
  if (Array.isArray(raw.models)) return migrateV1(raw)
  return defaultModelsConfig()
}

export function getProviderById(cfg, id) {
  if (!cfg || !Array.isArray(cfg.providers)) return null
  return cfg.providers.find((p) => p.id === String(id || '')) || null
}

export function getModelById(cfg, id) {
  if (!cfg || !Array.isArray(cfg.models)) return null
  return cfg.models.find((m) => m.id === String(id || '')) || null
}

export function getModelProvider(cfg, model) {
  if (!model) return null
  return getProviderById(cfg, model.providerId)
}

export function getModelChain(cfg) {
  if (!cfg || cfg.modelEnabled !== true) return []
  const chain = []
  const push = (id) => {
    const model = getModelById(cfg, id)
    if (!model) return
    const provider = getModelProvider(cfg, model)
    if (!provider) return
    if (!chain.some((x) => x.model.id === model.id)) chain.push({ model, provider })
  }
  if (cfg.preferCloud === true) push(cfg.routing && cfg.routing.online)
  push(cfg.routing && cfg.routing.local)
  return chain
}

/** 视觉模型有联网/本地两个槽，和对话链一样按 preferCloud 决定顺序；只保留图片模型。 */
export function getVisionChain(cfg) {
  if (!cfg || cfg.modelEnabled !== true) return []
  const chain = []
  const push = (id) => {
    const model = getModelById(cfg, id)
    if (!model || !Array.isArray(model.inputTypes) || !model.inputTypes.includes('image')) return
    const provider = getModelProvider(cfg, model)
    if (!provider) return
    if (!chain.some((x) => x.model.id === model.id)) chain.push({ model, provider })
  }
  if (cfg.preferCloud === true) push(cfg.routing && cfg.routing.visionOnline)
  push(cfg.routing && cfg.routing.visionLocal)
  return chain
}

export function getSelectedContextTokens(cfg) {
  const values = getModelChain(cfg)
    .map((x) => positiveInt(x.model.contextWindow))
    .filter((n) => n > 0)
  return values.length ? Math.min(...values) : 0
}
