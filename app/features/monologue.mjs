import { ipcMain } from 'electron'
import {
  buildMemoryContext,
  countUnansweredProactiveMessages,
  latestDailySummary,
  recentChatMessages
} from '../stores/memory-store.mjs'
import { mood } from '../stores/mood.mjs'
import { currentNightClock } from '../stores/schedule.mjs'
import { writeMonologueRun, writeActionLinesRun } from '../stores/run-files.mjs'
import { timeContextLine } from '../core/time-context.mjs'
import { sanitizeMonologueResult } from '../core/monologue-text.mjs'
import { getPrompts } from '../core/prompt-store.mjs'
import { DEFAULT_INTERACTION_PROMPT, DEFAULT_MONOLOGUE_PROMPT } from '../core/prompt-defaults.mjs'

export function initMonologue(hooks = {}) {
  const {
    log = () => {},
    chat = {},
    bubbleCtl,
    personaPrompt = () => '',
    selfNames = () => [],
    getSleepLabel = () => '清醒',
    getSleepKind = () => null,
    behavior = {},
    getInteractionModelEnabled = () => true,
    getActionLines = () => ({}),
    writeConfig = () => {},
  consoleCtl,
  petPlay = null,
  hasAnim = null,
  recordChatEntry = () => null
  } = hooks

  let innerMonologueMode = 'rules' // off | rules | model
  const recentEvents = []
  let lastBubbleAt = 0
  let chatterTimer = null
  let lastInteractionModelAt = 0
  let sleepSkipLoggedAt = 0
  const PROACTIVE_NO_REPLY_LIMIT = 3

  function applyConfig(c0 = {}) {
    if (typeof c0.innerMonologueMode === 'string' && ['off', 'rules', 'model'].includes(c0.innerMonologueMode)) {
      innerMonologueMode = c0.innerMonologueMode
    } else if (typeof c0.innerMonologueEnabled === 'boolean') {
      innerMonologueMode = c0.innerMonologueEnabled ? 'rules' : 'off'
    }
    return { mode: innerMonologueMode }
  }

  function getMode() {
    return innerMonologueMode
  }

  function isModelEnabled() {
    return typeof chat.getModelEnabled === 'function' ? !!chat.getModelEnabled() : true
  }

/* ---------- 气泡（P1.6-4）：按动作配台词 ---------- */
// 这些台词所有人格共用，保持通用，不写死某个形象/人格的专属梗。
const LINES = {
  'interaction.click': ['嗯？', '摸摸头～', '在呢在呢', '怎么啦', '戳我干嘛', '来啦'],
  'emote.dragged': ['放我下来～', '晕了晕了'],
  'emote.mutter': ['碎碎念中…', '咕噜咕噜'],
  'state.sleep.end': ['唔…醒了', '睡饱了'],
  'state.idle': ['……', '发呆中']
}

// 午睡和夜眠分开说，午睡不说“晚安”
const SLEEP_LINES = {
  nap: ['困了，眯一会儿…', '小睡一会儿…'],
  night: ['晚安…', '先睡了，晚安']
}

// 内心独白（规则层，P2）：不调模型，按精力/心情/亲密/时间选台词；同样不绑定具体人格。
const MONOLOGUE = {
  lowEnergy: [
    '电量不太够了…',
    '想趴一会儿',
    '今天有点累',
    '打个盹可以吗',
    '眼皮要合上了'
  ],
  lowMood: [
    '有点无聊',
    '陪我说说话嘛',
    '今天不太想动',
    '是不是把我忘了',
    '唉…今天有点难'
  ],
  highMood: [
    '今天心情不错',
    '想唱歌～',
    '感觉能逛一整天',
    '嘿嘿，今天真好',
    '要不要一起玩'
  ],
  highBond: [
    '老板在忙什么呢',
    '偷偷看你一眼',
    '你刚才是不是看我了',
    '我在这儿呢',
    '忙完记得歇会儿'
  ],
  night: [
    '这么晚还不睡呀',
    '夜深了，早点休息',
    '晚上好安静',
    '熬夜会变笨的',
    '我先替你守着屏幕'
  ],
  morning: [
    '早上好呀',
    '新的一天开始了',
    '今天也要顺利',
    '醒醒，太阳出来了',
    '早上想先做什么'
  ],
  idle: [
    '老板今天好安静',
    '屏幕好亮…',
    '在忙什么呢',
    '好无聊啊',
    '要不要摸摸我',
    '发会儿呆…',
    '刚才是不是有动静',
    '我是不是该动一动了'
  ],
  checkIn: [
    '在吗…',
    '怎么一直不说话',
    '还在忙吗',
    '半天没动静了'
  ]
}

function rememberEvent(text) {
  if (!text) return
  recentEvents.push(String(text).slice(0, 120))
  while (recentEvents.length > 5) recentEvents.shift()
}

function monologueBudgetOk() {
  return innerMonologueMode !== 'off'
}

function markMonologue() {}

function currentMonologueIntent() {
  const hour = new Date().getHours()
  if (mood.energy < 25) return 'lowEnergy'
  if (mood.mood < 35) return 'lowMood'
  if (mood.mood >= 80) return 'highMood'
  if (mood.bond >= 70) return 'highBond'
  if (currentNightClock()) return 'night'
  if (hour >= 6 && hour < 10) return 'morning'
  return 'idle'
}

function pickMonologue(now = Date.now(), unanswered = 0) {
  if (!monologueBudgetOk(now)) return null
  if (unanswered >= 2) {
    const checkIn = pickLine(MONOLOGUE.checkIn, now)
    if (checkIn) return checkIn
  }
  const intent = currentMonologueIntent()
  let text = pickLine(MONOLOGUE[intent] || [], now)
  // 当前状态池说完了，就从通用池补一句，别整轮沉默
  if (!text) text = pickLine(MONOLOGUE.idle, now)
  if (text) markMonologue(now)
  return text
}

async function generateModelMonologue(now = Date.now(), unanswered = 0) {
  if (innerMonologueMode !== 'model' || !monologueBudgetOk(now)) return null
  if (!isModelEnabled()) return null
  const startedMs = Date.now()
  const intent = currentMonologueIntent()
  const persona = personaPrompt()
  const memory = buildMemoryContext(`${moodToneWords()} 日常`, 700)
  const recentChat = chatContextText(8)
  const recentDaily = latestDailySummary()
  const dailySummary = recentDaily
    ? `最近一天摘要（${recentDaily.date}）：\n${String(recentDaily.content || '').slice(0, 600)}`
    : ''
  const system = [
    persona,
    String(getPrompts().monologue || '').trim() || DEFAULT_MONOLOGUE_PROMPT,
    memory ? '可用记忆：\n' + memory : '',
    dailySummary
  ]
    .filter(Boolean)
    .join('\n\n')
  const prompt = [
    `现在${moodToneWords()}。`,
    recentEvents.length ? `刚发生：${recentEvents.slice(-2).join('；')}。` : '',
    recentChat ? `最近聊天（按时间顺序）：\n${recentChat}` : '',
    unanswered > 0 ? `你之前连续主动发了 ${unanswered} 条消息，对方还没有回应。` : '',
    unanswered >= 2
      ? '这次可以自然地问一句对方怎么一直不说话、是不是在忙，但不要质问，也不要反复追问。'
      : '',
    '说一句 15–40 个字的短话。'
  ]
    .filter(Boolean)
    .join('\n')
  const timeLine = timeContextLine(new Date(now), getSleepLabel())
  try {
    const r = await chat.callModel(
      [
        { role: 'system', content: system },
        { role: 'user', content: prompt },
        { role: 'system', content: timeLine }
      ],
      {
        route: 'chat',
        temperature: 0.9,
        noReasoning: true
      }
    )
    const base = {
      startedAt: new Date(startedMs).toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startedMs,
      prompt: { system, user: prompt, tail: timeLine },
      intent,
      modelId: r.modelId,
      modelName: r.name,
      model: r.model,
      modelLabel: r.modelLabel || (r.name ? `${r.name} · ${r.model || ''}` : ''),
      latencyMs: r.latencyMs,
      usage: r.usage,
      attempts: r.attempts,
      raw: String(r.content || '').slice(0, 4000)
    }
    if (!r.ok || r.offline || !r.content) {
      const error = r.offline ? 'offline' : r.error || 'empty'
      writeMonologueRun({ ...base, ok: false, error })
      log('monologue model failed: ' + error)
      return null
    }
    const sanitized = sanitizeMonologueResult(r.content, { selfNames: selfNames() })
    const text = sanitized.text
    if (!text) {
      writeMonologueRun({ ...base, ok: false, error: `rejected: ${sanitized.reason}` })
      log(`monologue rejected (${sanitized.reason}): ` + String(r.content).slice(0, 80))
      return null
    }
    writeMonologueRun({ ...base, ok: true, text })
    markMonologue(now)
    log(`monologue model: ${r.name || r.modelId} / ${text}`)
    return text
  } catch {
    return null
  }
}

function moodToneWords() {
  const energy = mood.energy >= 70 ? '精力充足' : mood.energy >= 40 ? '精力一般' : '有点累'
  const feeling = mood.mood >= 70 ? '心情很好' : mood.mood >= 40 ? '心情平静' : '心情低落'
  const bond = mood.bond >= 70 ? '很亲近' : '普通'
  return `${energy}，${feeling}，${bond}`
}

function chatContextText(limit = 8, excludeId = 0) {
  try {
    const rows = recentChatMessages(Math.min(50, limit + (excludeId ? 1 : 0)))
    const lines = []
    for (const row of rows) {
      if (!row) continue
      if (excludeId && Number(row.id) === Number(excludeId)) continue
      const content = String(row.content || '').replace(/\s+/g, ' ').trim()
      if (!content) continue
      lines.push(`${row.role === 'user' ? '对方' : '你'}：${content.slice(0, 160)}`)
    }
    return lines.slice(-limit).join('\n')
  } catch {
    return ''
  }
}

function currentUnansweredCount() {
  try {
    return Math.max(0, Number(countUnansweredProactiveMessages()) || 0)
  } catch {
    return 0
  }
}

async function generateInteractionReply(kind, actionLabel = '', options = {}) {
  if (!getInteractionModelEnabled() || !isModelEnabled()) return null
  const now = Date.now()
  if (now - lastInteractionModelAt < 1500) return null
  lastInteractionModelAt = now
  const startedMs = Date.now()
  const action =
    kind === 'drag'
      ? '把你从桌面上拖了起来'
      : actionLabel
        ? `点了你一下，你播放了「${actionLabel}」这个回应动作`
        : '点了你一下'
  const persona = personaPrompt()
  const memory = buildMemoryContext('', 500, { includeRelated: false })
  const recentChat = chatContextText(8, Number(options.excludeMessageId) || 0)
  const system = [
    persona,
    String(getPrompts().interaction || '').trim() || DEFAULT_INTERACTION_PROMPT,
    memory ? '可用记忆：\n' + memory : ''
  ]
    .filter(Boolean)
    .join('\n\n')
  const user = [
    `刚刚用户${action}。`,
    `现在${moodToneWords()}。`,
    recentChat ? `最近聊天（按时间顺序）：\n${recentChat}` : '',
    '回一句。'
  ]
    .filter(Boolean)
    .join('\n')
  const timeLine = timeContextLine(new Date(now), getSleepLabel())
  try {
    const r = await chat.callModel(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
        { role: 'system', content: timeLine }
      ],
      { route: 'chat', temperature: 0.9, noReasoning: true }
    )
    const base = {
      startedAt: new Date(startedMs).toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startedMs,
      prompt: { system, user, tail: timeLine },
      intent: `interaction:${kind}`,
      modelId: r.modelId,
      modelName: r.name,
      model: r.model,
      modelLabel: r.modelLabel || (r.name ? `${r.name} · ${r.model || ''}` : ''),
      latencyMs: r.latencyMs,
      usage: r.usage,
      attempts: r.attempts,
      raw: String(r.content || '').slice(0, 4000)
    }
    if (!r.ok || r.offline || !r.content) {
      writeMonologueRun({ ...base, ok: false, error: r.offline ? 'offline' : r.error || 'empty' })
      return null
    }
    const sanitized = sanitizeMonologueResult(r.content, { minLength: 3, selfNames: selfNames() })
    const text = sanitized.text
    if (!text) {
      writeMonologueRun({ ...base, ok: false, error: `rejected: ${sanitized.reason}` })
      return null
    }
    writeMonologueRun({ ...base, ok: true, text })
    return text
  } catch {
    return null
  }
}

