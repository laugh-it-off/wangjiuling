/**
 * 模型协议适配：OpenAI Chat Completions / OpenAI Responses /
 * Anthropic Messages / Google Gemini。所有函数只做协议转换与网络请求，
 * 不读写 models.json，也不依赖 Electron。
 */
import { normalizeProtocol, isLocalBaseURL } from './model-config.mjs'
import { imageListOf } from '../core/model-images.mjs'

function trimBase(url) {
  return String(url || '').trim().replace(/\/+$/, '')
}

function anthropicEndpoint(baseURL, path) {
  const base = trimBase(baseURL)
  if (/\/v1$/i.test(base)) return `${base}/${path}`
  return `${base}/v1/${path}`
}

function geminiBase(baseURL) {
  const base = trimBase(baseURL)
  if (!base) return ''
  try {
    const u = new URL(base)
    if (!u.pathname || u.pathname === '/') return `${base}/v1beta`
  } catch {}
  return base
}

function geminiModelName(raw) {
  return String(raw || '').trim().replace(/^models\//i, '')
}

function authHeaders(protocol, apiKey) {
  const headers = { 'Content-Type': 'application/json' }
  const key = String(apiKey || '').trim()
  if (protocol === 'anthropic-messages') {
    headers['anthropic-version'] = '2023-06-01'
    if (key) headers['x-api-key'] = key
  } else if (protocol === 'google-generative-ai') {
    if (key) headers['x-goog-api-key'] = key
  } else if (key) {
    headers.Authorization = 'Bearer ' + key
  }
  return headers
}

function normalizeTools(tools) {
  const out = []
  for (const item of Array.isArray(tools) ? tools : []) {
    const f = item && item.type === 'function' && item.function ? item.function : item
    if (!f || typeof f !== 'object' || !String(f.name || '').trim()) continue
    out.push({
      name: String(f.name).trim(),
      description: String(f.description || ''),
      parameters:
        f.parameters && typeof f.parameters === 'object'
          ? f.parameters
          : { type: 'object', properties: {} }
    })
  }
  return out
}

function toolCallsOf(message) {
  return Array.isArray(message && message.toolCalls)
    ? message.toolCalls.filter((call) => call && String(call.name || '').trim())
    : []
}

function toolCallArguments(call) {
  return typeof call.argsText === 'string' ? call.argsText : JSON.stringify(call.argsText ?? {})
}

function toolCallInput(call) {
  try {
    const value = JSON.parse(toolCallArguments(call) || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch {
    return {}
  }
}

function toOpenAICompletionsMessages(messages) {
  const out = []
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m) continue
    const role = String(m.role || 'user')
    if (role === 'tool') {
      out.push({ role: 'tool', tool_call_id: String(m.toolCallId || ''), content: contentText(m.content) })
      continue
    }
    const calls = toolCallsOf(m)
    if (role === 'assistant' && calls.length) {
      out.push({
        role: 'assistant',
        content: contentText(m.content) || null,
        tool_calls: calls.map((call) => ({
          id: String(call.id || ''),
          type: 'function',
          function: { name: String(call.name), arguments: toolCallArguments(call) }
        }))
      })
      continue
    }
    if (role === 'user') {
      out.push({ role, content: openAICompletionsContent(m) })
      continue
    }
    out.push({ role, content: contentText(m.content) })
  }
  return out
}

function toOpenAIResponsesInput(messages) {
  const out = []
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m) continue
    const role = String(m.role || 'user')
    if (role === 'tool') {
      out.push({
        type: 'function_call_output',
        call_id: String(m.toolCallId || ''),
        output: contentText(m.content)
      })
      continue
    }
    const calls = toolCallsOf(m)
    if (role === 'assistant' && calls.length) {
      const text = contentText(m.content)
      if (text) out.push({ role: 'assistant', content: text })
      for (const call of calls) {
        out.push({
          type: 'function_call',
          call_id: String(call.id || ''),
          name: String(call.name),
          arguments: toolCallArguments(call)
        })
      }
      continue
    }
    if (role === 'user') {
      out.push({ role, content: openAIResponsesContent(m) })
      continue
    }
    out.push({ role, content: contentText(m.content) })
  }
  return out
}

function anthropicBlocks(content) {
  if (Array.isArray(content)) return content
  const text = contentText(content)
  return text ? [{ type: 'text', text }] : []
}

