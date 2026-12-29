import { useEffect, useRef, useState } from 'react'
import {
  api,
  type ChatDebug,
  type ChatHistoryItem,
  type ChatKnowledgeRef,
  type ChatMessage,
  type ChatWebRef,
  type ModelChatResult,
  type StickerInfo,
  type TaskConfirmRequest,
  type TaskEvent,
  type TaskQueueState,
  type VoiceAudioMeta
} from '../api'
import PromptEditorModal from '../components/PromptEditorModal'
import { ChatDebugPanel } from '../components/ModelDebug'
import ChatSources from '../components/ChatSources'
import ChatHistoryModal from '../components/ChatHistoryModal'
import VoiceBubble from '../components/VoiceBubble'
import { useVoiceController } from '../hooks/useVoiceController'
import type { VoiceMessagePayload } from '../lib/voice-controller'
import { appendTranscript, describeVoiceError, encodeWavBase64 } from '../lib/voice'

type Bubble = {
  id: number
  role: 'user' | 'assistant'
  content: string
  meta?: string
  result?: ModelChatResult
  sticker?: StickerInfo | NonNullable<ChatHistoryItem['sticker']>
  audio?: VoiceAudioMeta | null
  task?: boolean
  debug?: ChatDebug
  knowledgeRefs?: ChatKnowledgeRef[]
  webRefs?: ChatWebRef[]
}

type ChatDisplayItem = Pick<
  ChatHistoryItem,
  'role' | 'content' | 'sticker' | 'audio' | 'debug' | 'knowledgeRefs' | 'webRefs'
>

function splitReply(text: string): string[] {
  const t = String(text || '').trim()
  if (!t) return []
  // 由模型自己决定怎么拆：一行一条消息，没换行就是一条
  const lines = t
    .split(/\r?\n+/)
    .map((x) => x.trim())
    .filter(Boolean)
  if (lines.length <= 1) return [t]
  if (lines.length > 3) lines.splice(2, lines.length - 2, lines.slice(2).join(' '))
  return lines
}

let seq = 0
const HISTORY_LIMIT = 20
const WELCOME: Bubble = {
  id: ++seq,
  role: 'assistant',
  content: '在呢，想聊什么？也可以让我记点事、看看屏幕。'
}

function historyToBubbles(items: ChatDisplayItem[]): Bubble[] {
  const bubbles: Bubble[] = []
  for (const m of items) {
    if (m.role !== 'user' && m.role !== 'assistant') continue
    if (m.role === 'assistant') {
      // 模型把回复拆成 1-3 条发送，库里仍是一条带换行的 assistant 消息；
      // 恢复历史时按同一规则拆回多个气泡，避免切页后合并成一条。
      const parts = splitReply(m.content)
      for (let i = 0; i < parts.length; i++) {
        bubbles.push({
          id: ++seq,
          role: 'assistant',
          content: parts[i],
          debug: i === 0 ? m.debug : undefined,
          knowledgeRefs: i === 0 ? m.knowledgeRefs : undefined,
          webRefs: i === 0 ? m.webRefs : undefined
        })
      }
      if (m.sticker && m.sticker.url && !parts.length) {
        bubbles.push({
          id: ++seq,
          role: 'assistant',
          content: '',
          sticker: m.sticker,
          debug: m.debug,
          knowledgeRefs: m.knowledgeRefs,
          webRefs: m.webRefs
        })
        continue
      }
    } else if (m.content.trim() || m.audio) {
      bubbles.push({
        id: ++seq,
        role: 'user',
        content: m.content,
        audio: m.audio || undefined,
        debug: m.debug,
        meta: m.debug ? chatDebugMeta(m.debug) || undefined : undefined
      })
    }
    if (m.role === 'assistant' && m.sticker && m.sticker.url) {
      bubbles.push({ id: ++seq, role: 'assistant', content: '', sticker: m.sticker })
    }
  }
  return bubbles
}

