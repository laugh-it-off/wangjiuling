import {
  MEMORY_KIND_IMPORTANCE,
  MEMORY_KIND_LIMIT,
  MEMORY_TOTAL_LIMIT,
  emptyMemoryCounts,
  isMemoryKind
} from './memory-kinds.mjs'

function escapeRegex(text) {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function selfFactStart(selfNames = []) {
  const names = ['桌宠', '助手', 'AI']
  for (const name of Array.isArray(selfNames) ? selfNames : [selfNames]) {
    const value = String(name || '').trim()
    if (value) names.push(value)
  }
  const unique = [...new Set(names)]
  return new RegExp(`^(?:${unique.map(escapeRegex).join('|')})\\s*(?:是|会|能|喜欢|叫)`, 'i')
}
const META_FACT =
  /(问时间|询问时间|现在几点|几点钟|测试功能|测试聊天|给桌宠发消息|让桌宠发消息|给桌宠发表情|让桌宠发表情|(与|和|跟)桌宠(聊天|对话)|点了你|拖了你|摸了摸你|戳了你|抱了抱你)/i
const EPHEMERAL_FACT = /(今天|明天|昨天|刚才|刚刚|今晚|现在|这会儿|待会|这周|本周|周末)/i
const STABLE_FACT =
  /(每天|每周|长期|一直|通常|习惯|喜欢|职业|工作是|从事|住在|老家|生日|计划|项目|软件|设备|称呼|名字)/i
const SENSITIVE_MEMORY =
  /(密码|口令|密钥|私钥|令牌|验证码|动态码|短信码|账号|帐号|账户|帐户|证件号|身份证|护照号|驾驶证号|社保号|银行卡|信用卡|储蓄卡|卡号|用户名|password|passwd|api[\s_-]?key|access[\s_-]?token|refresh[\s_-]?token|secret[\s_-]?key)/i

function normMemoryText(text) {
  return String(text || '')
    .replace(/[\s，。、；：:,.!?！？"'“”‘’()（）\[\]【】\-_]/g, '')
    .toLowerCase()
}

/** 只接受新的 memories 数组格式；旧 facts/events 格式直接判格式错误。 */
export function parseMemoryExtraction(rawContent, options = {}) {
  let raw = String(rawContent || '').trim()
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) raw = fenced[1].trim()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) raw = raw.slice(start, end + 1)
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('模型返回的记忆不是有效 JSON')
  }
  if (!parsed || !Array.isArray(parsed.memories)) {
    throw new Error('模型返回格式不正确：缺少 memories 数组')
  }

  const memories = []
  const counts = emptyMemoryCounts()
  const seen = new Set()
  let total = 0
  const selfFact = selfFactStart(options && options.selfNames)

  for (const item of parsed.memories) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const kind = String(item.kind || '').trim().toLowerCase()
    if (!isMemoryKind(kind)) continue
    const text = String(item.text || '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text) continue
    if (SENSITIVE_MEMORY.test(text)) continue
    if (selfFact.test(text) || META_FACT.test(text)) continue
    if ((kind === 'preference' || kind === 'profile') && EPHEMERAL_FACT.test(text) && !STABLE_FACT.test(text)) {
      continue
    }
    const normalized = normMemoryText(text)
    if (!normalized || seen.has(normalized)) continue
    if (total >= MEMORY_TOTAL_LIMIT || counts[kind] >= MEMORY_KIND_LIMIT) continue
    total += 1
    seen.add(normalized)
    counts[kind] += 1
    memories.push({
      kind,
      text: text.slice(0, 200),
      importance: MEMORY_KIND_IMPORTANCE[kind]
    })
    if (total >= MEMORY_TOTAL_LIMIT) break
  }

  return { memories, counts }
}