function toAnthropicMessages(messages) {
  const out = []
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || m.role === 'system') continue
    const role = String(m.role || 'user')
    if (role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: String(m.toolCallId || ''),
        content: contentText(m.content)
      }
      const last = out[out.length - 1]
      if (last && last.role === 'user' && Array.isArray(last.content)) {
        last.content.push(block)
      } else {
        out.push({ role: 'user', content: [block] })
      }
      continue
    }
    const calls = toolCallsOf(m)
    if (role === 'assistant' && calls.length) {
      const blocks = []
      const text = contentText(m.content)
      if (text) blocks.push({ type: 'text', text })
      for (const call of calls) {
        blocks.push({
          type: 'tool_use',
          id: String(call.id || ''),
          name: String(call.name),
          input: toolCallInput(call)
        })
      }
      out.push({ role: 'assistant', content: blocks })
      continue
    }
    const isAssistant = role === 'assistant'
    if (!isAssistant) {
      const images = imageListOf(m)
      if (images.length) {
        out.push({
          role: 'user',
          content: [...anthropicBlocks(m.content), ...anthropicImageBlocks(images)]
        })
        continue
      }
    }
    out.push({ role: isAssistant ? 'assistant' : 'user', content: contentText(m.content) })
  }
  return out
}

function pushGeminiContent(contents, role, parts) {
  if (!parts.length) return
  const last = contents[contents.length - 1]
  if (last && last.role === role) {
    last.parts.push(...parts)
  } else {
    contents.push({ role, parts: [...parts] })
  }
}

function toGeminiContents(messages) {
  const contents = []
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || m.role === 'system') continue
    const role = String(m.role || 'user')
    if (role === 'tool') {
      pushGeminiContent(contents, 'user', [
        {
          functionResponse: {
            name: String(m.name || ''),
            response: { result: contentText(m.content) }
          }
        }
      ])
      continue
    }
    const parts = []
    if (role === 'assistant') {
      const text = contentText(m.content)
      if (text) parts.push({ text })
      for (const call of toolCallsOf(m)) {
        parts.push({ functionCall: { name: String(call.name), args: toolCallInput(call) } })
      }
      pushGeminiContent(contents, 'model', parts)
    } else {
      const images = imageListOf(m)
      if (images.length) {
        const text = contentText(m.content)
        if (text) parts.push({ text })
        parts.push(...geminiImageParts(images))
      } else {
        parts.push({ text: contentText(m.content) })
      }
      pushGeminiContent(contents, 'user', parts)
    }
  }
  return contents
}

function positiveNumber(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

function levelBudget(level) {
  const budget = { minimal: 512, low: 1024, medium: 2048, high: 4096, max: 8192, xhigh: 16384 }
  return budget[String(level || '').toLowerCase()] || 0
}

export function resolveReasoning(model, noReasoning = false) {
  if (noReasoning) return null
  const level = String(model?.reasoning || 'off').trim()
  if (!level || level === 'off') return null
  const list = Array.isArray(model.reasoningLevels) ? model.reasoningLevels : []
  const hit = list.find((x) => x && String(x.level || '') === level)
  const apiValue = String(hit?.apiValue ?? '').trim()
  if (!apiValue) return null
  const numeric = Number(apiValue)
  const budget = Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : levelBudget(level)
  return { level, apiValue, budget }
}

function effectiveMaxTokens(model, requested, protocol, reasoning) {
  const want = Math.max(1, Math.floor(Number(requested) || 512))
  const modelCap = positiveNumber(model?.maxOutputTokens)
  // 模型能力未填时不再额外硬编码 4096，直接使用调用层传入的统一输出上限。
  let maxTokens = modelCap > 0 ? Math.min(want, modelCap) : want
  if ((protocol === 'anthropic-messages' || protocol === 'google-generative-ai') && reasoning && reasoning.budget > 0) {
    const cap = modelCap > 0 ? modelCap : Math.max(4096, reasoning.budget + want + 256)
    if (cap <= reasoning.budget) return { maxTokens, reasoning: null }
    maxTokens = Math.min(cap, Math.max(maxTokens, reasoning.budget + Math.max(64, want)))
    if (maxTokens <= reasoning.budget) return { maxTokens, reasoning: null }
  }
  return { maxTokens, reasoning }
}

function sanitizeGeminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema
  if (Array.isArray(schema)) return schema.map(sanitizeGeminiSchema)
  const out = {}
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'additionalProperties' || key === '$schema' || key === 'default') continue
    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      out.properties = {}
      for (const [prop, propSchema] of Object.entries(value)) {
        out.properties[prop] = sanitizeGeminiSchema(propSchema)
      }
    } else if (key === 'items' || key === 'anyOf' || key === 'oneOf' || key === 'allOf') {
      out[key] = sanitizeGeminiSchema(value)
    } else {
      out[key] = value
    }
  }
  return out
}