function chatResultMeta(r: ModelChatResult): string {
  const allCalls = r.debug?.calls || []
  const debugCalls = allCalls.filter((call) => call && call.stage !== 'chat-intent')
  // 意图判断已经挂在用户消息下面，回复自己的耗时/速度/token 只算后面的调用；
  // 如果结果里只剩意图调用，也不能用 r 上的意图用量兜底。
  const intentOnly = allCalls.length > 0 && debugCalls.length === 0
  const completionTotal = debugCalls.reduce((n, c) => n + (Number(c.completionTokens) || 0), 0)
  const totalLatency =
    debugCalls.reduce((n, c) => n + (Number(c.latencyMs) || 0), 0) ||
    (intentOnly ? 0 : r.latencyMs || 0)
  const replyTokens = completionTotal || (intentOnly ? 0 : r.usage?.completion_tokens || 0)
  const tps =
    replyTokens && totalLatency ? (replyTokens / (totalLatency / 1000)).toFixed(1) : ''
  const modelLabel = r.model && r.model !== r.name ? `${r.name || r.modelId} · ${r.model}` : r.name || r.modelId
  return r.disabled
    ? '模型调用已关闭 · 离线模式'
    : r.offline
      ? r.offlineReason === 'no-model'
        ? '离线模式 · 未选择可用模型'
        : '离线模式 · 联网和本地都不可用'
      : [
          modelLabel,
          totalLatency ? `${Math.round(totalLatency)} ms` : '',
          tps ? `${tps} tok/s` : '',
          replyTokens ? `回复 ${replyTokens} tok` : '',
          r.attempts && r.attempts.length > 1
            ? r.attempts.map((a) => `${a.name}${a.ok ? '✓' : '✗'}`).join(' → ')
            : ''
        ]
          .filter(Boolean)
          .join(' · ')
}

/** 意图判断调用已经挂在用户消息下面，回复自己的详情里不再重复显示。 */
function withoutIntentDebug(debug?: ChatDebug): ChatDebug | undefined {
  if (!debug) return undefined
  const calls = (debug.calls || []).filter((call) => call && call.stage !== 'chat-intent')
  if (!calls.length) return undefined
  return { ...debug, calls }
}