// 同一句 30 分钟内不重复（§38.4）；整个池都说过了，这一轮就安静，不硬凑
const lastSaidAt = new Map()
const LINE_COOLDOWN = 30 * 60 * 1000

function pickLine(pool, now = Date.now(), allowRepeat = false) {
  const fresh = pool.filter((t) => now - (lastSaidAt.get(t) || 0) > LINE_COOLDOWN)
  if (!fresh.length) {
    // 自主说话：都说过就安静。用户主动点它：挑最久没说的回一句，别点了没反应。
    if (!allowRepeat) return null
    const text = pool.reduce((a, b) => ((lastSaidAt.get(a) || 0) <= (lastSaidAt.get(b) || 0) ? a : b))
    lastSaidAt.set(text, now)
    return text
  }
  const text = fresh[Math.floor(Math.random() * fresh.length)]
  lastSaidAt.set(text, now)
  return text
}
// 动作触发台词：4 秒内不重复触发；同一句 30 分钟内不重复
// force = 点击回应（不等 4 秒、池子空了也回一句）
// manual = 手动命令/预览（仍守 4 秒防刷、池子空了也回一句）
  function maybeBubbleFor(sem, force = false, manual = false) {
  if (!sem || sem === 'state.idle') return null
  const now = Date.now()
  if (!force && now - lastBubbleAt < 4000) return null
  // 新形象/新语义没有专属台词时用兜底，保证"动作有话说"
  const FALLBACK_STATE = ['……', '嗯', '待着', '在呢']
  const FALLBACK_EMOTE = ['嘿', '嗯？', '看我看我', '嘿嘿']
  const customLines = getActionLines()
  const actionLines = customLines && Array.isArray(customLines[sem]) ? customLines[sem] : null
  const pool =
    actionLines && actionLines.length
      ? actionLines
      : sem === 'state.sleep'
        ? SLEEP_LINES[getSleepKind() === 'night' ? 'night' : 'nap']
        : LINES[sem] && LINES[sem].length
          ? LINES[sem]
          : sem.startsWith('state.')
            ? FALLBACK_STATE
            : FALLBACK_EMOTE
  const text = pickLine(pool, now, force || manual)
  if (!text) return null
  lastBubbleAt = now
  bubbleCtl.showBubble(text, 2600, false, force || manual ? 2 : 1)
  return text
}

