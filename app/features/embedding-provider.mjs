import crypto from 'node:crypto'

function baseURLOf(value) {
  return String(value || '').trim().replace(/\/+$/, '')
}

function shortHash(text) {
  return crypto.createHash('sha1').update(String(text || '')).digest('hex').slice(0, 8)
}

function normalizeOllamaBase(value) {
  const base = baseURLOf(value) || 'http://127.0.0.1:11434'
  return base.replace(/\/v1$/i, '')
}

function onlineMaxBatchSize(model) {
  const name = String(model || '').trim().toLowerCase()
  if (name === 'text-embedding-v2') return 25
  if (name.startsWith('qwen3.7-text-embedding')) return 20
  return 10
}

function readEmbeddings(json, expected, label) {
  let vectors = []
  if (Array.isArray(json?.data)) {
    vectors = json.data
      .slice()
      .sort((a, b) => Number(a?.index ?? 0) - Number(b?.index ?? 0))
      .map((item) => item?.embedding)
  } else if (Array.isArray(json?.embeddings)) {
    vectors = json.embeddings
  } else if (Array.isArray(json?.embedding)) {
    vectors = [json.embedding]
  }
  if (!Array.isArray(vectors) || vectors.length !== expected) {
    throw new Error(`${label} 返回的向量数量不符合预期（${Array.isArray(vectors) ? vectors.length : 0}/${expected}）`)
  }
  return vectors.map((vector) => {
    if (!Array.isArray(vector) || !vector.length) throw new Error(`${label} 返回了空向量`)
    return vector.map((value) => Number(value) || 0)
  })
}

async function postJson(url, body, headers = {}) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  })
  const text = await response.text()
  if (!response.ok) {
    const detail = text.replace(/\s+/g, ' ').trim().slice(0, 200)
    const error = new Error(`HTTP ${response.status}${detail ? `：${detail}` : ''}`)
    error.status = response.status
    throw error
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('返回内容不是合法 JSON')
  }
}

async function embedOnline(slot, texts) {
  const endpoint = `${baseURLOf(slot.baseURL)}/embeddings`
  const headers = slot.apiKey ? { Authorization: `Bearer ${slot.apiKey}` } : {}
  const json = await postJson(
    endpoint,
    { model: slot.model, input: texts },
    headers
  )
  return readEmbeddings(json, texts.length, '联网嵌入接口')
}

async function embedOllama(slot, texts) {
  const base = normalizeOllamaBase(slot.baseURL)
  try {
    const json = await postJson(`${base}/api/embed`, { model: slot.model, input: texts })
    return readEmbeddings(json, texts.length, 'Ollama 嵌入接口')
  } catch (e) {
    const status = Number(e && e.status)
    if (status !== 400 && status !== 404 && status !== 405) throw e
  }
  const out = []
  for (const text of texts) {
    const json = await postJson(`${base}/api/embeddings`, { model: slot.model, prompt: text })
    out.push(...readEmbeddings(json, 1, 'Ollama 嵌入接口'))
  }
  return out
}

/** 把模型页的嵌入配置转成知识库可用的嵌入 provider；不配置时返回 null。 */
export function createEmbeddingProvider(runtimeConfig) {
  const cfg = runtimeConfig && typeof runtimeConfig === 'object' ? runtimeConfig : null
  if (!cfg || !cfg.modelEnabled || !cfg.active || cfg.active === 'off') {
    return { provider: null, error: '' }
  }
  const active = cfg.active === 'online' || cfg.active === 'local' ? cfg.active : ''
  if (!active) return { provider: null, error: `未知的嵌入配置：${cfg.active}` }
  const slot = cfg[active] || {}
  if (slot.error) return { provider: null, error: String(slot.error) }
  if (!slot.baseURL || !slot.model) {
    return {
      provider: null,
      error: active === 'online' ? '联网嵌入配置不完整' : '本地嵌入配置不完整'
    }
  }
  const transport = String(slot.transport || (active === 'local' ? 'ollama' : 'openai'))
  if (transport === 'ollama') {
    const base = normalizeOllamaBase(slot.baseURL)
    return {
      provider: {
        modelKey: `local:${slot.model}:${shortHash(base)}`,
        maxBatchSize: 32,
        embed: (texts) => embedOllama({ ...slot, baseURL: base }, texts)
      },
      error: ''
    }
  }
  if (transport === 'openai') {
    const base = baseURLOf(slot.baseURL)
    return {
      provider: {
        modelKey: `online:${slot.providerId || 'provider'}:${slot.model}:${shortHash(base)}`,
        maxBatchSize: onlineMaxBatchSize(slot.model),
        embed: (texts) => embedOnline({ ...slot, baseURL: base }, texts)
      },
      error: ''
    }
  }
  return { provider: null, error: `不支持的嵌入协议：${transport}` }
}