function toolChoiceResponses(value) {
  const v = String(value || '').trim()
  if (!v) return undefined
  if (v === 'auto' || v === 'none' || v === 'required') return v
  return undefined
}

function toolChoiceAnthropic(value) {
  const v = String(value || '').trim()
  if (!v || v === 'auto') return undefined
  if (v === 'required' || v === 'any') return { type: 'any' }
  if (v === 'none') return { type: 'none' }
  return undefined
}

function toolModeGemini(value) {
  const v = String(value || '').trim()
  if (!v || v === 'auto') return 'AUTO'
  if (v === 'required' || v === 'any') return 'ANY'
  if (v === 'none') return 'NONE'
  return 'AUTO'
}

function temperatureOf(opts) {
  return Number.isFinite(Number(opts?.temperature)) ? Number(opts.temperature) : 0.7
}

function contentText(value) {
  return String(value ?? '')
}

function dataUrlImage(dataUrl) {
  const match = /^data:(image\/[^;,]+);base64,([\s\S]+)$/i.exec(String(dataUrl || ''))
  if (!match) return null
  return { mediaType: match[1].toLowerCase(), data: match[2] }
}

function imageMediaType(image, parsed) {
  const value = String(image?.mediaType || '').trim().toLowerCase()
  return /^image\/[a-z0-9.+-]+$/.test(value) ? value : parsed.mediaType
}

function openAICompletionsContent(message) {
  const images = imageListOf(message)
  if (!images.length) return contentText(message.content)
  const parts = []
  const text = contentText(message.content)
  if (text) parts.push({ type: 'text', text })
  for (const image of images) parts.push({ type: 'image_url', image_url: { url: image.dataUrl } })
  return parts
}

function openAIResponsesContent(message) {
  const images = imageListOf(message)
  if (!images.length) return contentText(message.content)
  const parts = []
  const text = contentText(message.content)
  if (text) parts.push({ type: 'input_text', text })
  for (const image of images) parts.push({ type: 'input_image', image_url: image.dataUrl })
  return parts
}

function anthropicImageBlocks(images) {
  const blocks = []
  for (const image of images) {
    const parsed = dataUrlImage(image.dataUrl)
    if (!parsed) continue
    blocks.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: imageMediaType(image, parsed),
        data: parsed.data
      }
    })
  }
  return blocks
}

function geminiImageParts(images) {
  const parts = []
  for (const image of images) {
    const parsed = dataUrlImage(image.dataUrl)
    if (!parsed) continue
    parts.push({
      inlineData: {
        mimeType: imageMediaType(image, parsed),
        data: parsed.data
      }
    })
  }
  return parts
}

function buildOpenAICompletions(provider, model, messages, opts, apiKey, reasoning, maxTokens) {
  const tools = normalizeTools(opts.tools)
  const body = {
    model: model.model,
    messages: toOpenAICompletionsMessages(messages),
    max_tokens: maxTokens,
    temperature: temperatureOf(opts),
    stream: false
  }
  if (opts.jsonMode) body.response_format = { type: 'json_object' }
  if (tools.length) {
    body.tools = tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters }
    }))
  }
  if (opts.toolChoice) body.tool_choice = String(opts.toolChoice)
  if (reasoning) body.reasoning_effort = reasoning.apiValue
  return {
    url: `${trimBase(provider.baseURL)}/chat/completions`,
    headers: authHeaders('openai-completions', apiKey),
    body
  }
}

function buildOpenAIResponses(provider, model, messages, opts, apiKey, reasoning, maxTokens) {
  const tools = normalizeTools(opts.tools)
  const body = {
    model: model.model,
    input: toOpenAIResponsesInput(messages),
    max_output_tokens: maxTokens,
    stream: false
  }
  if (!reasoning) body.temperature = temperatureOf(opts)
  if (opts.jsonMode) body.text = { format: { type: 'json_object' } }
  if (tools.length) {
    body.tools = tools.map((t) => ({
      type: 'function',
      name: t.name,
      description: t.description,
      parameters: t.parameters
    }))
  }
  const choice = toolChoiceResponses(opts.toolChoice)
  if (choice) body.tool_choice = choice
  if (reasoning) body.reasoning = { effort: reasoning.apiValue }
  return {
    url: `${trimBase(provider.baseURL)}/responses`,
    headers: authHeaders('openai-responses', apiKey),
    body
  }
}