function normalizeActionLines(value) {
  const source = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? [value]
      : []
  const out = []
  for (const item of source) {
    if (item && typeof item === 'object') {
      const nested = item.line ?? item.text ?? item.content
      if (nested != null) {
        for (const line of normalizeActionLines([nested])) {
          if (!out.includes(line)) out.push(line)
        }
        if (out.length >= 5) break
        continue
      }
    }
    let text = String(item ?? '').trim()
    text = text
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
      .replace(/^\s*(?:[-*•]\s*|\d+[.、)]\s*)/, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text) continue
    const chars = Array.from(text)
    if (chars.length > 60) text = chars.slice(0, 60).join('')
    if (!out.includes(text)) out.push(text)
    if (out.length >= 5) break
  }
  return out
}

function parseGeneratedActionLines(content) {
  let text = String(content ?? '').trim()
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  let data
  try {
    data = JSON.parse(text)
  } catch {
    const starts = [text.indexOf('{'), text.indexOf('[')].filter((index) => index >= 0)
    const start = starts.length ? Math.min(...starts) : -1
    const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'))
    if (start < 0 || end <= start) throw new Error('模型返回的台词格式无法解析')
    data = JSON.parse(text.slice(start, end + 1))
  }
  const out = {}
  const add = (semantic, value) => {
    if (typeof semantic !== 'string' || !semantic) return
    const lines = normalizeActionLines(value)
    if (lines.length) out[semantic] = lines
  }
  const addItem = (item) => {
    if (!item || typeof item !== 'object') return
    const semantic = item.semantic || item.id
    if (semantic) add(semantic, item.lines ?? item.text ?? item.dialogues)
  }
  if (Array.isArray(data)) {
    for (const item of data) addItem(item)
  } else if (data && typeof data === 'object') {
    const list = Array.isArray(data.actions)
      ? data.actions
      : Array.isArray(data.items)
        ? data.items
        : Array.isArray(data.results)
          ? data.results
          : null
    if (list) {
      for (const item of list) addItem(item)
    } else if (data.lines && typeof data.lines === 'object') {
      for (const [semantic, value] of Object.entries(data.lines)) add(semantic, value)
    } else {
      for (const [semantic, value] of Object.entries(data)) {
        if (typeof value === 'string' || Array.isArray(value)) add(semantic, value)
      }
    }
  }
  return out
}

