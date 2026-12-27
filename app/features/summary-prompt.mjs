import { promptCharBudget, fitLinesToChars } from '../core/prompt-budget.mjs'
import { DEFAULT_PROMPTS } from '../core/prompt-defaults.mjs'
import { memoryKindLabel } from '../core/memory-kinds.mjs'
import { DEFAULT_MODEL_LIMITS } from '../core/model-limits.mjs'

/** 日摘要提示词：最近消息和记忆优先，超预算时丢更早的行。 */
export function buildDailySummaryPrompt({
  date,
  msgs = [],
  mems = [],
  inputTokens = DEFAULT_MODEL_LIMITS.inputTokens,
  basePrompt = DEFAULT_PROMPTS.daily
} = {}) {
  const maxChars = promptCharBudget({ inputTokens })
  const baseLines = String(basePrompt || DEFAULT_PROMPTS.daily)
    .trim()
    .split(/\r?\n/)
    .map((x) => x.trimEnd())
    .filter(Boolean)
  const staticLines = [...baseLines, `日期：${date}`]
  const dialogueLines = msgs
    .slice(-80)
    .filter((m) => String(m.content || '').trim())
    .map((m) => `${m.role === 'user' ? '用户' : '桌宠'}：${String(m.content).slice(0, 160)}`)
  const memoryLines = mems
    .slice(-50)
    .map((m) => `- ${memoryKindLabel(m.kind)}：${String(m.text).slice(0, 100)}`)
  const memoryBudget = Math.min(1200, Math.max(200, Math.floor(maxChars * 0.28)))
  const memoryFit = fitLinesToChars(memoryLines, memoryBudget, '…[更早记忆已省略]')
  const dialogueBudget = Math.max(400, maxChars - staticLines.join('\n').length - memoryFit.chars - 120)
  const dialogueFit = fitLinesToChars(dialogueLines, dialogueBudget, '…[更早聊天已省略]')
  const prompt = [
    ...staticLines,
    dialogueFit.text ? `聊天：\n${dialogueFit.text}` : '',
    memoryFit.text ? `记忆：\n${memoryFit.text}` : ''
  ]
    .filter(Boolean)
    .join('\n')
  return {
    prompt,
    inputTokens,
    maxChars,
    dialogueDropped: dialogueFit.dropped,
    memoryDropped: memoryFit.dropped,
    trimmed: prompt.length > maxChars
  }
}
