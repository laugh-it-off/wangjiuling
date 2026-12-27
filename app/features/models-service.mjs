import { ipcMain, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from '../core/data-store.mjs'
import { formatModelLabel } from '../core/model-core.mjs'
import { resolveModelCallBudget, validateModelLimits } from '../core/model-limits.mjs'
import { promptCharBudget } from '../core/prompt-budget.mjs'
import {
  MODEL_PROTOCOLS,
  PROVIDER_PRESETS,
  normalizeModelsConfig,
  defaultModelsConfig,
  normalizeProviderId,
  normalizeProtocol,
  getModelById,
  getProviderById,
  getModelProvider,
  getModelChain,
  getVisionChain,
  getSelectedContextTokens,
  normalizeModelEntry,
  isDeepSeekProviderBase,
  isLocalBaseURL,
  presetForProvider
} from './model-config.mjs'
import { requestModel, listProviderModels } from './model-protocols.mjs'
import { getWebToolUsage } from './web-usage.mjs'
import { listOllamaEmbeddingModels, looksLikeEmbeddingModel } from './embedding-catalog.mjs'

const PROVIDER_ID_RE = /^[a-z][a-z0-9-]{0,63}$/
const PROTOCOL_IDS = new Set(MODEL_PROTOCOLS.map((x) => x.id))
const OPENAI_COMPAT_PROTOCOLS = new Set(['openai-completions', 'openai-responses'])

function errorText(e) {
  return e && e.message ? e.message : String(e)
}

/**
 * 模型配置/供应商/模型/路由的后端服务。
 * 纯配置规则在 model-config.mjs，协议请求在 model-protocols.mjs。
 */
export function createModelsService({ log = () => {}, onConfigChange = () => {}, knowledgeBase = null } = {}) {
  const brokenKeyLogged = new Set()

  function modelsPath() {
    return path.join(DATA_DIR, 'models.json')
  }

  function readConfig() {
    try {
      const raw = JSON.parse(fs.readFileSync(modelsPath(), 'utf8'))
      return normalizeModelsConfig(raw)
    } catch {}
    return normalizeModelsConfig(defaultModelsConfig())
  }

  function writeConfig(cfg) {
    fs.mkdirSync(path.dirname(modelsPath()), { recursive: true })
    const tmp = modelsPath() + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, modelsPath())
  }

  function providerSecret(provider) {
    if (!provider) return ''
    try {
      if (provider.keyEnc) return safeStorage.decryptString(Buffer.from(provider.keyEnc, 'base64'))
      if (provider.keyPlain) return String(provider.keyPlain)
    } catch {}
    return ''
  }

  function providerHasSecret(provider) {
    if (!provider) return false
    if (!(provider.keyEnc || provider.keyPlain)) return false
    if (providerSecret(provider)) return true
    if (provider.id && !brokenKeyLogged.has(provider.id)) {
      brokenKeyLogged.add(provider.id)
      log(`provider key unreadable: ${provider.id}，请到控制台重新填写 API 密钥`)
    }
    return false
  }

  function publicProvider(provider) {
    const { keyEnc, keyPlain, ...rest } = provider
    const hasKey = providerHasSecret(provider)
    return {
      ...rest,
      hasKey,
      keyBroken: !!(keyEnc || keyPlain) && !hasKey,
      keyTail: provider.keyTail || ''
    }
  }

  function labelOf(model, provider) {
    const display =
      model.name && model.name !== model.model ? model.name : provider?.name || model.name || model.model || model.id
    return formatModelLabel(display, model.model || model.id, false)
  }

  function chainIds(cfg) {
    return getModelChain(cfg).map((x) => x.model.id)
  }

  function visionChainIds(cfg) {
    return getVisionChain(cfg).map((x) => x.model.id)
  }

  function budgetForConfig(cfg, route = 'chat') {
    const chain = route === 'vision' ? getVisionChain(cfg) : getModelChain(cfg)
    const contexts = chain
      .map((x) => Number(x.model.contextWindow) || 0)
      .filter((n) => n > 0)
    const outputs = chain
      .map((x) => Number(x.model.maxOutputTokens) || 0)
      .filter((n) => n > 0)
    const contextTokens = contexts.length ? Math.min(...contexts) : 0
    const maxOutputTokens = outputs.length ? Math.min(...outputs) : 0
    const budget = resolveModelCallBudget({
      limits: cfg.limits,
      contextTokens,
      maxOutputTokens
    })
    return {
      ...budget,
      maxPromptChars: promptCharBudget({ inputTokens: budget.inputTokens }),
      contextTokens,
      maxOutputTokens
    }
  }

  function publicConfig() {
    const cfg = readConfig()
    return {
      providers: cfg.providers.map(publicProvider),
      models: cfg.models.map((m) => ({ ...m, reasoningLevels: (m.reasoningLevels || []).map((x) => ({ ...x })) })),
      routing: { ...cfg.routing },
      modelEnabled: cfg.modelEnabled,
      preferCloud: cfg.preferCloud,
      webSearch: {
        enabled: cfg.webSearchEnabled !== false,
        provider: 'deepseek',
        providerId: selectedSearchProvider(cfg)?.id || '',
        providers: (cfg.providers || [])
          .filter((p) => isDeepSeekProviderBase(p) && providerHasSecret(p))
          .map((p) => ({ id: p.id, name: p.name, keyTail: p.keyTail || '' })),
        usage: getWebToolUsage()
      },
      limits: { ...cfg.limits },
      budget: budgetForConfig(cfg),
      routes: { chat: chainIds(cfg), vision: visionChainIds(cfg) },
      embedding: publicEmbeddingConfig(cfg),
      encryption: safeStorage.isEncryptionAvailable() ? 'dpapi' : 'none',
      protocols: MODEL_PROTOCOLS,
      presets: PROVIDER_PRESETS
    }
  }

  function getRunnableChain() {
    return getModelChain(readConfig()).map(({ model, provider }) => ({
      id: model.id,
      model,
      provider,
      apiKey: providerSecret(provider),
      label: labelOf(model, provider)
    }))
  }

  function getRunnableVisionChain() {
    return getVisionChain(readConfig()).map(({ model, provider }) => ({
      id: model.id,
      model,
      provider,
      apiKey: providerSecret(provider),
      label: labelOf(model, provider)
    }))
  }

  function selectedSearchProvider(cfg) {
    const id = String(cfg.webSearchProviderId || '')
    if (!id) return null
    const provider = (cfg.providers || []).find((p) => p.id === id)
    if (!provider || !isDeepSeekProviderBase(provider) || !providerHasSecret(provider)) return null
    return provider
  }

  /** web_search / web_fetch 与聊天模型解耦；只使用手动选中的 DeepSeek 供应商。 */
  function getSearchProviderConfig() {
    const provider = selectedSearchProvider(readConfig())
    if (!provider) return null
    return {
      providerId: provider.id || '',
      baseURL: provider.baseURL,
      apiKey: providerSecret(provider)
    }
  }

  function getWebToolsEnabled() {
    return readConfig().webSearchEnabled !== false
  }

  function isOllamaEmbeddingProvider(provider) {
    return (
      !!provider &&
      (provider.id === 'ollama' ||
        presetForProvider(provider)?.id === 'ollama' ||
        /:11434(?:\/|$)/.test(String(provider.baseURL || '')))
    )
  }

  function embeddingTransport(provider) {
    if (!provider) return ''
    if (isOllamaEmbeddingProvider(provider)) return 'ollama'
    return OPENAI_COMPAT_PROTOCOLS.has(provider.protocol) ? 'openai' : ''
  }

  function embeddingProviders(cfg) {
    const providers = Array.isArray(cfg.providers) ? cfg.providers : []
    return providers
      .filter((provider) => !!embeddingTransport(provider))
      .map((provider) => ({
        id: provider.id,
        name: provider.name || provider.id,
        keyTail: provider.keyTail || '',
        hasKey: providerHasSecret(provider)
      }))
  }

  function localEmbeddingProviders(cfg) {
    const providers = Array.isArray(cfg.providers) ? cfg.providers : []
    const matched = providers
      .filter(isOllamaEmbeddingProvider)
      .map((item) => ({
        id: String(item.id || '').trim(),
        name: String(item.name || item.id || '').trim(),
        baseURL: String(item.baseURL || '').trim()
      }))
      .filter((item) => item.id && item.baseURL)
    if (matched.length) return matched
    return [{ id: 'ollama', name: '本地 Ollama', baseURL: 'http://127.0.0.1:11434' }]
  }

  function localEmbeddingProvider(cfg, requestedId = '') {
    const list = localEmbeddingProviders(cfg)
    const wanted = String(requestedId || cfg.embedding?.local?.providerId || '').trim()
    return (wanted && list.find((item) => item.id === wanted)) || list[0] || null
  }

  function ollamaEmbeddingBaseURL(cfg) {
    return (
      String(localEmbeddingProvider(cfg)?.baseURL || 'http://127.0.0.1:11434').trim() ||
      'http://127.0.0.1:11434'
    )
  }

  function embeddingRuntimeConfig(cfg) {
    const raw = cfg.embedding || {}
    const resolveSlot = (input, label, allowOllamaFallback) => {
      const providerIdInput = String(input?.providerId || '').trim()
      const model = String(input?.model || '').trim()
      const intent = !!model
      let provider = providerIdInput ? getProviderById(cfg, providerIdInput) : null
      let fallback = false
      if (!providerIdInput && !provider && allowOllamaFallback && model) {
        provider = localEmbeddingProvider(cfg)
        fallback = !!provider
      }
      let error = ''
      let configured = false
      let transport = ''
      let apiKey = ''
      if (intent || fallback) {
        if (!providerIdInput && !fallback) error = `请选择${label}供应商`
        else if (!provider) error = `${label}供应商不存在`
        else {
          transport = embeddingTransport(provider)
          apiKey = providerSecret(provider)
          if (!transport) error = '这个供应商协议不支持嵌入'
          else if (transport === 'openai' && !isLocalBaseURL(provider.baseURL) && !apiKey) {
            error = '这个供应商还没有配置可读的 API 密钥'
          } else configured = true
        }
      }
      return {
        intent: intent || fallback,
        configured,
        providerId: provider?.id || providerIdInput,
        providerName: provider?.name || '',
        baseURL: String(provider?.baseURL || '').trim(),
        apiKey,
        transport,
        model,
        error
      }
    }
    const online = resolveSlot(raw.online || {}, '联网嵌入', false)
    const local = resolveSlot(raw.local || {}, '本地嵌入', true)
    let active = 'off'
    if (cfg.modelEnabled === true) {
      if (online.intent && local.intent) active = cfg.preferCloud === true ? 'online' : 'local'
      else if (online.intent) active = 'online'
      else if (local.intent) active = 'local'
    }
    return {
      modelEnabled: cfg.modelEnabled === true,
      preferCloud: cfg.preferCloud === true,
      active,
      online,
      local
    }
  }

  function publicEmbeddingConfig(cfg) {
    const runtime = embeddingRuntimeConfig(cfg)
    let status = null
    try {
      status = knowledgeBase && typeof knowledgeBase.getEmbeddingStatus === 'function'
        ? knowledgeBase.getEmbeddingStatus()
        : null
    } catch {}
    return {
      providers: embeddingProviders(cfg),
      online: {
        providerId: runtime.online.providerId,
        model: runtime.online.model,
        ...(runtime.online.error ? { error: runtime.online.error } : {})
      },
      local: {
        providerId: runtime.local.providerId,
        model: runtime.local.model,
        baseURL: runtime.local.baseURL,
        ...(runtime.local.error ? { error: runtime.local.error } : {})
      },
      customModels: Array.isArray(cfg.embedding?.customModels)
        ? [...cfg.embedding.customModels]
        : [],
      active: runtime.active,
      status
    }
  }

  function getEmbeddingRuntimeConfig() {
    return embeddingRuntimeConfig(readConfig())
  }

  function setEmbedding(patch) {
    try {
      const input = patch && typeof patch === 'object' ? patch : {}
      const cfg = readConfig()
      const current = cfg.embedding || {
        online: { providerId: '', model: '' },
        local: { providerId: '', model: '' },
        customModels: []
      }
      const onlineInput = input.online && typeof input.online === 'object' ? input.online : {}
      const localInput = input.local && typeof input.local === 'object' ? input.local : {}
      const customModelsInput = Array.isArray(input.customModels) ? input.customModels : null
      const customOnly =
        customModelsInput !== null && input.online === undefined && input.local === undefined
      const nextEmbedding = {
        online: {
          providerId:
            onlineInput.providerId !== undefined
              ? String(onlineInput.providerId || '').trim()
              : String(current.online?.providerId || ''),
          model:
            onlineInput.model !== undefined
              ? String(onlineInput.model || '').trim()
              : String(current.online?.model || '')
        },
        local: {
          providerId:
            localInput.providerId !== undefined
              ? String(localInput.providerId || '').trim()
              : String(current.local?.providerId || ''),
          model:
            localInput.model !== undefined
              ? String(localInput.model || '').trim()
              : String(current.local?.model || '')
        },
        customModels:
          customModelsInput !== null
            ? customModelsInput
            : Array.isArray(current.customModels)
              ? current.customModels
              : []
      }
      if (!customOnly) {
        const check = embeddingRuntimeConfig({ ...cfg, embedding: nextEmbedding })
        if (check.online.error) return { ok: false, error: check.online.error }
        if (check.local.error) return { ok: false, error: check.local.error }
      }
      const next = normalizeModelsConfig({ ...cfg, embedding: nextEmbedding })
      writeConfig(next)
      log(
        `kb embedding config: online=${
          next.embedding.online.providerId ? `${next.embedding.online.providerId}:${next.embedding.online.model}` : 'off'
        } local=${
          next.embedding.local.model
            ? `${next.embedding.local.providerId || 'ollama'}:${next.embedding.local.model}`
            : 'off'
        } customModels=${next.embedding.customModels.length}`
      )
      if (!customOnly) onConfigChange()
      return { ok: true, embedding: publicEmbeddingConfig(next) }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  }

  function predictedChatModelLabel() {
    const cfg = readConfig()
    if (cfg.modelEnabled === false) return '模型已关闭'
    const chain = getModelChain(cfg)
    if (!chain.length) return '未选择模型（离线）'
    return labelOf(chain[0].model, chain[0].provider)
  }

  function resultModelLabel(r) {
    const cfg = readConfig()
    const model = getModelById(cfg, r && r.modelId)
    if (model) return labelOf(model, getModelProvider(cfg, model))
    return [String((r && r.name) || '').trim(), String((r && r.model) || '').trim()].filter(Boolean).join(' · ')
  }

  function getSelectedContextTokensForPrompt() {
    return getSelectedContextTokens(readConfig())
  }

  function getModelLimits() {
    const cfg = readConfig()
    return { ...cfg.limits }
  }

  function getModelBudget(route = 'chat') {
    return budgetForConfig(readConfig(), route)
  }

  function getModelEnabled() {
    return readConfig().modelEnabled === true
  }

  function getPreferCloud() {
    return readConfig().preferCloud === true
  }

  async function testModel(modelId) {
    const cfg = readConfig()
    const model = getModelById(cfg, String(modelId || ''))
    if (!model) return { ok: false, error: '找不到模型' }
    const provider = getModelProvider(cfg, model)
    if (!provider) return { ok: false, error: '找不到模型供应商' }
    const started = Date.now()
    try {
      const r = await requestModel({
        provider,
        model,
        messages: [{ role: 'user', content: '你好，只回复“收到”。' }],
        opts: { maxTokens: 64, temperature: 0.2, noReasoning: true },
        apiKey: providerSecret(provider)
      })
      return {
        ok: true,
        status: 200,
        latencyMs: Number.isFinite(r.latencyMs) ? r.latencyMs : Date.now() - started,
        reply: String(r.content || '').slice(0, 200),
        model: r.model || model.model
      }
    } catch (e) {
      log(`model test failed: ${modelId} ${errorText(e)}`)
      return {
        ok: false,
        status: e && e.status,
        latencyMs: Date.now() - started,
        error: errorText(e)
      }
    }
  }

  async function listModels(form, apiKey) {
    const cfg = readConfig()
    const input = form && typeof form === 'object' ? form : {}
    const saved = input.id ? getProviderById(cfg, String(input.id)) : null
    const baseURL = String(input.baseURL || saved?.baseURL || '').trim()
    if (!baseURL) return { ok: false, error: 'API 地址不能为空' }
    const protocol = normalizeProtocol(input.protocol || saved?.protocol)
    const key = typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : saved ? providerSecret(saved) : ''
    try {
      const models = await listProviderModels({
        provider: { id: saved?.id || input.id || '', name: saved?.name || '', protocol, baseURL },
        apiKey: key
      })
      return { ok: true, models }
    } catch (e) {
      return { ok: false, status: e && e.status, error: errorText(e) }
    }
  }

  /** 供知识库嵌入下拉使用：可按当前选中的供应商查询模型，也保留无参全量查询。 */
  async function listEmbeddingModels(target) {
    try {
      const cfg = readConfig()
      const providers = Array.isArray(cfg.providers) ? cfg.providers : []
      const emptyLocal = { baseURL: '', models: [], error: '' }
      const request = target && typeof target === 'object' ? target : null
      if (request && request.providerId) {
        const providerId = String(request.providerId || '').trim()
        const provider = providerId ? getProviderById(cfg, providerId) : null
        if (!provider) {
          return {
            ok: false,
            error: '嵌入供应商不存在',
            local: emptyLocal,
            online: { providers: [] }
          }
        }
        const transport = embeddingTransport(provider)
        if (!transport) {
          return {
            ok: false,
            error: '这个供应商协议不支持嵌入',
            local: emptyLocal,
            online: { providers: [] }
          }
        }
        const key = providerSecret(provider)
        if (transport === 'openai' && !isLocalBaseURL(provider.baseURL) && !key) {
          return {
            ok: false,
            error: '这个供应商还没有配置可读的 API 密钥',
            local: emptyLocal,
            online: { providers: [] }
          }
        }
        const name = provider.name || provider.id
        try {
          let models = []
          let resultBaseURL = String(provider.baseURL || '').trim()
          if (transport === 'ollama') {
            const local = await listOllamaEmbeddingModels({ baseURL: provider.baseURL })
            if (local.error) {
              return {
                ok: false,
                error: local.error,
                local: request.source === 'local' ? local : emptyLocal,
                online: { providers: [] }
              }
            }
            resultBaseURL = local.baseURL || resultBaseURL
            models = local.models
          } else {
            models = (
              await listProviderModels({
                provider: {
                  id: provider.id,
                  name,
                  protocol: provider.protocol,
                  baseURL: provider.baseURL
                },
                apiKey: key,
                timeoutMs: 8000
              })
            ).filter(looksLikeEmbeddingModel)
          }
          const items = [...new Set(models.sort((a, b) => a.localeCompare(b)))]
          if (request.source === 'local') {
            return {
              ok: true,
              local: { baseURL: resultBaseURL, models: items, error: '' },
              online: { providers: [] }
            }
          }
          return {
            ok: true,
            local: emptyLocal,
            online: {
              providers: [
                {
                  id: provider.id,
                  name,
                  models: items
                }
              ]
            }
          }
        } catch (e) {
          return {
            ok: false,
            error: errorText(e),
            local: emptyLocal,
            online: { providers: [] }
          }
        }
      }
      if (request) {
        return {
          ok: false,
          error: '请选择供应商',
          local: emptyLocal,
          online: { providers: [] }
        }
      }
      const localPromise = listOllamaEmbeddingModels({
        baseURL: ollamaEmbeddingBaseURL(cfg)
      })
      const onlinePromise = Promise.all(
        providers
          .filter(
            (provider) =>
              OPENAI_COMPAT_PROTOCOLS.has(provider.protocol) && providerHasSecret(provider)
          )
          .map(async (provider) => {
            const name = provider.name || provider.id
            try {
              const models = await listProviderModels({
                provider: {
                  id: provider.id,
                  name,
                  protocol: provider.protocol,
                  baseURL: provider.baseURL
                },
                apiKey: providerSecret(provider),
                timeoutMs: 8000
              })
              return {
                id: provider.id,
                name,
                models: [
                  ...new Set(
                    models
                      .filter(looksLikeEmbeddingModel)
                      .sort((a, b) => a.localeCompare(b))
                  )
                ]
              }
            } catch (e) {
              return { id: provider.id, name, models: [], error: errorText(e) }
            }
          })
      )
      const [local, onlineProviders] = await Promise.all([localPromise, onlinePromise])
      return { ok: true, local, online: { providers: onlineProviders } }
    } catch (e) {
      return {
        ok: false,
        error: errorText(e),
        local: { baseURL: '', models: [], error: '' },
        online: { providers: [] }
      }
    }
  }

  function encryptKey(provider, apiKey) {
    const key = String(apiKey || '').trim()
    if (!key) return
    provider.keyTail = key.slice(-4)
    if (safeStorage.isEncryptionAvailable()) {
      provider.keyEnc = safeStorage.encryptString(key).toString('base64')
      delete provider.keyPlain
    } else {
      provider.keyPlain = key
      delete provider.keyEnc
    }
  }

  function buildProviderModels(cfg, providerId, providerProtocol, existingModels, inputModels) {
    if (!Array.isArray(inputModels) || !inputModels.length) return { error: '至少添加一个模型' }
    const providerShell = { id: providerId, protocol: providerProtocol }
    const existingById = new Map((existingModels || []).map((m) => [m.id, m]))
    const usedIds = new Set(cfg.models.filter((m) => m.providerId !== providerId).map((m) => m.id))
    const seenRemote = new Set()
    const models = []
    for (const input of inputModels) {
      const raw = input && typeof input === 'object' ? input : {}
      const remote = String(raw.model || '').trim()
      if (!remote) return { error: '模型 ID 不能为空' }
      if (seenRemote.has(remote)) return { error: `模型重复：${remote}` }
      seenRemote.add(remote)
      let id = String(raw.id || '').trim()
      if (!id || !existingById.has(id) || usedIds.has(id)) {
        const base = `${providerId}/${remote}`
        id = base
        let n = 2
        while (usedIds.has(id)) id = `${base}-${n++}`
      }
      usedIds.add(id)
      const model = normalizeModelEntry({ ...raw, id, providerId }, providerShell)
      if (!model) return { error: `模型配置不合法：${remote}` }
      models.push(model)
    }
    return { models }
  }

  function saveProvider(form) {
    try {
      const input = form && typeof form === 'object' ? form : {}
      const cfg = readConfig()
      const requestedId = String(input.id || '').trim()
      const existing = requestedId ? getProviderById(cfg, requestedId) : null
      const mode = input.mode === 'create' || input.mode === 'edit' ? input.mode : existing ? 'edit' : 'create'
      if (mode === 'create' && existing) return { ok: false, error: 'Provider ID 已存在' }
      if (mode === 'edit' && !existing) return { ok: false, error: '找不到要编辑的供应商' }
      let id = existing ? existing.id : requestedId
      if (!existing) {
        if (!id) return { ok: false, error: 'Provider ID 不能为空' }
        if (!PROVIDER_ID_RE.test(id)) {
          return { ok: false, error: 'Provider ID 只能用小写字母、数字和横线，且必须以字母开头' }
        }
      }
      const baseURL = String(input.baseURL || existing?.baseURL || '').trim()
      if (!baseURL) return { ok: false, error: 'API 地址不能为空' }
      try {
        const u = new URL(baseURL)
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'API 地址只支持 http/https' }
      } catch {
        return { ok: false, error: 'API 地址不是合法网址' }
      }
      const rawProtocol = input.protocol || existing?.protocol || 'openai-completions'
      const protocol = normalizeProtocol(rawProtocol)
      if (!PROTOCOL_IDS.has(String(rawProtocol)) && String(rawProtocol) !== 'openai-compatible') {
        return { ok: false, error: '不支持的 API 协议' }
      }
      const name = String(input.name || existing?.name || id).trim() || id
      const existingModels = existing ? cfg.models.filter((m) => m.providerId === id) : []
      const modelInputs = Array.isArray(input.models) ? input.models : existingModels
      const built = buildProviderModels(cfg, id, protocol, existingModels, modelInputs)
      if (built.error) return { ok: false, error: built.error }

      const nextProvider = {
        ...(existing || {}),
        id,
        name,
        protocol,
        baseURL
      }
      if (typeof input.apiKey === 'string' && input.apiKey.trim()) encryptKey(nextProvider, input.apiKey)

      const providers = existing
        ? cfg.providers.map((p) => (p.id === id ? nextProvider : p))
        : [...cfg.providers, nextProvider]
      const models = [
        ...cfg.models.filter((m) => m.providerId !== id),
        ...built.models
      ]
      const next = normalizeModelsConfig({
        ...cfg,
        providers,
        models
      })
      writeConfig(next)
      onConfigChange()
      return { ok: true, id }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  }

  function deleteProvider(id) {
    try {
      const pid = String(id || '').trim()
      const cfg = readConfig()
      if (!getProviderById(cfg, pid)) return { ok: false, error: '找不到供应商' }
      const next = normalizeModelsConfig({
        ...cfg,
        providers: cfg.providers.filter((p) => p.id !== pid),
        models: cfg.models.filter((m) => m.providerId !== pid)
      })
      writeConfig(next)
      onConfigChange()
      return { ok: true }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  }

  function setRouting(patch) {
    try {
      const input = patch && typeof patch === 'object' ? patch : {}
      let cfg = readConfig()
      const routing = { ...cfg.routing }
      for (const key of ['online', 'local', 'vision', 'visionOnline', 'visionLocal']) {
        if (!(key in input)) continue
        const id = String(input[key] || '').trim()
        const targetKey = key === 'vision' ? 'visionOnline' : key
        if (!id) {
          routing[targetKey] = ''
          continue
        }
        const model = getModelById(cfg, id)
        const label =
          targetKey === 'online'
            ? '联网'
            : targetKey === 'local'
              ? '本地'
              : targetKey === 'visionOnline'
                ? '视觉联网'
                : '视觉本地'
        if (!model) return { ok: false, error: `找不到${label}模型` }
        if (
          (targetKey === 'visionOnline' || targetKey === 'visionLocal') &&
          !(Array.isArray(model.inputTypes) && model.inputTypes.includes('image'))
        ) {
          return { ok: false, error: `视觉模型不支持图片输入：${labelOf(model, getModelProvider(cfg, model))}` }
        }
        routing[targetKey] = id
      }
      cfg = normalizeModelsConfig({ ...cfg, routing })
      writeConfig(cfg)
      onConfigChange()
      return { ok: true, routing: { ...cfg.routing }, routes: { chat: chainIds(cfg), vision: visionChainIds(cfg) } }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  }

  function setModelEnabled(v) {
    try {
      const cfg = readConfig()
      cfg.modelEnabled = !!v
      writeConfig(cfg)
      log(`model master switch: ${cfg.modelEnabled ? 'on' : 'off'}`)
      onConfigChange()
      return { ok: true, modelEnabled: cfg.modelEnabled, preferCloud: cfg.preferCloud, routes: { chat: chainIds(cfg), vision: visionChainIds(cfg) } }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  }

  function setPreferCloud(v) {
    try {
      const cfg = readConfig()
      if (cfg.modelEnabled !== true) {
        return { ok: false, error: '模型调用总开关已关闭；先打开“允许调用模型”' }
      }
      cfg.preferCloud = !!v
      writeConfig(cfg)
      onConfigChange()
      return { ok: true, preferCloud: cfg.preferCloud, routes: { chat: chainIds(cfg), vision: visionChainIds(cfg) } }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  }

  function setWebSearchEnabled(v) {
    try {
      const cfg = readConfig()
      cfg.webSearchEnabled = !!v
      writeConfig(cfg)
      log(`web search tools: ${cfg.webSearchEnabled ? 'on' : 'off'}`)
      onConfigChange()
      return { ok: true, enabled: cfg.webSearchEnabled, usage: getWebToolUsage() }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  }

  function setWebSearchProvider(providerId) {
    try {
      const cfg = readConfig()
      const id = String(providerId || '').trim()
      if (!id) {
        cfg.webSearchProviderId = ''
      } else {
        const provider = (cfg.providers || []).find((p) => p.id === id)
        if (!provider) return { ok: false, error: '供应商不存在' }
        if (!isDeepSeekProviderBase(provider)) {
          return { ok: false, error: '联网搜索只支持 DeepSeek 供应商' }
        }
        if (!providerHasSecret(provider)) {
          return { ok: false, error: '这个 DeepSeek 供应商还没有配置 API Key' }
        }
        cfg.webSearchProviderId = provider.id
      }
      writeConfig(cfg)
      log(`web search provider: ${cfg.webSearchProviderId || 'none'}`)
      onConfigChange()
      return {
        ok: true,
        providerId: cfg.webSearchProviderId,
        enabled: cfg.webSearchEnabled !== false,
        usage: getWebToolUsage()
      }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  }

  function setModelLimits(patch) {
    try {
      const input = patch && typeof patch === 'object' ? patch : {}
      const cfg = readConfig()
      const inputTokens =
        input.inputTokens === undefined ? cfg.limits.inputTokens : Number(input.inputTokens)
      const outputTokens =
        input.outputTokens === undefined ? cfg.limits.outputTokens : Number(input.outputTokens)
      const checked = validateModelLimits({ inputTokens, outputTokens })
      if (!checked.ok) return { ok: false, error: checked.error }
      cfg.limits = checked.limits
      writeConfig(cfg)
      log(`model call limits: input=${cfg.limits.inputTokens} output=${cfg.limits.outputTokens}`)
      onConfigChange()
      return { ok: true, limits: { ...cfg.limits }, budget: budgetForConfig(cfg) }
    } catch (e) {
      return { ok: false, error: errorText(e) }
    }
  }

  function initIpc() {
    ipcMain.handle('console:models:get', () => publicConfig())
    ipcMain.handle('console:provider:save', (_e, form) => saveProvider(form))
    ipcMain.handle('console:provider:delete', (_e, id) => deleteProvider(id))
    ipcMain.handle('console:provider:models', (_e, form, apiKey) => listModels(form, apiKey))
    ipcMain.handle('console:model:test', (_e, id) => testModel(id))
    ipcMain.handle('console:models:routing', (_e, patch) => setRouting(patch))
    ipcMain.handle('console:models:enabled', (_e, v) => setModelEnabled(v))
    ipcMain.handle('console:models:preferCloud', (_e, v) => setPreferCloud(v))
    ipcMain.handle('console:models:web-search-enabled', (_e, v) => setWebSearchEnabled(v))
    ipcMain.handle('console:models:web-search-provider', (_e, id) => setWebSearchProvider(id))
    ipcMain.handle('console:models:limits', (_e, patch) => setModelLimits(patch))
    ipcMain.handle('console:models:embedding', (_e, patch) => setEmbedding(patch))
    ipcMain.handle('console:embedding:models', (_e, target) => listEmbeddingModels(target))
  }

  return {
    readConfig,
    publicConfig,
    getRunnableChain,
    getRunnableVisionChain,
    getSearchProviderConfig,
    getEmbeddingRuntimeConfig,
    getWebToolsEnabled,
    predictedChatModelLabel,
    resultModelLabel,
    getSelectedContextTokens: getSelectedContextTokensForPrompt,
    getModelLimits,
    getModelBudget,
    getModelEnabled,
    getPreferCloud,
    testModel,
    listModels,
    listEmbeddingModels,
    saveProvider,
    deleteProvider,
    setRouting,
    setModelEnabled,
    setPreferCloud,
    setWebSearchEnabled,
    setWebSearchProvider,
    setModelLimits,
    setEmbedding,
    initIpc
  }
}
