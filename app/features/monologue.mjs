import { ipcMain } from 'electron'
import {
  buildMemoryContext,
  countUnansweredProactiveMessages,
  latestDailySummary,
  recentChatMessages
} from '../stores/memory-store.mjs'
import { mood } from '../stores/mood.mjs'
import { currentNightClock } from '../stores/schedule.mjs'
import { writeMonologueRun } from '../stores/run-files.mjs'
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
const LINES = {
  'state.walk': ['走走～', '溜达一圈', '出去转转'],
  'emote.think': ['在想事情…', '嗯……', '让我想想'],
  'emote.play': ['玩一会儿', '嘿嘿'],
  'emote.eat': ['开饭啦', '好次！', '嘿嘿，吃一口'],
  'emote.work': ['开始干活', '写写写'],
  'emote.happy': ['嗯？', '摸摸头～', '在呢在呢', '怎么啦', '戳我干嘛', '本鱼在'],
  'emote.shy': ['别、别摸啦', '呜…'],
  'emote.excited': ['哇！', '好耶！'],
  'emote.laugh': ['哈哈哈', '痒、痒！'],
  'emote.angry': ['哼！', '不跟你好了'],
  'emote.stretch': ['伸个懒腰～', '啊——'],
  'emote.yawn': ['困了…', '哈啊——'],
  'emote.mutter': ['碎碎念中…', '咕噜咕噜'],
  'emote.dance': ['跳一个～', '哒哒哒'],
  'emote.spin': ['转圈圈', '看我看我'],
  'emote.magic': ['变！', '噗——'],
  'emote.cat': ['撸猫猫', '喵～'],
  'emote.mirror': ['今天也好看', '照照镜子'],
  'emote.hum': ['哼哼～', '♪'],
  'emote.bubble': ['咕噜咕噜', '吐泡泡'],
  'emote.snack': ['偷偷吃一口', '别告诉别人'],
  'emote.game': ['玩会儿魔方', '专心…'],
  'emote.fireworks': ['放烟花！', '嘭！'],
  'emote.kite': ['放风筝～', '飞高点'],
  'emote.work.tired': ['好累…', '唉'],
  'state.sleep.end': ['唔…醒了', '睡饱了'],
  'state.idle': ['……', '发呆中'],
  // 3D 形象已有、但之前没配台词的语义
  'emote.listen': ['在听呢', '你说你说', '竖着耳朵呢'],
  'emote.pet': ['摸摸～', '舒服', '再摸一下'],
  'emote.read': ['看书呢', '这段有意思', '安静看会儿'],
  'emote.write': ['写点东西', '记下来', '码两行'],
  'emote.paint': ['画两笔', '涂个色', '手有点痒'],
  'emote.water': ['浇点水', '喝口水', '润一润'],
  'emote.swing': ['荡一下～', '晃悠晃悠'],
  'emote.fish': ['钓会儿鱼', '鱼呢…'],
  'emote.bench': ['坐会儿', '歇歇脚'],
  'emote.benchread': ['坐这儿看会儿', '晒晒太阳'],
  // 视频形象扩充
  'emote.startle': ['吓我一跳', '哎哟'],
  'emote.jump': ['蹦一个', '跳跳'],
  'emote.violin': ['拉一段～', '好听吗'],
  'emote.whale': ['鲸鱼摆尾', '大尾巴'],
  'emote.work.celebrate': ['搞定！', '收工'],
  'emote.count': ['数数…', '一、二、三'],
  'emote.crab': ['横着走', '螃蟹步'],
  'emote.walk.fast': ['快走快走', '赶时间'],
  'emote.snowman': ['堆个雪人', '下雪了'],
  'emote.dance.cute': ['晃晃脑袋', '转个圈圈'],
  'emote.dance.swing': ['扭一扭～', '晃呀晃'],
  'emote.squat': ['蹲一下', '缩成一团'],
  'emote.knock': ['敲敲桌子', '咚咚'],
  'emote.chess': ['下盘棋？', '将军！'],
  'emote.summon': ['召唤！', '出来吧'],
  'emote.flute': ['吹一段～', '好听吗'],
  'emote.rich': ['发财啦', '钱包鼓鼓'],
  'emote.poor': ['没钱了…', '省着点'],
  'emote.work.busy': ['忙忙忙', '稍等一下'],
  'emote.brush': ['刷牙牙', '咕噜咕噜'],
  'emote.dragged': ['放我下来～', '晕了晕了'],
  'emote.collide': ['哎哟', '撞到啦']
}

// 午睡和夜眠分开说，午睡不说“晚安”
const SLEEP_LINES = {
  nap: ['困了，眯一会儿…', '小睡一会儿…'],
  night: ['晚安…', '先睡了，晚安']
}

// 内心独白（规则层，P2）：不调模型，按精力/心情/亲密/时间选台词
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
    '唉…鱼生艰难'
  ],
  highMood: [
    '今天心情不错',
    '想唱歌～',
    '感觉能游一整圈',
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
    '鱼生无聊啊',
    '要不要摸摸我',
    '水有点凉',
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
  const pool =
    sem === 'state.sleep'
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
          bubbleCtl.showBubble(text, 3200, false, 2)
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
  bubbleCtl.showBubble(text, 3200, false, 2)
  return { ok: true, text, mode: innerMonologueMode, fallback: modelFailed }
})

  return {
    rememberEvent,
    generateInteractionReply,
    maybeBubbleFor,
    scheduleChatter,
    noteUserEngagement,
    applyConfig,
    getMode
  }
}