async function generateActionLines(actions = [], meta = {}, options = {}) {
  if (!isModelEnabled()) return { ok: false, error: '当前没有启用模型' }
  const list = (Array.isArray(actions) ? actions : []).filter(
    (action) =>
      action &&
      typeof action.semantic === 'string' &&
      action.semantic &&
      typeof action.name === 'string' &&
      action.name.trim()
  )
  if (!list.length) return { ok: false, error: '没有可生成台词的动作' }
  const startedMs = Date.now()
  const generated = {}
  const calls = []
  let pending = list.slice()
  let lastError = ''
  let batchNumber = 0
  const emitProgress = () => {
    try {
      options.onProgress?.({
        generated: Object.keys(generated).length,
        total: list.length,
        calls: calls.length,
        batch: batchNumber
      })
    } catch {}
  }

  function finishRun(result) {
    const finishedMs = Date.now()
    const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
    let hasUsage = false
    for (const call of calls) {
      if (!call.usage || typeof call.usage !== 'object') continue
      hasUsage = true
      for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
        if (Number.isFinite(Number(call.usage[key]))) usage[key] += Number(call.usage[key])
      }
    }
    const first = calls.find((call) => call.modelLabel || call.model) || {}
    writeActionLinesRun({
      ...(meta && typeof meta === 'object' ? meta : {}),
      startedAt: new Date(startedMs).toISOString(),
      finishedAt: new Date(finishedMs).toISOString(),
      durationMs: finishedMs - startedMs,
      ok: !!result.ok,
      error: result.error || '',
      totalActions: list.length,
      generated: Number(result.generated) || 0,
      missing:
        result.missing != null
          ? result.missing
          : Math.max(0, list.length - (Number(result.generated) || 0)),
      modelId: first.modelId || '',
      modelName: first.modelName || '',
      model: first.model || '',
      modelLabel: first.modelLabel || '',
      latencyMs: finishedMs - startedMs,
      usage: hasUsage ? usage : null,
      attemptCount: calls.length,
      calls
    })
    return result
  }

  for (let round = 0; round < 2 && pending.length; round += 1) {
    const missing = []
    for (let i = 0; i < pending.length; i += 20) {
      const batch = pending.slice(i, i + 20)
      batchNumber += 1
      const payload = batch.map((action) => ({
        semantic: action.semantic,
        name: action.name,
        ...(Array.isArray(action.pools) && action.pools.length
          ? { pools: action.pools }
          : {}),
        ...(Array.isArray(action.holidays) && action.holidays.length
          ? { holidays: action.holidays }
          : {})
      }))
      const system = [
        personaPrompt ? personaPrompt() : '',
        '你是桌宠的动作台词生成器。请严格根据每个动作的名称，为它生成 3 条很短的中文气泡台词。',
        '要求：每条 2 到 16 个字，口语化、自然，像做这个动作时冒出来的一句短话；不要重复；不要解释动作；不要加引号；不要使用括号动作描写；不要编号。',
        'pools 中的 daily 表示日常随机触发，festival 表示节日限定触发，节日台词可以更贴合对应的节日；click 表示点击回应，drag 表示被鼠标拖拽，sleep 表示入睡/睡眠/醒来，这些按对应互动场景写短句。',
        '只输出一个 JSON 数组，不要 markdown，不要额外文字。数组元素格式：{"semantic":"原样返回动作 semantic","lines":["台词1","台词2","台词3"]}。'
      ]
        .filter(Boolean)
        .join('\n')
      const messages = [
        { role: 'system', content: system },
        { role: 'user', content: '动作列表：\n' + JSON.stringify(payload) }
      ]
      let parsed = null
      for (let attempt = 0; attempt < 2 && !parsed; attempt += 1) {
        const callStartedMs = Date.now()
        let r = null
        try {
          r = await chat.callModel(messages, {
            route: 'chat',
            temperature: 0.8,
            noReasoning: true
          })
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e)
        }
        const call = {
          index: calls.length + 1,
          batch: batchNumber,
          round: round + 1,
          attempt: attempt + 1,
          actions: batch.length,
          actionSemantics: batch.map((action) => action.semantic),
          startedAt: new Date(callStartedMs).toISOString(),
          durationMs: Date.now() - callStartedMs,
          latencyMs: r && Number.isFinite(Number(r.latencyMs)) ? Number(r.latencyMs) : null,
          usage: r && r.usage ? r.usage : null,
          attempts: r && Array.isArray(r.attempts) ? r.attempts : null,
          modelId: r && r.modelId ? r.modelId : '',
          modelName: r && (r.modelName || r.name) ? r.modelName || r.name : '',
          model: r && r.model ? r.model : '',
          modelLabel:
            r && r.modelLabel
              ? r.modelLabel
              : r && r.name
                ? `${r.name}${r.model ? ' · ' + r.model : ''}`
                : '',
          prompt: { system, user: messages[1].content },
          response: r && typeof r.content === 'string' ? r.content.slice(0, 8000) : '',
          ok: false,
          error: ''
        }
        calls.push(call)
        emitProgress()
        if (!r || !r.ok || r.offline || !r.content) {
          call.error =
            r && r.offline ? 'offline' : (r && r.error) || lastError || 'empty'
          lastError = r && r.offline ? '模型离线' : (r && r.error) || '模型没有返回'
          continue
        }
        try {
          parsed = parseGeneratedActionLines(r.content)
          call.ok = true
          call.parsedCount = batch.filter(
            (action) => parsed[action.semantic] || parsed[action.id]
          ).length
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e)
          call.error = 'parse: ' + lastError
        }
      }
      if (!parsed) {
        return finishRun({ ok: false, error: lastError || '模型生成动作台词失败' })
      }
      for (const action of batch) {
        const lines = parsed[action.semantic] || parsed[action.id]
        if (lines && lines.length) generated[action.semantic] = lines
        else missing.push(action)
      }
      emitProgress()
    }
    pending = missing
  }
  const count = Object.keys(generated).length
  if (!count) {
    return finishRun({ ok: false, error: lastError || '模型没有生成有效台词' })
  }
  log(`action lines generated: ${count}/${list.length}`)
  return finishRun({
    ok: true,
    lines: generated,
    generated: count,
    total: list.length,
    missing: list.length - count
  })
}