function buildAnthropicMessages(provider, model, messages, opts, apiKey, reasoning, maxTokens) {
  const system = messages
    .filter((m) => m && m.role === 'system')
    .map((m) => contentText(m.content))
    .filter(Boolean)
    .join('\n\n')
  const rest = messages
    .filter((m) => m && m.role !== 'system')
  const converted = toAnthropicMessages(rest)
  const tools = normalizeTools(opts.tools)
  const body = {
    model: model.model,
    max_tokens: maxTokens,
    messages: converted
  }
  if (system) body.system = system
  if (reasoning) {
    body.thinking = { type: 'enabled', budget_tokens: reasoning.budget }
  } else {
    body.temperature = temperatureOf(opts)
  }
  if (tools.length) {
    body.tools = tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters
    }))
  }
  const choice = toolChoiceAnthropic(opts.toolChoice)
  if (choice) body.tool_choice = choice
  return {
    url: anthropicEndpoint(provider.baseURL, 'messages'),
    headers: authHeaders('anthropic-messages', apiKey),
    body
  }
}

function buildGoogleGemini(provider, model, messages, opts, apiKey, reasoning, maxTokens) {
  const system = messages
    .filter((m) => m && m.role === 'system')
    .map((m) => contentText(m.content))
    .filter(Boolean)
    .join('\n\n')
  const contents = []
  contents.push(...toGeminiContents(messages))
  const generationConfig = { maxOutputTokens: maxTokens, temperature: temperatureOf(opts) }
  if (opts.jsonMode) generationConfig.responseMimeType = 'application/json'
  if (reasoning && reasoning.budget > 0) {
    generationConfig.thinkingConfig = { thinkingBudget: reasoning.budget }
  }
  const body = { contents, generationConfig }
  if (system) body.systemInstruction = { parts: [{ text: system }] }
  const tools = normalizeTools(opts.tools)
  if (tools.length) {
    body.tools = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: sanitizeGeminiSchema(t.parameters)
        }))
      }
    ]
  }
  if (opts.toolChoice) {
    body.toolConfig = { functionCallingConfig: { mode: toolModeGemini(opts.toolChoice) } }
  }
  return {
    url: `${geminiBase(provider.baseURL)}/models/${encodeURIComponent(geminiModelName(model.model))}:generateContent`,
    headers: authHeaders('google-generative-ai', apiKey),
    body
  }
}

export function buildModelRequest({ provider, model, messages, opts = {}, apiKey = '' } = {}) {
  const protocol = normalizeProtocol(provider?.protocol)
  const reasoning = resolveReasoning(model, !!opts.noReasoning)
  const { maxTokens, reasoning: finalReasoning } = effectiveMaxTokens(model, opts.maxTokens, protocol, reasoning)
  if (protocol === 'openai-responses') {
    return buildOpenAIResponses(provider, model, messages || [], opts, apiKey, finalReasoning, maxTokens)
  }
  if (protocol === 'anthropic-messages') {
    return buildAnthropicMessages(provider, model, messages || [], opts, apiKey, finalReasoning, maxTokens)
  }
  if (protocol === 'google-generative-ai') {
    return buildGoogleGemini(provider, model, messages || [], opts, apiKey, finalReasoning, maxTokens)
  }
  return buildOpenAICompletions(provider, model, messages || [], opts, apiKey, finalReasoning, maxTokens)
}

function normalizeUsage(usage, protocol) {
  if (!usage || typeof usage !== 'object') return null
  if (protocol === 'anthropic-messages') {
    return {
      ...usage,
      prompt_tokens: usage.input_tokens ?? usage.prompt_tokens ?? 0,
      completion_tokens: usage.output_tokens ?? usage.completion_tokens ?? 0,
      total_tokens: usage.total_tokens ?? (Number(usage.input_tokens) || 0) + (Number(usage.output_tokens) || 0)
    }
  }
  if (protocol === 'google-generative-ai') {
    return {
      ...usage,
      prompt_tokens: usage.promptTokenCount ?? usage.prompt_tokens ?? 0,
      completion_tokens: usage.candidatesTokenCount ?? usage.completion_tokens ?? 0,
      total_tokens: usage.totalTokenCount ?? usage.total_tokens ?? 0
    }
  }
  return {
    ...usage,
    prompt_tokens: usage.prompt_tokens ?? usage.input_tokens ?? 0,
    completion_tokens: usage.completion_tokens ?? usage.output_tokens ?? 0,
    total_tokens: usage.total_tokens ?? 0
  }
}