/** 用户消息下显示意图判断那一次调用的模型、耗时、速度和 token 摘要。 */
function chatDebugMeta(debug?: ChatDebug): string {
  const calls = debug?.calls || []
  if (!calls.length) return ''
  const first = calls[0]
  const completionTotal = calls.reduce((n, call) => n + (Number(call.completionTokens) || 0), 0)
  const totalLatency = calls.reduce((n, call) => n + (Number(call.latencyMs) || 0), 0)
  const tps =
    completionTotal && totalLatency
      ? (completionTotal / (totalLatency / 1000)).toFixed(1)
      : ''
  const modelLabel =
    first.modelLabel && first.model && first.model !== first.modelLabel
      ? `${first.modelLabel} · ${first.model}`
      : first.modelLabel || first.model || first.modelId || ''
  return [
    modelLabel,
    totalLatency ? `${Math.round(totalLatency)} ms` : '',
    tps ? `${tps} tok/s` : '',
    completionTotal ? `回复 ${completionTotal} tok` : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

export default function Chat({
  chatSpeakReply = false,
  active = false,
  personaName = ''
}: {
  chatSpeakReply?: boolean
  active?: boolean
  personaName?: string
}) {
  const [messages, setMessages] = useState<Bubble[]>([])
  const [historyLoading, setHistoryLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const [text, setText] = useState('')
  const [taskCancelBusy, setTaskCancelBusy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [speakReply, setSpeakReply] = useState(chatSpeakReply)
  const [showDebug, setShowDebug] = useState(() => {
    try {
      const saved = localStorage.getItem('feiyu.showModelDebugDetails')
      return saved === '1'
    } catch {
      return false
    }
  })
  const [taskStatus, setTaskStatus] = useState('')
  const [taskQueue, setTaskQueue] = useState<TaskQueueState>({ ok: true, running: null, queued: [] })
  const [taskQueueOpen, setTaskQueueOpen] = useState(false)
  const [confirmReq, setConfirmReq] = useState<TaskConfirmRequest | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [promptOpen, setPromptOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [callMenuOpen, setCallMenuOpen] = useState(false)
  const [voiceMsgSending, setVoiceMsgSending] = useState(false)
  const [voicePartial, setVoicePartial] = useState('')
  const [voiceMsgAction, setVoiceMsgAction] = useState<'send' | 'transcribe' | null>(null)
  const [notice, setNotice] = useState('')
  const noticeTimer = useRef<number | null>(null)
  const messagesRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const lastVoiceStatusRef = useRef('')
  const lastVoiceMsgStatusRef = useRef('')
  const moreRef = useRef<HTMLDivElement | null>(null)
  const callRef = useRef<HTMLDivElement | null>(null)
  const didFocusScroll = useRef(false)
  const inFlightRef = useRef(0)
  const queuedTasks = taskQueue.queued || []
  const taskActive = queuedTasks.length > 0 || taskQueue.running?.owner === 'task'

  useEffect(() => {
    setSpeakReply(chatSpeakReply)
  }, [chatSpeakReply])

  useEffect(() => {
    return () => {
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
    }
  }, [])

  function notifyNotice(text: string) {
    setNotice(text)
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 3500)
  }

  function focusTextarea() {
    window.setTimeout(() => {
      const ta = textareaRef.current
      if (!ta) return
      ta.focus()
      const end = ta.value.length
      try {
        ta.setSelectionRange(end, end)
      } catch {}
    }, 0)
  }

  const voice = useVoiceController(
    {
      mode: 'text',
      onTranscript: (transcript) => {
        setVoicePartial('')
        setText((prev) => appendTranscript(prev, transcript))
        focusTextarea()
      },
      onPartial: (text) => setVoicePartial(text)
    },
    active
  )
  const voiceMsg = useVoiceController(
    {
      mode: 'message',
      onVoiceMessage: (payload) => {
        void sendVoiceMessage(payload)
      },
      onVoiceTranscript: ({ text }) => {
        setText((prev) => appendTranscript(prev, text))
        setVoiceMsgAction(null)
        focusTextarea()
      }
    },
    active
  )

  useEffect(() => {
    const status = voice.state.status
    if (!status) {
      lastVoiceStatusRef.current = ''
      return
    }
    if (lastVoiceStatusRef.current === status) return
    lastVoiceStatusRef.current = status
    notifyNotice(status)
  }, [voice.state.status])

  useEffect(() => {
    const status = voiceMsg.state.status
    if (!status) {
      lastVoiceMsgStatusRef.current = ''
      return
    }
    if (lastVoiceMsgStatusRef.current === status) return
    lastVoiceMsgStatusRef.current = status
    notifyNotice(status)
  }, [voiceMsg.state.status])

  useEffect(() => {
    if (voice.state.phase !== 'recording' && voice.state.phase !== 'transcribing') {
      setVoicePartial('')
    }
  }, [voice.state.phase])

  useEffect(() => {
    if (voiceMsg.state.phase !== 'recording' && voiceMsg.state.phase !== 'transcribing') {
      setVoiceMsgAction(null)
    }
  }, [voiceMsg.state.phase])

  useEffect(() => {
    const textActive = voice.state.phase === 'recording' || voice.state.starting
    const msgActive = voiceMsg.state.phase === 'recording' || voiceMsg.state.starting
    if (!textActive && !msgActive) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (textActive) voice.cancel()
      else if (msgActive) voiceMsg.cancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [voice.state.phase, voice.state.starting, voiceMsg.state.phase, voiceMsg.state.starting])

  useEffect(() => {
    if (!moreOpen && !callMenuOpen) return
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (moreOpen && !promptOpen && !moreRef.current?.contains(target)) setMoreOpen(false)
      if (callMenuOpen && !callRef.current?.contains(target)) setCallMenuOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [moreOpen, callMenuOpen, promptOpen])

  useEffect(() => {
    if (!moreOpen && !callMenuOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (!promptOpen) setMoreOpen(false)
      setCallMenuOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [moreOpen, callMenuOpen, promptOpen])

  useEffect(() => {
    if (typeof api.onTaskEvent !== 'function') return
    api.onTaskEvent((ev: TaskEvent) => {
      if (ev.type === 'plan') {
        const names = (ev.steps || []).map((s, i) => `${i + 1}. ${s.name || s.skillId}`).join('\n')
        const planLabel =
          ev.mode === 'offline' || ev.mode === 'static'
            ? '离线单步'
            : ev.mode === 'computer-use'
              ? '电脑操作'
              : ev.mode === 'mixed'
                ? '混合任务'
            : ev.revision
              ? `任务修正（第 ${ev.revision} 次）`
              : '模型编排'
        setMessages((old) => [
          ...old,
          {
            id: ++seq,
            role: 'assistant',
            content: `任务计划（${planLabel}）：\n${names}`,
            meta: '任务计划',
            task: true
          }
        ])
      } else if (ev.type === 'progress') {
        setTaskStatus(ev.text)
      } else if (ev.type === 'message') {
        const parts = splitReply(ev.text)
        if (parts.length) {
          setMessages((old) => [
            ...old,
              ...parts.map((part, i) => ({
                id: ++seq,
                role: 'assistant' as const,
                content: part,
                meta: i === 0 ? ev.meta || '任务' : undefined
              }))
          ])
        }
      } else if (ev.type === 'confirm') {
        setConfirmReq(ev.request)
        setTaskStatus(ev.request.question)
      } else if (ev.type === 'queue') {
        void api
          .getTaskQueue()
          .then((q) => {
            if (q) setTaskQueue(q)
          })
          .catch(() => {})
      }
    })
  }, [])

  useEffect(() => {
    if (typeof api.onChatSticker !== 'function') return
    api.onChatSticker((update) => {
      const sticker = update && update.sticker
      if (!sticker || !sticker.url) return
      setMessages((old) => [
        ...old,
        { id: ++seq, role: 'assistant', content: '', sticker }
      ])
    })
  }, [])

  useEffect(() => {
    if (typeof api.onChatMessage !== 'function') return
    api.onChatMessage((ev) => {
      if (!ev) return
      if (ev.type === 'intent') {
        const content = String(ev.content || '')
        if (!content || !ev.debug) return
        setMessages((old) => {
          for (let i = old.length - 1; i >= 0; i--) {
            if (old[i].role === 'user' && old[i].content === content) {
              const next = old.slice()
              next[i] = { ...old[i], debug: ev.debug, meta: chatDebugMeta(ev.debug) || undefined }
              return next
            }
          }
          return old
        })
        return
      }
      if (ev.type === 'user') {
        const content = String(ev.content || '').trim()
        if (!content) return
        setMessages((old) => [...old, { id: ++seq, role: 'user', content }])
        return
      }
      if (ev.type !== 'assistant' || !ev.result) return
      const r = ev.result
      const debug = withoutIntentDebug(r.debug)
      const next = historyToBubbles([
        {
          role: 'assistant',
          content: String(r.content || ''),
          sticker: r.sticker || null,
          debug,
          knowledgeRefs: r.knowledgeRefs,
          webRefs: r.webRefs
        }
      ])
      if (!next.length) return
      if (String(r.content || '').trim()) next[0].meta = chatResultMeta(r)
      setMessages((old) => [...old, ...next])
    })
  }, [])

  useEffect(() => {
    let alive = true
    const load = () => {
      void api
        .getTaskQueue()
        .then((q) => {
          if (alive && q) setTaskQueue(q)
        })
        .catch(() => {})
    }
    load()
    const timer = window.setInterval(load, 1500)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])

  // 任务真正结束后再清掉确认面板，避免并发的普通聊天把正在等待确认的控件清掉
  useEffect(() => {
    if (!taskQueue.running && queuedTasks.length === 0) setConfirmReq(null)
  }, [taskQueue.running, queuedTasks.length])

  useEffect(() => {
    if (queuedTasks.length === 0) setTaskQueueOpen(false)
  }, [queuedTasks.length])

  function scrollToBottom() {
    const el = messagesRef.current
    if (!el) return
    // 直接滚到容器最底，不依赖底部锚点的 scrollIntoView（锚点和 flex gap 会让滚动条差一截）。
    el.scrollTop = el.scrollHeight
  }

  useEffect(() => {
    if (!active) return
    // 控制台关闭后重开/切回聊天页时，DOM 刚显示出来，等一帧再滚到底部
    const frame = window.requestAnimationFrame(scrollToBottom)
    return () => window.cancelAnimationFrame(frame)
  }, [messages, busy, pending, active])

  // 控制台窗口隐藏后再显示，第一次获得焦点时也兜底滚到底部
  useEffect(() => {
    if (!active) return
    const onFocus = () => {
      if (didFocusScroll.current) return
      didFocusScroll.current = true
      window.requestAnimationFrame(scrollToBottom)
    }
    if (document.hasFocus()) onFocus()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [active])

  // 请求还没返回时如果重新打开/切回聊天页，历史接口会带 pending；
  // 每秒查一次，返回后把回复补上，不用再手动刷新。
  useEffect(() => {
    if (!pending) return
    let alive = true
    const timer = window.setInterval(() => {
      void api
        .getChatHistory(HISTORY_LIMIT)
        .then((r) => {
          if (!alive || !r.ok) return
          const bubbles = historyToBubbles(r.items || [])
          setMessages(bubbles.length ? bubbles : [WELCOME])
          setPending(!!r.pending)
        })
        .catch(() => {})
    }, 1000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [pending])

  useEffect(() => {
    let alive = true
    if (typeof api.getChatHistory !== 'function') {
      setMessages([WELCOME])
      setHistoryLoading(false)
      setPending(false)
      return () => {
        alive = false
      }
    }
    void api
      .getChatHistory(HISTORY_LIMIT)
      .then((r) => {
        if (!alive) return
        const bubbles = historyToBubbles(r.ok && r.items ? r.items : [])
        setMessages(bubbles.length ? bubbles : [WELCOME])
        setPending(!!r.pending)
      })
      .catch(() => {
        if (alive) setMessages([WELCOME])
      })
      .finally(() => {
        if (alive) setHistoryLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  async function send() {
    const content = text.trim()
    if (!content) return
    await submitUserMessage(content, { clearInput: true })
  }

  async function submitUserMessage(
    content: string,
    options: { audio?: VoiceAudioMeta; clearInput?: boolean } = {}
  ) {
    if (!content || historyLoading || confirmReq) return
    if ((busy || pending) && !taskActive) return
    const user: Bubble = {
      id: ++seq,
      role: 'user',
      content,
      ...(options.audio ? { audio: options.audio } : {})
    }
    const next = [...messages, user]
    setMessages(next)
    if (options.clearInput !== false) setText('')
    inFlightRef.current += 1
    setBusy(true)
    setTaskStatus('')
    try {
      const history: ChatMessage[] = next
        .filter((m) => (m.content.trim() || m.audio) && !m.task)
        .slice(-20)
        .map((m) => ({
          role: m.role,
          content: m.content,
          ...(m.audio ? { audio: m.audio } : {})
        }))
      const r = await api.chatSend(history, 'chat')
      if (!r.ok) {
        setMessages((old) => [
          ...old,
          { id: ++seq, role: 'assistant', content: `没连上模型：${r.error || '未知错误'}`, meta: '发送失败' }
        ])
        return
      }
      const meta = chatResultMeta(r)
      const debug = withoutIntentDebug(r.debug)
      const parts = splitReply(r.content || '')
      for (let i = 0; i < parts.length; i++) {
        if (i > 0) await new Promise((resolve) => window.setTimeout(resolve, 450 + Math.random() * 750))
        setMessages((old) => [
          ...old,
          {
            id: ++seq,
            role: 'assistant',
            content: parts[i],
            meta: i === 0 ? meta : undefined,
            result: i === 0 ? r : undefined,
            debug: i === 0 ? debug : undefined,
            knowledgeRefs: i === 0 ? r.knowledgeRefs : undefined,
            webRefs: i === 0 ? r.webRefs : undefined
          }
        ])
      }
      if (r.sticker) {
        const sticker = r.sticker
        await new Promise((resolve) => window.setTimeout(resolve, 500 + Math.random() * 500))
        setMessages((old) => [...old, { id: ++seq, role: 'assistant', content: '', sticker }])
      }
      if (speakReply && r.content && !r.task?.finalSpeechHandled) api.speak(r.content)
    } finally {
      inFlightRef.current = Math.max(0, inFlightRef.current - 1)
      if (inFlightRef.current === 0) {
        setBusy(false)
        setTaskStatus('')
        setConfirmReq(null)
        setConfirmBusy(false)
      }
    }
  }

  async function sendVoiceMessage(payload: VoiceMessagePayload) {
    if (!payload?.text || !payload.chunks?.length) return
    if ((busy || pending) && !taskActive) {
      notifyNotice('正在回复，稍后再发语音消息')
      return
    }
    setVoiceMsgSending(true)
    try {
      const audioBase64 = encodeWavBase64(payload.chunks)
      const saved = await api.saveVoiceMessage(audioBase64)
      if (!saved.ok || !saved.audio) {
        notifyNotice(saved.error || '语音消息保存失败')
        return
      }
      void submitUserMessage(payload.text, { audio: saved.audio, clearInput: false })
    } catch (error) {
      notifyNotice(describeVoiceError(error))
    } finally {
      setVoiceMsgSending(false)
    }
  }

  async function cancelQueued(id: string) {
    try {
      await api.cancelQueuedTask(id)
    } catch {}
    try {
      const q = await api.getTaskQueue()
      if (q) setTaskQueue(q)
    } catch {}
  }

  async function cancelTaskAnswer() {
    if (taskCancelBusy) return
    setTaskCancelBusy(true)
    try {
      const r = await api.taskStop()
      if (!r.ok) {
        notifyNotice(r.error || '取消失败')
        return
      }
      try {
        const q = await api.getTaskQueue()
        if (q) setTaskQueue(q)
      } catch {}
      notifyNotice('已取消当前任务')
    } catch (e) {
      notifyNotice(e instanceof Error ? e.message : String(e))
    } finally {
      setTaskCancelBusy(false)
    }
  }

  async function answerConfirm(decision: string) {
    if (!confirmReq || confirmBusy) return
    setConfirmBusy(true)
    try {
      const r = await api.taskConfirm(confirmReq.id, decision)
      if (!r.ok) {
        setMessages((old) => [
          ...old,
          {
            id: ++seq,
            role: 'assistant',
            content: `确认失败：${r.error || '确认已过期'}`,
            meta: '任务确认',
            task: true
          }
        ])
        return
      }
      setConfirmReq(null)
    } finally {
      setConfirmBusy(false)
    }
  }

  const voiceRecording = voice.state.phase === 'recording'
  const voiceMsgRecording = voiceMsg.state.phase === 'recording'
  const voiceActive =
    voice.state.starting ||
    voice.state.phase === 'recording' ||
    voice.state.phase === 'transcribing'
  const voiceMsgActive =
    voiceMsg.state.starting ||
    voiceMsg.state.phase === 'recording' ||
    voiceMsg.state.phase === 'transcribing'
  const voiceDisabled =
    (voice.state.phase === 'idle' && !voice.state.modelReady) ||
    voice.state.starting ||
    voice.state.phase === 'transcribing' ||
    voiceMsgActive ||
    voiceMsgSending
  const voiceMsgDisabled =
    !voiceMsg.state.modelReady ||
    voiceMsg.state.starting ||
    voiceMsg.state.phase === 'transcribing' ||
    voiceActive ||
    voiceMsgSending ||
    ((busy || pending) && !taskActive)
  const voiceAriaLabel = voice.state.starting
    ? '正在打开麦克风'
    : voice.state.phase === 'transcribing'
      ? '正在转写'
      : voiceRecording
        ? '停止录音并转写'
        : '开始语音输入'
  const voiceMsgAriaLabel = voiceMsg.state.starting
    ? '正在打开麦克风'
    : voiceMsg.state.phase === 'transcribing'
      ? '正在转写语音消息'
      : voiceMsgRecording
        ? '停止并发送语音'
        : '发送语音'
  const interimText =
    voice.state.phase === 'recording' || voice.state.phase === 'transcribing' ? voicePartial : ''
  const composerValue = interimText ? appendTranscript(text, interimText) : text
  return (
    <section className="page chat-page">
      <header className="chat-topbar">
        <div className="chat-topbar-title" title={personaName || '桌宠'}>
          {personaName || '桌宠'}
        </div>
        <div className="chat-topbar-actions">
          <button
            type="button"
            className="chat-icon-btn"
            aria-label="聊天记录"
            title="聊天记录"
            onClick={() => {
              setMoreOpen(false)
              setCallMenuOpen(false)
              setHistoryOpen(true)
            }}
          >
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 5h16v11H9.5L5 19.5V16H4z" />
              <path d="M8 9h8M8 12h5" />
            </svg>
          </button>
          <div className="chat-menu-anchor" ref={callRef}>
            <button
              type="button"
              className="chat-icon-btn"
              aria-label="语音通话和视频通话"
              title="语音通话 / 视频通话"
              aria-expanded={callMenuOpen}
              onClick={() => {
                setCallMenuOpen((open) => !open)
                setMoreOpen(false)
              }}
            >
              <svg
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6.6 3.8 9 3.5c.5 0 .9.3 1 .8l.7 3.1c.1.4 0 .8-.3 1L8.8 9.8a14 14 0 0 0 5.4 5.4l1.4-1.6c.3-.3.6-.4 1-.3l3.1.7c.5.1.8.5.8 1l-.3 2.4c-.1.7-.7 1.2-1.4 1.1C11 18.7 5.3 13 4.2 5.2c-.1-.7.4-1.3 1.1-1.4z" />
              </svg>
            </button>
            {callMenuOpen && (
              <div className="chat-popover chat-call-menu" role="menu">
                <button
                  type="button"
                  className="chat-menu-row"
                  role="menuitem"
                  onClick={() => {
                    setCallMenuOpen(false)
                    notifyNotice('语音通话功能后续会做')
                  }}
                >
                  <span className="chat-menu-row-icon" aria-hidden="true">
                    <svg
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M6.6 3.8 9 3.5c.5 0 .9.3 1 .8l.7 3.1c.1.4 0 .8-.3 1L8.8 9.8a14 14 0 0 0 5.4 5.4l1.4-1.6c.3-.3.6-.4 1-.3l3.1.7c.5.1.8.5.8 1l-.3 2.4c-.1.7-.7 1.2-1.4 1.1C11 18.7 5.3 13 4.2 5.2c-.1-.7.4-1.3 1.1-1.4z" />
                    </svg>
                  </span>
                  <span className="chat-menu-label">语音通话</span>
                  <span className="chat-menu-tag">后续</span>
                </button>
                <button
                  type="button"
                  className="chat-menu-row"
                  role="menuitem"
                  onClick={() => {
                    setCallMenuOpen(false)
                    notifyNotice('视频通话等桌宠有视觉能力后再做')
                  }}
                >
                  <span className="chat-menu-row-icon" aria-hidden="true">
                    <svg
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect x="3" y="6" width="12" height="12" rx="2" />
                      <path d="m15 10 6-3v10l-6-3z" />
                    </svg>
                  </span>
                  <span className="chat-menu-label">视频通话</span>
                  <span className="chat-menu-tag">后续</span>
                </button>
              </div>
            )}
          </div>
          <div className="chat-menu-anchor chat-more-anchor" ref={moreRef}>
            <button
              type="button"
              className="chat-icon-btn"
              aria-label="更多"
              title="更多"
              aria-expanded={moreOpen}
              onClick={() => {
                setMoreOpen((open) => !open)
                setCallMenuOpen(false)
              }}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="1.6" />
                <circle cx="12" cy="12" r="1.6" />
                <circle cx="19" cy="12" r="1.6" />
              </svg>
            </button>
            {moreOpen && (
              <div className="chat-popover chat-more-menu" role="menu">
                <button
                  type="button"
                  className="chat-menu-row"
                  role="menuitem"
                  onClick={() => {
                    setPromptOpen(true)
                  }}
                >
                  <span className="chat-menu-label">编辑提示词</span>
                  <span className="chat-menu-arrow" aria-hidden="true">›</span>
                </button>
                <label className="chat-menu-row chat-menu-switch">
                  <span className="chat-menu-label">显示消息详情</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={showDebug}
                    onChange={(e) => {
                      const on = e.target.checked
                      setShowDebug(on)
                      try {
                        localStorage.setItem('feiyu.showModelDebugDetails', on ? '1' : '0')
                      } catch {}
                    }}
                  />
                </label>
                <label className="chat-menu-row chat-menu-switch">
                  <span className="chat-menu-label">朗读回复</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={speakReply}
                    onChange={(e) => {
                      const on = e.target.checked
                      setSpeakReply(on)
                      api.setChatSpeakReply(on)
                    }}
                  />
                </label>
                <div className="chat-menu-note">
                  聊天记录只保存在本机；让桌宠动手前会先征求你的同意。
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="chat-box">
        <div className="chat-messages" ref={messagesRef}>
          {messages.map((m) => (
            <div key={m.id} className={m.role === 'user' ? 'chat-row user' : 'chat-row assistant'}>
              <div className="chat-avatar">{m.role === 'user' ? '你' : '宠'}</div>
              <div className="chat-bubble-wrap">
                {m.audio ? (
                  <VoiceBubble audio={m.audio} transcript={m.content} />
                ) : m.sticker ? (
                  <img className="chat-sticker" src={m.sticker.url} alt={m.sticker.label} />
                ) : (
                  <div className="chat-bubble">{m.content}</div>
                )}
                {m.meta && showDebug && <div className="chat-meta">{m.meta}</div>}
                {showDebug && <ChatSources knowledgeRefs={m.knowledgeRefs} webRefs={m.webRefs} />}
                {m.debug && showDebug && <ChatDebugPanel debug={m.debug} />}
              </div>
            </div>
          ))}
          {(busy || pending) && (
            <div className="chat-row assistant">
              <div className="chat-avatar">宠</div>
              <div className="chat-bubble thinking">{taskStatus || '正在想…'}</div>
            </div>
          )}
        </div>

        {queuedTasks.length > 0 && (
          <div className="task-queue">
            <div className="task-queue-head">
              <span>任务队列（{queuedTasks.length}）· 当前任务结束后自动执行</span>
              <button
                type="button"
                className="btn task-queue-toggle"
                aria-expanded={taskQueueOpen}
                onClick={() => setTaskQueueOpen((open) => !open)}
              >
                {taskQueueOpen ? '收起' : '展开'}
              </button>
            </div>
            {taskQueueOpen && (
              <div className="task-queue-list">
                {queuedTasks.map((q, i) => (
                  <div className="task-queue-item" key={q.id}>
                    <span className="task-queue-index">{i + 1}</span>
                    <span className="task-queue-text">{q.text}</span>
                    <button className="btn" onClick={() => void cancelQueued(q.id)}>
                      取消
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {confirmReq && (
          <div className={`task-confirm risk-${confirmReq.risk}`}>
            <div className="task-confirm-head">
              <b>{confirmReq.question}</b>
              <span className="task-risk">
                {confirmReq.badge || (confirmReq.risk === 'red' ? '红档' : confirmReq.risk === 'yellow' ? '黄档' : '绿档')}
              </span>
            </div>
            <div className="task-confirm-details">{confirmReq.details}</div>
            <div className="task-confirm-actions">
              {confirmReq.options.map((o) => (
                <button
                  key={o.id}
                  className={o.id === 'cancel' ? 'btn' : 'btn primary'}
                  disabled={confirmBusy}
                  onClick={() => void answerConfirm(o.id)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {taskQueue.pendingQuestion && (
          <div className="task-answer">
            <div className="task-answer-head">
              <b>任务在等你的回答</b>
              <span className="task-answer-question">
                {taskQueue.pendingQuestion.question || '请补充任务需要的信息。'}
              </span>
              <button
                type="button"
                className="btn task-question-cancel"
                disabled={taskCancelBusy}
                title="取消当前任务"
                onClick={() => void cancelTaskAnswer()}
              >
                取消
              </button>
            </div>
          </div>
        )}

        <div className="chat-composer">
          <textarea
            ref={textareaRef}
            className="chat-composer-input"
            value={composerValue}
            readOnly={voiceActive}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (voiceActive || voiceMsgActive) return
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
            }}
            placeholder={
              taskQueue.pendingQuestion
                ? '任务在等回答：直接在下方输入框回复，会先判断是回答、聊天还是新任务…'
                : taskActive
                ? '任务运行中，可以继续说，新的执行任务会自动排队…（Enter 发送，Shift+Enter 换行）'
                : '说点什么，或者直接让它帮你干活…（Enter 发送，Shift+Enter 换行）'
            }
            rows={2}
          />
          <div className="chat-composer-toolbar">
            <button
              type="button"
              className={`chat-tool-btn${voiceRecording ? ' recording' : ''}`}
              disabled={voiceDisabled}
              aria-pressed={voiceRecording}
              aria-label={voiceAriaLabel}
              data-tooltip="语音输入文字"
              onClick={() => {
                if (!voiceRecording) setVoicePartial('')
                voice.click()
              }}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                <path
                  d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"
                  fill="currentColor"
                />
                <path
                  d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            <div className="chat-composer-spacer" />
            {voiceMsg.state.phase === 'recording' || voiceMsg.state.phase === 'transcribing' ? (
              <div className="chat-voice-recording-controls" role="group" aria-label="语音消息录音">
                <button
                  type="button"
                  className="chat-voice-recording-cancel"
                  aria-label="取消录音"
                  title="取消"
                  disabled={voiceMsg.state.phase !== 'recording'}
                  onClick={() => {
                    setVoiceMsgAction(null)
                    voiceMsg.cancel()
                  }}
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="17"
                    height="17"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="chat-voice-recording-pill"
                  aria-label="转文字"
                  title="转文字"
                  disabled={voiceMsg.state.phase !== 'recording'}
                  onClick={() => {
                    setVoiceMsgAction('transcribe')
                    voiceMsg.finish('transcribe')
                  }}
                >
                  {voiceMsg.state.phase === 'recording' ? (
                    <>
                      <span className="chat-voice-recording-label">转文字</span>
                      <span className="chat-voice-recording-dots" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                        <i />
                      </span>
                    </>
                  ) : (
                    <span className="chat-voice-recording-status">
                      {voiceMsgAction === 'transcribe' ? '正在转文字…' : '正在发送…'}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="chat-voice-recording-send"
                  aria-label="发送"
                  title="发送语音消息"
                  disabled={voiceMsg.state.phase !== 'recording'}
                  onClick={() => {
                    setVoiceMsgAction('send')
                    voiceMsg.finish('send')
                  }}
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 19V5M6 11l6-6 6 6" />
                  </svg>
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className={`chat-voice-send-btn${voiceMsgRecording ? ' recording' : ''}`}
                  disabled={voiceMsgDisabled}
                  aria-pressed={voiceMsgRecording}
                  aria-label={voiceMsgAriaLabel}
                  data-tooltip="发语音"
                  onClick={() => {
                    setVoiceMsgAction(null)
                    voiceMsg.click()
                  }}
                >
                  <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    <path
                      d="M7.5 12h1.5M10.5 8.5v7M13.5 9.5v5M16.5 12h.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
                <button
                  className="btn primary chat-send-btn"
                  disabled={
                    !text.trim() ||
                    historyLoading ||
                    !!confirmReq ||
                    voiceActive ||
                    ((busy || pending) && !taskActive)
                  }
                  onClick={() => void send()}
                >
                  {busy && !taskActive ? '发送中…' : '发送'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      <PromptEditorModal
        open={promptOpen}
        onClose={() => setPromptOpen(false)}
        onSaved={() => notifyNotice('提示词已保存，下一次调用生效')}
      />
      <ChatHistoryModal
        open={historyOpen}
        personaName={personaName || '桌宠'}
        onClose={() => setHistoryOpen(false)}
      />
      {notice && <div className="toast">{notice}</div>}
    </section>
  )
}