// 主动说话时播放形象自己的碎碎念动作；形象没有该语义就不硬塞。
function playMonologueAction() {
  if (!petPlay || typeof hasAnim !== 'function' || behavior.sleeping) return false
  if (!hasAnim('emote.mutter')) return false
  try {
    petPlay('emote.mutter', { silentBubble: true })
    return true
  } catch {
    return false
  }
}

// 自主碎碎念：亲密度高 10–20 分钟一次，低则 15–25 分钟；连续 3 条没回应就等用户先开口
function scheduleChatter() {
  if (innerMonologueMode === 'off') {
    clearTimeout(chatterTimer)
    chatterTimer = null
    return
  }
  const unanswered = currentUnansweredCount()
  if (unanswered >= PROACTIVE_NO_REPLY_LIMIT) {
    clearTimeout(chatterTimer)
    chatterTimer = null
    log(`monologue: wait for user reply (unanswered=${unanswered})`)
    return
  }
  const b = Math.max(0, Math.min(1, mood.bond / 100))
  const minMins = 10 + (1 - b) * 5
  const spanMins = 10
  const mins = minMins + Math.random() * spanMins
  clearTimeout(chatterTimer)
  chatterTimer = setTimeout(async () => {
    const now = Date.now()
    if (innerMonologueMode === 'off') return
    const waiting = currentUnansweredCount()
    if (waiting >= PROACTIVE_NO_REPLY_LIMIT) {
      chatterTimer = null
      log(`monologue: wait for user reply (unanswered=${waiting})`)
      return
    }
    if (behavior.sleeping) {
      // 睡着时每半小时才记一次，避免整夜刷日志
      if (now - sleepSkipLoggedAt > 30 * 60 * 1000) {
        sleepSkipLoggedAt = now
        log('monologue: skip (sleeping)')
      }
      scheduleChatter()
      return
    }
    const blocked = behavior.busy || now - lastBubbleAt <= 15000
    if (blocked) {
      // 动作中/刚弹过气泡：1-2 分钟后再试，不要重新排 10-25 分钟
      log('monologue: skip (' + (behavior.busy ? 'busy' : 'recent-bubble') + ')')
      clearTimeout(chatterTimer)
      chatterTimer = setTimeout(() => scheduleChatter(), 60000 + Math.random() * 60000)
      return
    }
    try {
      if (now - lastBubbleAt > 15000) {
        let text = null
        if (innerMonologueMode === 'model') text = await generateModelMonologue(now, waiting)
        if (!text) text = pickMonologue(now, waiting)
        if (text) {
          lastBubbleAt = now
          const action = playMonologueAction()
          try {
            recordChatEntry({ role: 'assistant', content: text, source: 'monologue' })
          } catch {}
          log(
            'monologue: ' +
              innerMonologueMode +
              ' / ' +
              currentMonologueIntent() +
              ' / ' +
              text +
              (action ? ' / action=emote.mutter' : '')
          )
          bubbleCtl.showBubble(text, 3200, false, 2, true)
        } else {
          log('monologue: no text available')
        }
      }
    } catch (e) {
      log('monologue: failed ' + (e && e.message ? e.message : e))
    }
    scheduleChatter()
  }, mins * 60 * 1000)
}