function parseOpenAICompletions(data) {
  const choice = data && data.choices && data.choices[0]
  const message = (choice && choice.message) || {}
  const content = String(message.content || '').trim()
  const reasoning = String(message.reasoning_content || message.reasoning || '').trim()
  const toolCalls = Array.isArray(message.tool_calls)
    ? message.tool_calls
        .filter((tc) => tc && tc.function && tc.function.name)
        .map((tc) => ({
          id: String(tc.id || ''),
          name: String(tc.function.name || ''),
          argsText:
            typeof tc.function.arguments === 'string'
              ? tc.function.arguments
              : JSON.stringify(tc.function.arguments ?? {})
        }))
    : []
  return { content, reasoning, toolCalls, usage: data.usage || null, model: data.model || '' }
}

function parseOpenAIResponses(data) {
  let content = ''
  let reasoning = ''
  const toolCalls = []
  for (const item of Array.isArray(data?.output) ? data.output : []) {
    if (!item || typeof item !== 'object') continue
    if (item.type === 'message') {
      for (const part of Array.isArray(item.content) ? item.content : []) {
        if (!part || typeof part !== 'object') continue
        if (part.type === 'output_text' || part.type === 'text') content += String(part.text || '')
        else if (part.type === 'refusal') content += String(part.refusal || '')
      }
    } else if (item.type === 'function_call') {
      if (item.name) {
        toolCalls.push({
          id: String(item.call_id || item.id || ''),
          name: String(item.name || ''),
          argsText:
            typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments ?? {})
        })
      }
    } else if (item.type === 'reasoning') {
      for (const part of Array.isArray(item.summary) ? item.summary : []) {
        if (part && part.text) reasoning += String(part.text)
      }
    }
  }
  if (!content && typeof data?.output_text === 'string') content = data.output_text
  return { content: content.trim(), reasoning: reasoning.trim(), toolCalls, usage: data?.usage || null, model: data?.model || '' }
}

function parseAnthropicMessages(data) {
  let content = ''
  let reasoning = ''
  const toolCalls = []
  for (const block of Array.isArray(data?.content) ? data.content : []) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text') content += String(block.text || '')
    else if (block.type === 'thinking' || block.type === 'redacted_thinking') reasoning += String(block.thinking || '')
    else if (block.type === 'tool_use') {
      toolCalls.push({
        id: String(block.id || ''),
        name: String(block.name || ''),
        argsText: typeof block.input === 'string' ? block.input : JSON.stringify(block.input ?? {})
      })
    }
  }
  return { content: content.trim(), reasoning: reasoning.trim(), toolCalls, usage: data?.usage || null, model: data?.model || '' }
}

function parseGoogleGemini(data) {
  if (data && data.promptFeedback && data.promptFeedback.blockReason && !(data.candidates || []).length) {
    const err = new Error(`Gemini 拦截了这次请求：${data.promptFeedback.blockReason}`)
    err.status = 200
    throw err
  }
  const candidate = data && data.candidates && data.candidates[0]
  let content = ''
  let reasoning = ''
  const toolCalls = []
  for (const part of Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []) {
    if (!part || typeof part !== 'object') continue
    if (part.functionCall && part.functionCall.name) {
      toolCalls.push({
        id: '',
        name: String(part.functionCall.name || ''),
        argsText: JSON.stringify(part.functionCall.args ?? {})
      })
    } else if (part.text != null) {
      if (part.thought === true) reasoning += String(part.text)
      else content += String(part.text)
    }
  }
  return {
    content: content.trim(),
    reasoning: reasoning.trim(),
    toolCalls,
    usage: data?.usageMetadata || null,
    model: data?.modelVersion || ''
  }
}

export function parseModelResponse(protocol, data) {
  const p = normalizeProtocol(protocol)
  const parsed =
    p === 'openai-responses'
      ? parseOpenAIResponses(data)
      : p === 'anthropic-messages'
        ? parseAnthropicMessages(data)
        : p === 'google-generative-ai'
          ? parseGoogleGemini(data)
          : parseOpenAICompletions(data)
  parsed.usage = normalizeUsage(parsed.usage, p)
  return parsed
}

