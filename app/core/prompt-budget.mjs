/** 本地模型上下文预算工具：中文约 0.8 token/字，按字符预算保守裁剪。 */

export const DEFAULT_CONTEXT_TOKENS = 4096
export const DEFAULT_TOKENS_PER_CHAR = 0.8

export function estimatePromptTokens(text) {
  const chars = Array.from(String(text || '')).length
  return Math.ceil(chars * DEFAULT_TOKENS_PER_CHAR)
}

/**
 * 留给输入的最大字符数。
 * - 传 inputTokens 时直接按统一输入上限换算；
 * - 否则保留旧算法：上下文窗口减去输出预算和少量安全余量。
 */
export function promptCharBudget({
  contextTokens = DEFAULT_CONTEXT_TOKENS,
  maxTokens = 512,
  reserveTokens = 64,
  inputTokens = 0
} = {}) {
  const explicitInput = Number(inputTokens)
  if (Number.isFinite(explicitInput) && explicitInput > 0) {
    return Math.max(256, Math.floor(explicitInput / DEFAULT_TOKENS_PER_CHAR))
  }
  const out = Math.max(1, Number(maxTokens) || 512)
  const ctx = Math.max(out + 256, Number(contextTokens) || DEFAULT_CONTEXT_TOKENS)
  const reserve = Math.max(0, Number(reserveTokens) || 0)
  const inputBudget = Math.max(256, ctx - out - reserve)
  return Math.max(256, Math.floor(inputBudget / DEFAULT_TOKENS_PER_CHAR))
}

export function clipText(text, maxChars, marker = '…[已截断]') {
  const s = String(text || '')
  const max = Math.max(0, Math.floor(Number(maxChars) || 0))
  if (s.length <= max) return { text: s, truncated: false }
  if (max <= 0) return { text: '', truncated: true }
  const m = marker.length < max ? marker : ''
  return { text: s.slice(0, Math.max(0, max - m.length)) + m, truncated: true }
}

/**
 * 取最近的若干条消息，保留顺序；总长超限时从最旧的开始丢，
 * 最后一条消息永远不会因为旧消息而被丢掉。
 */
export function fitMessagesToBudget(messages, maxChars, { maxMessageChars = 1200 } = {}) {
  const list = (messages || []).map((m) => ({
    ...m,
    content: clipText(String(m.content || ''), maxMessageChars).text
  }))
  let total = list.reduce((n, m) => n + m.content.length + 1, 0)
  let dropped = 0
  while (total > maxChars && list.length > 1) {
    total -= list[0].content.length + 1
    list.shift()
    dropped++
  }
  let truncated = false
  if (list.length && total > maxChars) {
    const last = list[list.length - 1]
    const clipped = clipText(last.content, Math.max(0, maxChars - 1))
    truncated = clipped.truncated
    total -= last.content.length
    last.content = clipped.text
    total += last.content.length
  }
  return { messages: list, dropped, truncated, chars: total }
}

/** 从末尾保留最近的完整行；行太长时只截最后一行。 */
export function fitLinesToChars(lines, maxChars, marker = '…[已省略]') {
  const list = (lines || []).map((x) => String(x))
  let total = list.reduce((n, s) => n + s.length + 1, 0)
  let dropped = 0
  while (total > maxChars && list.length > 0) {
    total -= list[0].length + 1
    list.shift()
    dropped++
  }
  let text = list.join('\n')
  if (text.length > maxChars) {
    text = clipText(text, maxChars, marker).text
  }
  return { text, dropped, chars: text.length }
}

/**
 * 组装聊天请求：system + 历史 + 尾部的 system 时间提醒。
 * 历史从最旧的开始丢，但最后一条用户消息始终保留。
 */
export function buildChatPromptMessages({
  system = '',
  messages = [],
  tail = '',
  maxTokens = 768,
  contextTokens = DEFAULT_CONTEXT_TOKENS,
  inputTokens = 0
} = {}) {
  const maxChars = promptCharBudget({ contextTokens, maxTokens, inputTokens })
  const reserved = String(system).length + String(tail).length + 8
  const historyBudget = Math.max(256, maxChars - reserved)
  const history = fitMessagesToBudget(messages, historyBudget)
  const finalMessages = [{ role: 'system', content: String(system) }, ...history.messages]
  if (tail) finalMessages.push({ role: 'system', content: String(tail) })
  const chars = finalMessages.reduce((n, m) => n + String(m.content || '').length, 0)
  return {
    messages: finalMessages,
    maxChars,
    chars,
    dropped: history.dropped,
    truncated: history.truncated,
    overBudget: chars > maxChars
  }
}