/** 用户发消息或点击/拖动后重新开始计时；未回复计数由聊天记录自动归零。 */
function noteUserEngagement() {
  if (innerMonologueMode === 'off') return
  clearTimeout(chatterTimer)
  chatterTimer = null
  scheduleChatter()
}

ipcMain.on('monologue:set', (_e, mode) => {
  const next = typeof mode === 'string' ? mode : mode ? 'rules' : 'off'
  innerMonologueMode = ['off', 'rules', 'model'].includes(next) ? next : 'rules'
  writeConfig({ innerMonologueMode, innerMonologueEnabled: innerMonologueMode !== 'off' })
  consoleCtl.broadcastConsoleState()
  if (innerMonologueMode !== 'off') {
    scheduleChatter()
    log('monologue: ' + innerMonologueMode)
  } else {
    clearTimeout(chatterTimer)
    chatterTimer = null
    log('monologue: off')
  }
})

ipcMain.handle('monologue:test', async () => {
  if (innerMonologueMode === 'off') return { ok: false, error: '主动说话已关闭' }
  let modelFailed = false
  let text = null
  if (innerMonologueMode === 'model') {
    text = await generateModelMonologue()
    if (!text) modelFailed = true
  }
  if (!text) text = pickMonologue()
  if (!text) return { ok: false, error: modelFailed ? '模型没有返回，规则台词也用完了' : '没有可用台词' }
  lastBubbleAt = Date.now()
  playMonologueAction()
  bubbleCtl.showBubble(text, 3200, false, 2, true)
  return { ok: true, text, mode: innerMonologueMode, fallback: modelFailed }
})

  return {
    rememberEvent,
    generateInteractionReply,
    maybeBubbleFor,
    scheduleChatter,
    noteUserEngagement,
    applyConfig,
    getMode,
    generateActionLines
  }
}