function errorMessageFromBody(status, data, text) {
  const fromError =
    data && data.error && typeof data.error === 'object'
      ? data.error.message || data.error.type || data.error.code
      : data && data.error
        ? data.error
        : data && data.message
          ? data.message
          : ''
  return `HTTP ${status}：${String(fromError || text || '请求失败').slice(0, 300)}`
}

async function fetchWithTimeout(url, init, timeoutMs, fetchImpl, signal) {
  const controller = new AbortController()
  const ms = Math.max(1000, Number(timeoutMs) || 60000)
  const timer = setTimeout(() => controller.abort(), ms)
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  try {
    const fetchFn = typeof fetchImpl === 'function' ? fetchImpl : fetch
    return await fetchFn(url, { ...init, signal: controller.signal })
  } catch (e) {
    if (signal?.aborted) throw new Error('已停止')
    if (e && (e.name === 'AbortError' || e.code === 'ABORT_ERR')) {
      throw new Error(`请求超时（${Math.round(ms / 1000)} 秒）`)
    }
    const base = e && e.message ? e.message : String(e)
    const code = e && e.cause ? e.cause.code || e.cause.message || '' : ''
    throw new Error(code && !base.includes(String(code)) ? `${base}（${code}）` : base)
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
}

export async function requestModel({ provider, model, messages, opts = {}, apiKey = '', timeoutMs, fetchImpl, signal } = {}) {
  const protocol = normalizeProtocol(provider?.protocol)
  const req = buildModelRequest({ provider, model, messages, opts, apiKey })
  const started = Date.now()
  const res = await fetchWithTimeout(
    req.url,
    { method: 'POST', headers: req.headers, body: JSON.stringify(req.body) },
    timeoutMs || (isLocalBaseURL(provider?.baseURL) ? 180000 : 60000),
    fetchImpl,
    signal
  )
  const text = await res.text()
  let data = null
  try {
    data = JSON.parse(text)
  } catch {}
  if (!res.ok) {
    const err = new Error(errorMessageFromBody(res.status, data, text))
    err.status = res.status
    throw err
  }
  const parsed = parseModelResponse(protocol, data || {})
  if (!parsed.content && !parsed.toolCalls.length) {
    throw new Error(parsed.reasoning ? '模型只返回了推理过程，没有正文' : '模型返回空内容')
  }
  return {
    ok: true,
    ...parsed,
    model: parsed.model || model.model,
    latencyMs: Date.now() - started
  }
}

function parseModelList(protocol, data) {
  const p = normalizeProtocol(protocol)
  const names = []
  if (p === 'anthropic-messages') {
    for (const item of Array.isArray(data?.data) ? data.data : []) {
      if (item && (item.id || item.name)) names.push(String(item.id || item.name))
    }
  } else if (p === 'google-generative-ai') {
    for (const item of Array.isArray(data?.models) ? data.models : []) {
      if (!item || !item.name) continue
      const methods = Array.isArray(item.supportedGenerationMethods) ? item.supportedGenerationMethods : []
      if (methods.length && !methods.includes('generateContent')) continue
      names.push(geminiModelName(item.name))
    }
  } else {
    const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : []
    for (const item of list) {
      if (typeof item === 'string') names.push(item)
      else if (item && (item.id || item.name)) names.push(String(item.id || item.name))
    }
  }
  return [...new Set(names.filter(Boolean))]
}

export async function listProviderModels({ provider, apiKey = '', timeoutMs = 15000, fetchImpl } = {}) {
  const protocol = normalizeProtocol(provider?.protocol)
  const base = trimBase(provider?.baseURL)
  let url = `${base}/models`
  if (protocol === 'anthropic-messages') url = anthropicEndpoint(base, 'models')
  else if (protocol === 'google-generative-ai') url = `${geminiBase(base)}/models?pageSize=1000`
  const headers = authHeaders(protocol, apiKey)
  delete headers['Content-Type']
  const res = await fetchWithTimeout(url, { method: 'GET', headers }, timeoutMs, fetchImpl)
  const text = await res.text()
  let data = null
  try {
    data = JSON.parse(text)
  } catch {}
  if (!res.ok) {
    const err = new Error(errorMessageFromBody(res.status, data, text))
    err.status = res.status
    throw err
  }
  return parseModelList(protocol, data || {})
}
