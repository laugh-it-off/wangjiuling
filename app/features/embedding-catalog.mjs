/**
 * 嵌入模型目录：筛选联网模型、读取本机 Ollama 已安装且支持 embedding 的模型。
 * 不读写 models.json，不依赖 Electron。
 */

const EMBEDDING_NAME_HINT =
  /embed|(?:^|[\/\-_.])bge(?:$|[\/\-_.])|(?:^|[\/\-_.])(?:e5|gte)(?:$|[\/\-_.])|minilm|mpnet|voyage|nomic|jina|text-similarity/i
const RERANK_NAME_HINT = /rerank|reranker/i

function baseURLOf(value) {
  return String(value || '').trim().replace(/\/+$/, '')
}

function normalizeOllamaBase(value) {
  const base = baseURLOf(value) || 'http://127.0.0.1:11434'
  return base.replace(/\/v1$/i, '')
}

function normalizeOllamaModelName(value) {
  return String(value || '').trim().replace(/:latest$/i, '')
}

function errorText(e) {
  return e && e.message ? e.message : String(e)
}

async function readJson(response, label) {
  const text = await response.text()
  if (!response.ok) {
    const detail = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200)
    throw new Error(`${label}失败（HTTP ${response.status}）${detail ? `：${detail}` : ''}`)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${label}返回内容不是合法 JSON`)
  }
}

/**
 * OpenAI 兼容接口不返回统一的模型能力标签，这里按名称做保守识别。
 * 认不出的嵌入模型由界面保留手动填写兜底。
 */
export function looksLikeEmbeddingModel(value) {
  const name = String(value || '').trim()
  if (!name) return false
  if (RERANK_NAME_HINT.test(name)) return false
  return EMBEDDING_NAME_HINT.test(name)
}

/** 读取 Ollama 已安装的模型，并按 /api/show 的 capabilities 筛选 embedding。 */
export async function listOllamaEmbeddingModels({ baseURL, timeoutMs = 6000, fetchImpl } = {}) {
  const base = normalizeOllamaBase(baseURL)
  const fetcher = typeof fetchImpl === 'function' ? fetchImpl : fetch
  try {
    const tags = await readJson(
      await fetcher(`${base}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs)
      }),
      '读取 Ollama 模型列表'
    )
    const names = [
      ...new Set(
        (Array.isArray(tags?.models) ? tags.models : [])
          .map((item) => String(item?.name || item?.model || '').trim())
          .filter(Boolean)
      )
    ]
    if (!names.length) return { baseURL: base, models: [], error: '' }
    const found = await Promise.all(
      names.map(async (name) => {
        try {
          const info = await readJson(
            await fetcher(`${base}/api/show`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name }),
              signal: AbortSignal.timeout(timeoutMs)
            }),
            '读取 Ollama 模型能力'
          )
          const capabilities = Array.isArray(info?.capabilities)
            ? info.capabilities.map((item) => String(item || '').toLowerCase())
            : []
          return capabilities.includes('embedding') ? normalizeOllamaModelName(name) : ''
        } catch {
          return ''
        }
      })
    )
    const models = [...new Set(found.filter(Boolean))].sort((a, b) => a.localeCompare(b))
    return { baseURL: base, models, error: '' }
  } catch (e) {
    return { baseURL: base, models: [], error: errorText(e) }
  }
}
