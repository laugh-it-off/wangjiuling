import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, type ModelDebugCall, type RunFile, type RunPreview } from '../api'
import { formatBytes, formatTime } from '../lib/format'
import { MEMORY_KINDS, type MemoryKind } from '../lib/memoryKinds'
import ImageZoom from '../components/ImageZoom'
import { ModelDebugCalls, modelUsageSummary } from '../components/ModelDebug'
import { CopyablePre } from '../components/CopyButton'
import RefreshButton from '../components/RefreshButton'

interface RunRecord {
  version?: number
  startedAt?: string
  durationMs?: number
  skill?: string
  name?: string
  ok?: boolean
  error?: string
  steps?: Array<{ index: number; op: string; ms: number; ok: boolean; detail?: string }>
}

function isRunRecord(v: unknown): v is RunRecord {
  return !!v && typeof v === 'object' && Array.isArray((v as RunRecord).steps) && typeof (v as RunRecord).skill === 'string'
}

interface TaskPlanStep {
  skillId?: string
  tool?: string
  name?: string
  args?: Record<string, unknown>
}

interface TaskResultItem {
  skillId?: string
  tool?: string
  name?: string
  ok?: boolean
  error?: string
  steps?: number
  detail?: string
}

interface TaskPermission {
  skillId?: string
  name?: string
  risk?: string
  decision?: string
  userDecision?: string
  reason?: string
}

interface TaskRepair {
  index?: number
  step?: string
  skillId?: string
  tool?: string
  blocker?: string
  action?: string
  ok?: boolean
  detail?: string
  error?: string
  evidence?: string[]
}

interface TaskResearch {
  round?: number
  queries?: string[]
  fetches?: number
  notes?: string
  skipped?: string
  error?: string
}

interface TaskRecord {
  version?: number
  kind?: 'task'
  taskId?: string
  text?: string
  startedAt?: string
  finishedAt?: string
  durationMs?: number
  ok?: boolean
  error?: string
  mode?: string
  plan?: TaskPlanStep[]
  results?: TaskResultItem[]
  permissions?: TaskPermission[]
  planning?: any
  replans?: number
  repairs?: TaskRepair[]
  research?: TaskResearch[]
  computerUse?: any
  knowledgeRefs?: TaskKnowledgeRef[]
  knowledge?: { query?: string; docs?: number; chars?: number; tokens?: number }
  recording?: any
  route?: string
}

interface TaskKnowledgeRef {
  docId?: string
  title?: string
  version?: number
  folderPath?: string
  entityName?: string
  scope?: string
  source?: string
  sourceUrl?: string
  channels?: string[]
}

function isTaskRecord(v: unknown): v is TaskRecord {
  return !!v && typeof v === 'object' && (v as TaskRecord).kind === 'task'
}

export function sumModelCallCache(calls: any[]) {
  let cachedTokens = 0
  let known = true
  for (const call of calls) {
    const summary = modelUsageSummary(call)
    const promptTokens = Number(summary?.promptTokens ?? call?.promptTokens) || 0
    if (summary?.cachedTokens != null) cachedTokens += summary.cachedTokens
    else if (promptTokens > 0) known = false
  }
  return { cachedTokens, known }
}

export function taskModelUsage(record: any) {
  const calls = Array.isArray(record?.planning?.debug?.calls) ? record.planning.debug.calls : []
  const taskCalls = calls.length
  const taskPrompt = calls.reduce((n: number, c: any) => n + (Number(c?.promptTokens) || 0), 0)
  const taskCompletion = calls.reduce(
    (n: number, c: any) => n + (Number(c?.completionTokens) || 0),
    0
  )
  const stats = record?.computerUse?.stats && typeof record.computerUse.stats === 'object'
    ? record.computerUse.stats
    : {}
  const cuaCalls = Number(stats.modelCalls) || 0
  const cuaPrompt = Number(stats.promptTokens) || 0
  const cuaCompletion = Number(stats.completionTokens) || 0
  const taskCache = sumModelCallCache(calls)
  const cuaDebugCalls = Array.isArray(record?.computerUse?.modelCallsDebug)
    ? record.computerUse.modelCallsDebug
    : []
  const cuaCache = sumModelCallCache(cuaDebugCalls)
  const cuaCacheKnown = cuaCache.known && (cuaCalls === 0 || cuaDebugCalls.length >= cuaCalls)
  return {
    taskCalls,
    taskPrompt,
    taskCompletion,
    taskCachedTokens: taskCache.cachedTokens,
    taskCacheKnown: taskCache.known,
    questionFormatCalls: Number(record?.planning?.agent?.questionFormatCalls) || 0,
    cuaCalls,
    cuaPrompt,
    cuaCompletion,
    cuaCachedTokens: cuaCache.cachedTokens,
    cuaCacheKnown,
    totalCalls: taskCalls + cuaCalls,
    totalPrompt: taskPrompt + cuaPrompt,
    totalCompletion: taskCompletion + cuaCompletion,
    totalCachedTokens: taskCache.cachedTokens + cuaCache.cachedTokens,
    totalCacheKnown:
      (taskCalls === 0 || taskCache.known) && (cuaCalls === 0 || cuaCacheKnown)
  }
}

export function cacheHitSuffix(cachedTokens: number, promptTokens: number): string {
  if (!(promptTokens > 0)) return ''
  return ` · 缓存命中 ${((cachedTokens / promptTokens) * 100).toFixed(1)}%`
}

export function visionStatsSuffix(stats: any): string {
  const calls = Number(stats?.visionCalls) || 0
  const fallbacks = Number(stats?.visionFallbacks) || 0
  if (!calls && !fallbacks) return ''
  return fallbacks ? `（视觉 ${calls} 次，回退 ${fallbacks} 次）` : `（视觉 ${calls} 次）`
}

export function modelCallLayout(usage: {
  taskCalls: number
  cuaCalls: number
}): 'grouped' | 'task' | 'cua' | 'empty' {
  if (usage.taskCalls > 0 && usage.cuaCalls > 0) return 'grouped'
  if (usage.taskCalls > 0) return 'task'
  if (usage.cuaCalls > 0) return 'cua'
  return 'empty'
}

interface LearnSummaryRecord {
  kind:
    | 'learn-summary'
    | 'learn-repair'
    | 'monologue'
    | 'action-lines'
    | 'daily-summary'
    | 'memory-consolidate'
  name?: string
  goal?: string
  ok?: boolean
  error?: string
  modelLabel?: string
  modelName?: string
  model?: string
  latencyMs?: number
  tps?: number | null
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
  durationMs?: number
  attemptCount?: number
  prompt?: unknown
  response?: string
  raw?: string
  text?: string
  intent?: string
  date?: string
  summary?: string
  counts?: Partial<Record<MemoryKind, number>>
  added?: number
  replaced?: number
  offline?: boolean
  empty?: boolean
  forced?: boolean
  failedRun?: string
  failedStep?: { index?: number; op?: string; detail?: string } | null
  version?: number
  attempts?: Array<{
    attempt?: number
    modelLabel?: string
    model?: string
    latencyMs?: number
    usage?: { completion_tokens?: number; prompt_tokens?: number; total_tokens?: number }
    content?: string
    error?: string
  }>
  skinId?: string
  skinName?: string
  totalActions?: number
  generated?: number
  missing?: number
  calls?: Array<{
    batch?: number
    round?: number
    attempt?: number
    actions?: number
    modelLabel?: string
    model?: string
    latencyMs?: number | null
    durationMs?: number
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null
    attempts?: unknown[] | null
    prompt?: unknown
    response?: string
    raw?: string
    error?: string
    offline?: boolean
  }>
}

function isLearnSummary(v: unknown): v is LearnSummaryRecord {
  const kind = (v as LearnSummaryRecord)?.kind
  return (
    kind === 'learn-summary' ||
    kind === 'learn-repair' ||
    kind === 'monologue' ||
    kind === 'action-lines' ||
    kind === 'daily-summary' ||
    kind === 'memory-consolidate'
  )
}

function learnPromptMessages(prompt: unknown): Array<{ role: string; content: string }> {
  if (typeof prompt === 'string') return prompt ? [{ role: 'user', content: prompt }] : []
  if (prompt && typeof prompt === 'object' && !Array.isArray(prompt)) {
    const p = prompt as Record<string, unknown>
    if ('system' in p || 'user' in p || 'tail' in p) {
      const out: Array<{ role: string; content: string }> = []
      if (p.system != null) out.push({ role: 'system', content: String(p.system) })
      if (p.user != null) out.push({ role: 'user', content: String(p.user) })
      if (p.tail != null) out.push({ role: 'system', content: String(p.tail) })
      return out
    }
    return [{ role: 'user', content: JSON.stringify(prompt, null, 2) }]
  }
  return []
}

/** 学习/修复/主动说话/记忆整理/每日摘要记录只有单次模型摘要；按聊天页同款调用卡片展示。 */
export function learnModelCalls(record: LearnSummaryRecord | null): ModelDebugCall[] {
  if (!record) return []
  if (record.kind === 'action-lines' && Array.isArray(record.calls) && record.calls.length) {
    return record.calls.map((call) => ({
      stage: `动作台词${call.batch ? ` · 第 ${call.batch} 批` : ''}${
        call.attempt && call.attempt > 1 ? ` · 第 ${call.attempt} 次尝试` : ''
      }`,
      modelLabel: call.modelLabel || record.modelLabel || record.model || record.modelName || '',
      model: call.model || record.model || '',
      messages: learnPromptMessages(call.prompt),
      promptTokens: call.usage?.prompt_tokens ?? null,
      completionTokens: call.usage?.completion_tokens ?? null,
      latencyMs: call.latencyMs ?? call.durationMs ?? null,
      response: {
        content: call.response || call.raw || '',
        toolCalls: [],
        usage: call.usage || null,
        attempts: call.attempts || []
      },
      error: call.error || '',
      offline: !!call.offline
    }))
  }
  if (record.kind === 'learn-summary' && Array.isArray(record.attempts) && record.attempts.length) {
    return record.attempts.map((a) => ({
      stage: 'learn-summary',
      modelLabel: a.modelLabel || record.modelLabel || record.model || record.modelName || '',
      model: a.model || record.model || '',
      messages: learnPromptMessages(record.prompt),
      promptTokens: a.usage?.prompt_tokens ?? null,
      completionTokens: a.usage?.completion_tokens ?? null,
      latencyMs: a.latencyMs ?? null,
      response: { content: a.content || '', toolCalls: [], usage: a.usage || null, attempts: [] },
      error: a.error || '',
      offline: false
    }))
  }
  return [
    {
      stage: record.kind,
      modelLabel: record.modelLabel || record.modelName || record.model || '',
      model: record.model || '',
      messages: learnPromptMessages(record.prompt),
      promptTokens: record.usage?.prompt_tokens ?? null,
      completionTokens: record.usage?.completion_tokens ?? null,
      latencyMs: record.latencyMs ?? null,
      response: {
        content: record.response || record.raw || record.text || '',
        toolCalls: [],
        usage: record.usage || null,
        attempts: []
      },
      error: record.error || '',
      offline: !!record.offline
    }
  ]
}

function learnRecordLabel(kind: LearnSummaryRecord['kind']): string {
  if (kind === 'learn-repair') return '历史技能修复'
  if (kind === 'monologue') return '主动说话'
  if (kind === 'action-lines') return '动作台词生成'
  if (kind === 'daily-summary') return '每日摘要'
  if (kind === 'memory-consolidate') return '记忆整理'
  return '历史学习总结'
}

function learnRecordSummary(record: LearnSummaryRecord): string {
  if (record.kind === 'monologue') return `生成文本：${record.text || '—'}`
  if (record.kind === 'action-lines') {
    return `动作台词${record.skinName ? `（${record.skinName}）` : ''}：生成 ${record.generated ?? 0}/${
      record.totalActions ?? 0
    } 个动作`
  }
  if (record.kind === 'daily-summary') {
    return `摘要${record.date ? `（${record.date}）` : ''}：${record.summary || '—'}`
  }
  if (record.kind === 'memory-consolidate') {
    const countParts = MEMORY_KINDS.filter((item) => Number(record.counts?.[item.id]) > 0).map(
      (item) => `${item.label} ${record.counts?.[item.id]}`
    )
    const countText = countParts.join(' · ')
    return `整理${record.date ? `（${record.date}）` : ''}${countText ? `：${countText}` : ''} · 新增 ${record.added ?? 0} · 替换 ${record.replaced ?? 0}`
  }
  return `教学目标：${record.text || record.goal || record.name || '—'}`
}

function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

function riskLabel(risk?: string): string {
  return risk === 'red' ? '红档' : risk === 'yellow' ? '黄档' : risk === 'green' ? '绿档' : risk || '—'
}

function knowledgeSourceLabel(source?: string): string {
  const labels: Record<string, string> = {
    manual: '手动',
    import: '导入',
    oral: '口述',
    web: '网页',
    observation: '看操作'
  }
  return source ? labels[source] || source : ''
}

function decisionLabel(decision?: string): string {
  if (decision === 'allow') return '自动放行'
  if (decision === 'confirm') return '需确认'
  if (decision === 'deny') return '拒绝'
  if (decision === 'stop') return '停下'
  return decision || '—'
}

function stepName(step: TaskPlanStep): string {
  return step.name || step.tool || step.skillId || '步骤'
}

function stepKey(step: TaskPlanStep): string {
  return step.tool ? `工具:${step.tool}` : step.skillId ? `步骤:${step.skillId}` : ''
}

function runTypeLabel(run: RunFile): string {
  if (run.runType === 'task-group' || run.runType === 'task') return '执行任务'
  if (run.runType === 'skill' || run.runType === 'skill-group') return '历史技能运行'
  if (run.runType === 'learn-summary') return '历史学习总结'
  if (run.runType === 'learn-repair') return '历史技能修复'
  if (run.runType === 'monologue') return '主动说话'
  if (run.runType === 'action-lines') return '动作台词'
  if (run.runType === 'daily-summary') return '每日摘要'
  if (run.runType === 'memory-consolidate') return '记忆整理'
  if (run.runType === 'image') return '图片'
  if (run.runType === 'video') return '录屏'
  if (run.runType === 'evidence') return '证据'
  return '其他'
}

/** 展开时才渲染内容，避免隐藏的模型消息/图片/大 JSON 在打开页面时拖慢。 */
function LazyDetails({ summary, content }: { summary: ReactNode; content: () => ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <details
      className="run-details"
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open
        if (next !== open) setOpen(next)
      }}
    >
      <summary>{summary}</summary>
      {open ? content() : null}
    </details>
  )
}

/** 运行记录组里会出现在“原始文件”入口的文本文件；task.json 只在任务组显示。 */
export function rawTextFilesForDisplay(files: RunFile[], includeTaskJson = false): RunFile[] {
  return files
    .filter((c) => c.kind === 'text' && (includeTaskJson || !c.name.endsWith('/task.json')))
    .sort(
      (a, b) =>
        Number(b.name.endsWith('/task.json')) - Number(a.name.endsWith('/task.json')) ||
        a.name.localeCompare(b.name)
    )
    .slice(0, 8)
}

function ChildRecordsDetails({ files, includeTaskJson = false }: { files: RunFile[]; includeTaskJson?: boolean }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState<Array<{ name: string; data: unknown }>>([])
  const textFiles = rawTextFilesForDisplay(files, includeTaskJson)

  useEffect(() => {
    if (!open || loading || loaded.length || !textFiles.length) return
    let cancelled = false
    setLoading(true)
    void (async () => {
      const out: Array<{ name: string; data: unknown }> = []
      for (const child of textFiles) {
        try {
          const p = await api.readRun(child.name)
          if (!p.ok || !p.text) continue
          out.push({ name: child.name, data: JSON.parse(p.text) })
        } catch {}
      }
      if (!cancelled) {
        setLoaded(out)
        setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, files, includeTaskJson])

  if (!textFiles.length) return null
  return (
    <details
      className="run-details"
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open
        if (next !== open) setOpen(next)
      }}
    >
      <summary>原始文件（{textFiles.length} 份）</summary>
      {open &&
        (loading ? (
          <p className="muted">加载中…</p>
        ) : (
          <div className="run-steps">
            {loaded.map((c, i) => (
              <LazyDetails
                key={i}
                summary={c.name.split('/').pop()}
                content={() => <CopyablePre text={pretty(JSON.stringify(c.data))} />}
              />
            ))}
            {!loaded.length && <p className="muted">没有可预览的原始文件</p>}
          </div>
        ))}
    </details>
  )
}

/** 电脑操作的模型调用很大，展开时再读 computer-use.json 的明细。 */
function CuaModelCalls({
  childName,
  images,
  onImage
}: {
  childName: string
  images?: RunFile[]
  onImage?: (url: string) => void
}) {
  const [calls, setCalls] = useState<ModelDebugCall[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setCalls(null)
    setError('')
    void (async () => {
      try {
        const p = await api.readRun(childName)
        if (cancelled) return
        if (!p.ok || !p.text) {
          setError(p.error || '读取 computer-use.json 失败')
          return
        }
        const data = JSON.parse(p.text)
        setCalls(Array.isArray(data.modelCallsDebug) ? data.modelCallsDebug : [])
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [childName])

  if (error) return <p className="muted">{error}</p>
  if (!calls) return <p className="muted">加载模型调用明细…</p>
  if (!calls.length) return <p className="muted">这次电脑操作没有模型调用记录</p>
  return <ModelDebugCalls calls={calls} images={images} onImage={onImage} />
}

const PAGE_SIZE = 5
const FILTERS: Array<[string, string]> = [
  ['all', '全部'],
  ['task', '执行任务'],
  ['skill', '历史技能运行'],
  ['learn', '历史学习与修复'],
  ['memory', '记忆与摘要'],
  ['monologue', '主动说话'],
  ['action-lines', '动作台词'],
  ['other', '其他']
]

export default function Runs() {
  const [runs, setRuns] = useState<RunFile[]>([])
  const [sel, setSel] = useState('')
  const [preview, setPreview] = useState<RunPreview | null>(null)
  const [record, setRecord] = useState<RunRecord | null>(null)
  const [taskRecord, setTaskRecord] = useState<TaskRecord | null>(null)
  const [learnRecord, setLearnRecord] = useState<LearnSummaryRecord | null>(null)
  const [groupChildren, setGroupChildren] = useState<RunFile[]>([])
  const [zoomUrl, setZoomUrl] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [total, setTotal] = useState(0)
  const [filter, setFilter] = useState('all')
  const [exporting, setExporting] = useState(false)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | null>(null)
  const itemsRef = useRef<HTMLDivElement | null>(null)

  function notify(message: string) {
    setToast(message)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 4000)
  }

  async function exportLogs() {
    if (exporting) return
    setExporting(true)
    try {
      const result = await api.exportDiagnosticLogs()
      if (result.canceled) return
      if (!result.ok) {
        notify(result.error || '导出诊断日志失败')
        return
      }
      notify('诊断日志已导出')
    } catch (e) {
      notify('导出诊断日志失败：' + (e && (e as Error).message ? (e as Error).message : String(e)))
    } finally {
      setExporting(false)
    }
  }

  function openZoom(url: string) {
    setZoomUrl(url)
  }

  function closeZoom() {
    setZoomUrl('')
  }

  function clearContent() {
    setPreview(null)
    setRecord(null)
    setTaskRecord(null)
    setLearnRecord(null)
    setGroupChildren([])
  }

  async function load(targetPage = page, targetFilter = filter) {
    setLoading(true)
    try {
      const res = await api.getRuns({ page: targetPage, pageSize: PAGE_SIZE, type: targetFilter })
      setRuns(res.items)
      setTotal(res.total)
      setPage(res.page)
      setPageInput(String(res.page))
      setError('')
      if (!res.items.length) {
        setSel('')
        clearContent()
        return
      }
      const keep = res.items.find((r) => r.name === sel)
      if (keep) await openEntry(keep)
      else await openEntry(res.items[0])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  async function readFileInto(ref: { name: string; kind: RunFile['kind']; url?: string }) {
    closeZoom()
    setRecord(null)
    setTaskRecord(null)
    setLearnRecord(null)
    if (ref.kind === 'image') {
      setPreview({ ok: true, kind: 'image', url: ref.url || '' })
      return
    }
    if (ref.kind === 'video') {
      setPreview({ ok: true, kind: 'video', url: ref.url || '' })
      return
    }
    if (ref.kind === 'text') {
      const p = await api.readRun(ref.name)
      setPreview(p)
      if (p.ok && p.text) {
        try {
          const data = JSON.parse(p.text)
          if (isTaskRecord(data)) setTaskRecord(data)
          else if (isRunRecord(data)) setRecord(data)
          else if (isLearnSummary(data)) setLearnRecord(data)
        } catch {}
      }
      return
    }
    setPreview({ ok: false, error: '这种文件不支持预览' })
  }

  async function openEntry(run: RunFile) {
    setSel(run.name)
    clearContent()
    if (run.kind === 'group') {
      const res = await api.getRunChildren(run.name)
      if (!res.ok) {
        setPreview({ ok: false, error: res.error || '读取任务文件夹失败' })
        return
      }
      const children = res.children || []
      setGroupChildren(children)
      const main =
        children.find((c) => c.name.endsWith('/task.json')) ||
        children.find((c) => /\/run-.*\.json$/i.test(c.name)) ||
        children.find((c) => c.runType === 'task' && c.kind === 'text') ||
        children.find((c) => c.kind === 'text' && !c.name.endsWith('.elements.json')) ||
        children.find((c) => c.kind === 'text')
      if (main) await readFileInto(main)
      else setPreview({ ok: false, error: '这个任务文件夹里没有可预览的记录' })
      return
    }
    await readFileInto(run)
  }

  function changeFilter(value: string) {
    setFilter(value)
    setPage(1)
    void load(1, value)
  }

  function changePage(next: number) {
    setPage(next)
    void load(next, filter)
  }

  function jumpToPage(raw = pageInput) {
    const parsed = Number.parseInt(String(raw).trim(), 10)
    if (!Number.isFinite(parsed)) {
      setPageInput(String(page))
      return
    }
    const target = Math.min(pages, Math.max(1, parsed))
    setPageInput(String(target))
    if (target !== page) changePage(target)
  }

  useEffect(() => {
    void load(1, 'all')
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current)
    }
  }, [])

  // 每页 5 条时按列表区域高度均分；少行不拉伸，内容变长时行高仍可自行扩展。
  useEffect(() => {
    const el = itemsRef.current
    if (!el) return
    const update = () => {
      const h = el.clientHeight
      if (h > 0) el.style.setProperty('--run-row-min', `${Math.max(56, Math.floor(h / PAGE_SIZE))}px`)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const images = groupChildren.filter((c) => c.kind === 'image' && c.url)
  const videos = groupChildren.filter((c) => c.kind === 'video' && c.url)
  const cua = taskRecord?.computerUse
  const cuaChild = cua ? groupChildren.find((c) => c.kind === 'text' && c.name.endsWith('/computer-use.json')) : undefined
  const taskJsonInChildren = groupChildren.some((c) => c.kind === 'text' && c.name.endsWith('/task.json'))
  const hasRawTextFiles = rawTextFilesForDisplay(groupChildren, taskJsonInChildren).length > 0
  const cuaHistory = Array.isArray(cua?.history) ? cua.history : []
  const calls = Array.isArray(taskRecord?.planning?.debug?.calls) ? taskRecord.planning.debug.calls : []
  const modelUsage = taskModelUsage(taskRecord)
  const modelCallPanelLayout = modelCallLayout(modelUsage)
  const taskCallKind = taskRecord?.planning?.engine === 'agent' ? '主循环' : '任务'
  const learnCalls = learnModelCalls(learnRecord)
  const learnPromptTotal = learnCalls.reduce(
    (n: number, c) => n + (Number(c.promptTokens) || 0),
    0
  )
  const learnCompletionTotal = learnCalls.reduce(
    (n: number, c) => n + (Number(c.completionTokens) || 0),
    0
  )
  const learnCache = sumModelCallCache(learnCalls)
  const repairs = Array.isArray(taskRecord?.repairs) ? taskRecord.repairs : []
  const research = Array.isArray(taskRecord?.research) ? taskRecord.research : []
  const planSteps = taskRecord?.plan || []
  const knowledgeRefs: TaskKnowledgeRef[] = Array.isArray(taskRecord?.knowledgeRefs)
    ? taskRecord.knowledgeRefs
    : Array.isArray(cua?.knowledgeRefs)
      ? cua.knowledgeRefs
      : []
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <section className="page runs-page">
      <header className="page-head">
        <h1>运行记录</h1>
        <div className="head-actions">
          <button className="btn" type="button" disabled={exporting} onClick={() => void exportLogs()}>
            {exporting ? '正在导出…' : '导出诊断日志'}
          </button>
          <RefreshButton onClick={() => void load()} />
        </div>
      </header>
      <p className="page-desc">
        每次任务、主动说话、动作台词生成、记忆整理和每日摘要各一条记录
      </p>

      {error && <div className="error">{error}</div>}
      <div className="runs-layout">
        <div className="panel run-list">
          <div className="run-toolbar">
            <label>
              类型
              <select
                className="select"
                value={filter}
                onChange={(e) => changeFilter(e.target.value)}
              >
                {FILTERS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <span className="muted">共 {total} 条</span>
          </div>
          <div className="run-items" ref={itemsRef}>
            {loading && <div className="run-empty muted">加载中…</div>}
            {!loading &&
              runs.map((r) => {
                const count = r.kind === 'group' ? r.childCount ?? 1 : 1
                const content = r.kind === 'group' ? r.title || r.name : r.name
                return (
                  <button
                    type="button"
                    key={r.name}
                    className={sel === r.name ? 'run-item on' : 'run-item'}
                    title={`${r.name}${r.title ? ` · ${r.title}` : ''}`}
                    onClick={() => void openEntry(r)}
                  >
                    <span className="run-item-top">
                      <span className="run-item-meta">
                        {formatTime(r.mtime)} · {count} 个文件 · [{runTypeLabel(r)}]
                        {r.ok != null && (
                          <>
                            {' '}
                            · <span className={r.ok ? 'ok' : 'bad'}>{r.ok ? '成功' : '失败'}</span>
                          </>
                        )}
                      </span>
                      <span className="run-item-size">{formatBytes(r.size)}</span>
                    </span>
                    <span className="run-item-title">{content}</span>
                  </button>
                )
              })}
            {!loading && !runs.length && <div className="run-empty muted">没有符合条件的运行记录</div>}
          </div>
          <div className="pager">
            <span className="muted">每页 {PAGE_SIZE} 条</span>
            <button className="btn" disabled={page <= 1 || loading} onClick={() => changePage(page - 1)}>
              上一页
            </button>
            <span className="pager-num">
              <input
                className="pager-input"
                type="number"
                min={1}
                max={pages}
                value={pageInput}
                aria-label="跳转到页码"
                onChange={(e) => setPageInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    jumpToPage()
                  }
                }}
                onBlur={() => jumpToPage()}
              />{' '}
              / {pages}
            </span>
            <button className="btn" disabled={page >= pages || loading} onClick={() => changePage(page + 1)}>
              下一页
            </button>
          </div>
        </div>

        <div className="panel run-preview">
          <h2>{taskRecord?.text || sel || '预览'}</h2>
          {!preview && <p className="muted">选一条记录预览</p>}
          {preview && !preview.ok && <div className="error">{preview.error}</div>}
          {preview?.ok && preview.kind === 'image' && (
            <div className="image-wrap" onClick={() => preview.url && openZoom(preview.url)}>
              <img src={preview.url} alt={sel} />
              <div className="image-hint">点击放大</div>
            </div>
          )}
          {preview?.ok && preview.kind === 'video' && (
            <div className="video-wrap">
              <video className="run-video" src={preview.url} controls preload="metadata" />
              <a className="muted" href={preview.url} download={sel.split('/').pop() || 'screen.mp4'}>
                下载录屏
              </a>
            </div>
          )}
          {preview?.ok && preview.kind === 'text' && (
            <>
              {taskRecord && (
                <div className="run-summary">
                  <div className="run-meta">
                    <span className={taskRecord.ok ? 'ok' : 'bad'}>{taskRecord.ok ? '成功' : '失败'}</span>
                    <span className="tag">
                      {taskRecord.mode === 'offline'
                        ? '离线单步'
                        : taskRecord.mode === 'json'
                          ? 'JSON 计划'
                          : taskRecord.mode === 'computer-use'
                            ? '电脑操作'
                            : taskRecord.mode === 'mixed'
                              ? '混合任务'
                              : '模型编排'}
                    </span>
                    <span className="muted">耗时 {taskRecord.durationMs ?? '—'} ms</span>
                    {taskRecord.replans ? <span className="muted">修正 {taskRecord.replans} 次</span> : null}
                    {knowledgeRefs.length > 0 ? (
                      <span className="muted">知识库 {knowledgeRefs.length} 篇</span>
                    ) : null}
                    {cua?.stats ? (
                      <span className="muted">
                        电脑操作 {cua.stats.actions ?? 0} 个动作 · {cua.stats.modelCalls ?? 0} 次模型调用 ·{' '}
                        {cua.stats.totalTokens ?? 0} tok{visionStatsSuffix(cua.stats)}
                      </span>
                    ) : null}
                    {images.length > 0 ? <span className="muted">{images.length} 张图片</span> : null}
                    {videos.length > 0 ? <span className="muted">{videos.length} 个录屏</span> : null}
                    {taskRecord.error && <span className="bad">{taskRecord.error}</span>}
                  </div>

                  <LazyDetails
                    summary={`计划（${planSteps.length} 步）`}
                    content={() => (
                      <div className="run-steps">
                        {planSteps.map((s, i) => (
                          <div className="run-step" key={i}>
                            <div className="run-step-head">
                              <span className="run-step-index">#{i + 1}</span>
                              <span className="mono run-step-op">{stepName(s)}</span>
                              <span className="muted">{stepKey(s)}</span>
                            </div>
                            <div className="run-step-detail">{JSON.stringify(s.args || {})}</div>
                          </div>
                        ))}
                        {!planSteps.length && <p className="muted">没有计划步骤</p>}
                      </div>
                    )}
                  />

                  {knowledgeRefs.length > 0 && (
                    <LazyDetails
                      summary={`知识库引用（${knowledgeRefs.length} 篇）`}
                      content={() => (
                        <div className="run-steps">
                          {knowledgeRefs.map((ref, index) => (
                            <div className="run-step" key={`${ref.docId || index}@${ref.version || 0}`}>
                              <div className="run-step-head">
                                <span className="run-step-index">#{index + 1}</span>
                                <span className="run-step-op">{ref.title || ref.docId || '知识文档'}</span>
                                {ref.version ? <span className="muted">v{ref.version}</span> : null}
                                {ref.scope ? <span className="muted">{ref.scope}</span> : null}
                              </div>
                              <div className="run-step-detail muted">
                                {[
                                  ref.folderPath ? `文件夹：${ref.folderPath}` : '',
                                  ref.entityName ? `实体：${ref.entityName}` : '',
                                  ref.source ? `来源：${knowledgeSourceLabel(ref.source)}` : '',
                                  ref.sourceUrl || ''
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    />
                  )}

                  {cua && (
                    <LazyDetails
                      summary={`电脑操作（${cua.stats?.actions ?? 0} 个动作 · ${cua.stats?.modelCalls ?? 0} 次模型调用）`}
                      content={() => (
                        <div className="run-steps">
                          <div className="run-step">
                            <div className="run-step-head">
                              <span className="run-step-op">结果</span>
                              <span className={cua.ok ? 'ok' : 'bad'}>{cua.ok ? '已完成' : cua.outcome || '未完成'}</span>
                              <span className="muted">耗时 {cua.stats?.durationMs ?? '—'} ms</span>
                              {cua.stopReason ? <span className="muted">停止原因：{cua.stopReason}</span> : null}
                            </div>
                            {cua.summary && <div className="run-step-detail">{cua.summary}</div>}
                            {cua.evidence && <div className="run-step-detail">完成证据：{cua.evidence}</div>}
                            {!cua.ok && cua.error && <div className="run-step-detail bad">{cua.error}</div>}
                            {cua.question && <div className="run-step-detail">需要确认：{cua.question}</div>}
                            {cua.targets?.length ? (
                              <div className="run-step-detail muted">
                                目标：{cua.targets.map((t: any) => `${t.name || t.id}（${t.id}）`).join('、')}
                              </div>
                            ) : null}
                            {cua.budget ? (
                              <div className="run-step-detail muted">
                                预算：动作 {cua.budget.actions} / 时间 {cua.budget.minutes} 分钟 / 模型调用 {cua.budget.modelCalls}
                              </div>
                            ) : null}
                          </div>
                          {cuaHistory.map((item: any, i: number) => (
                            <div className="run-step" key={i}>
                              <div className="run-step-head">
                                <span className="run-step-index">#{i + 1}</span>
                                <span className="run-step-op">{item.action || '动作'}</span>
                                <span className={item.ok ? 'ok' : 'bad'}>{item.ok ? '成功' : '失败'}</span>
                              </div>
                              {item.observation && <div className="run-step-detail muted">观察：{item.observation}</div>}
                              {item.error && <div className="run-step-detail bad">{item.error}</div>}
                            </div>
                          ))}
                          <div className="run-step-detail muted">完整观察、模型调用和动作历史见任务文件夹内的 computer-use.json。</div>
                        </div>
                      )}
                    />
                  )}

                  <LazyDetails
                    summary={`执行结果（${taskRecord.results?.length || 0} 项）`}
                    content={() => (
                      <div className="run-steps">
                        {(taskRecord.results || []).map((r, i) => (
                          <div className="run-step" key={i}>
                            <div className="run-step-head">
                              <span className="run-step-index">#{i + 1}</span>
                              <span className="run-step-op">{r.name || r.tool || r.skillId || '步骤'}</span>
                              <span className={r.ok ? 'ok' : 'bad'}>{r.ok ? '成功' : '失败'}</span>
                            </div>
                            {r.error && <div className="run-step-detail bad">{r.error}</div>}
                            {r.detail && <div className="run-step-detail">{r.detail}</div>}
                          </div>
                        ))}
                        {!taskRecord.results?.length && <p className="muted">没有执行结果</p>}
                      </div>
                    )}
                  />

                  <LazyDetails
                    summary={`权限确认（${taskRecord.permissions?.length || 0} 项）`}
                    content={() => (
                      <div className="run-steps">
                        {(taskRecord.permissions || []).map((p, i) => (
                          <div className="run-step" key={i}>
                            <div className="run-step-head">
                              <span className="run-step-op">{p.name || p.skillId || '权限'}</span>
                              <span className="muted">{riskLabel(p.risk)}</span>
                              <span className="muted">{decisionLabel(p.decision)}</span>
                              {p.userDecision && <span className="muted">用户：{p.userDecision}</span>}
                            </div>
                            {p.reason && <div className="run-step-detail">{p.reason}</div>}
                          </div>
                        ))}
                        {!taskRecord.permissions?.length && <p className="muted">没有权限记录</p>}
                      </div>
                    )}
                  />

                  {(repairs.length > 0 || research.length > 0) && (
                    <LazyDetails
                      summary={`卡点修复（${repairs.length + research.length} 项）`}
                      content={() => (
                        <div className="run-steps">
                          {repairs.map((r, i) => (
                            <div className="run-step" key={`repair-${i}`}>
                              <div className="run-step-head">
                                <span className="run-step-index">#{r.index ?? i + 1}</span>
                                <span className="run-step-op">{r.step || r.skillId || r.tool || '修复'}</span>
                                <span className="muted">{r.blocker || 'unknown'}</span>
                                <span className={r.ok ? 'ok' : 'bad'}>{r.ok ? '已修复' : '未修复'}</span>
                              </div>
                              {r.action && <div className="run-step-detail">{r.action}</div>}
                              {r.detail && <div className="run-step-detail">{r.detail}</div>}
                              {r.error && <div className="run-step-detail bad">{r.error}</div>}
                              {r.evidence?.length ? (
                                <div className="run-step-detail muted">证据：{r.evidence.join('、')}</div>
                              ) : null}
                            </div>
                          ))}
                          {research.map((r, i) => (
                            <div className="run-step" key={`research-${i}`}>
                              <div className="run-step-head">
                                <span className="run-step-index">联网 #{r.round ?? i + 1}</span>
                                <span className="muted">
                                  查询 {r.queries?.length || 0} 个 · 抓取 {r.fetches || 0} 次
                                </span>
                                <span className={r.error ? 'bad' : 'ok'}>
                                  {r.skipped ? `跳过：${r.skipped}` : r.error ? '失败' : '已完成'}
                                </span>
                              </div>
                              {r.queries?.length ? (
                                <div className="run-step-detail">查询：{r.queries.join(' | ')}</div>
                              ) : null}
                              {r.notes && <div className="run-step-detail">{r.notes}</div>}
                              {r.error && <div className="run-step-detail bad">{r.error}</div>}
                            </div>
                          ))}
                        </div>
                      )}
                    />
                  )}

                  <LazyDetails
                    summary={`模型调用（${modelUsage.totalCalls} 次${
                      modelUsage.taskCalls && modelUsage.cuaCalls
                        ? ` = ${taskCallKind} ${modelUsage.taskCalls} + 电脑操作 ${modelUsage.cuaCalls}`
                        : ''
                    }${
                      modelUsage.totalPrompt || modelUsage.totalCompletion
                        ? ` · 输入 ${modelUsage.totalPrompt} 输出 ${modelUsage.totalCompletion} tok`
                        : ''
                    }${
                      modelUsage.totalCacheKnown
                        ? cacheHitSuffix(modelUsage.totalCachedTokens, modelUsage.totalPrompt)
                        : ''
                    }）`}
                    content={() => (
                      <div className="run-steps">
                        {modelCallPanelLayout === 'grouped' ? (
                          <>
                            <LazyDetails
                              summary={`${taskCallKind}模型调用${
                                modelUsage.questionFormatCalls > 0 ? '（含提问转述）' : ''
                              }（${modelUsage.taskCalls} 次 · 输入 ${modelUsage.taskPrompt} 输出 ${
                                modelUsage.taskCompletion
                              } tok${
                                modelUsage.taskCacheKnown
                                  ? cacheHitSuffix(
                                      modelUsage.taskCachedTokens,
                                      modelUsage.taskPrompt
                                    )
                                  : ''
                              }）`}
                              content={() => <ModelDebugCalls calls={calls as any} />}
                            />
                            <LazyDetails
                              summary={`电脑操作模型调用（${modelUsage.cuaCalls} 次 · 输入 ${modelUsage.cuaPrompt} 输出 ${
                                modelUsage.cuaCompletion
                              } tok${
                                modelUsage.cuaCacheKnown
                                  ? cacheHitSuffix(
                                      modelUsage.cuaCachedTokens,
                                      modelUsage.cuaPrompt
                                    )
                                  : ''
                              }）${visionStatsSuffix(cua?.stats)}`}
                              content={() =>
                                cuaChild ? (
                                  <CuaModelCalls childName={cuaChild.name} images={images} onImage={openZoom} />
                                ) : (
                                  <p className="muted">
                                    任务文件夹里没有找到 computer-use.json。
                                  </p>
                                )
                              }
                            />
                          </>
                        ) : modelCallPanelLayout === 'task' ? (
                          <ModelDebugCalls calls={calls as any} />
                        ) : modelCallPanelLayout === 'cua' ? (
                          cuaChild ? (
                            <CuaModelCalls childName={cuaChild.name} images={images} onImage={openZoom} />
                          ) : (
                            <p className="muted">任务文件夹里没有找到 computer-use.json。</p>
                          )
                        ) : (
                          <p className="muted">没有模型调用（离线模式）</p>
                        )}
                      </div>
                    )}
                  />

                  {!hasRawTextFiles && (
                    <LazyDetails
                      summary="原始 JSON"
                      content={() => <CopyablePre text={pretty(preview.text || '')} />}
                    />
                  )}
                </div>
              )}

              {learnRecord && (
                <div className="run-summary">
                  <div className="run-meta">
                    <span className="tag">
                      {learnRecordLabel(learnRecord.kind)}
                    </span>
                    <span className={learnRecord.ok ? 'ok' : 'bad'}>{learnRecord.ok ? '成功' : '失败'}</span>
                    <span className="mono">{learnRecord.modelLabel || `${learnRecord.modelName || ''} · ${learnRecord.model || ''}`}</span>
                    <span className="muted">{learnRecord.latencyMs ?? '—'} ms</span>
                    {learnRecord.tps != null && <span className="muted">{learnRecord.tps} tok/s</span>}
                    {learnRecord.usage?.completion_tokens != null && (
                      <span className="muted">{learnRecord.usage.completion_tokens} tok</span>
                    )}
                    <span className="muted">
                      总耗时 {learnRecord.durationMs ?? learnRecord.latencyMs ?? '—'} ms
                    </span>
                    {learnRecord.attemptCount ? <span className="muted">{learnRecord.attemptCount} 次调用</span> : null}
                    {learnRecord.kind === 'learn-repair' && learnRecord.version ? (
                      <span className="muted">修复版本 v{learnRecord.version}</span>
                    ) : null}
                    {learnRecord.failedStep && <span className="muted">失败步骤 #{learnRecord.failedStep.index != null ? learnRecord.failedStep.index + 1 : '?'}</span>}
                    {learnRecord.error && <span className="bad">{learnRecord.error}</span>}
                  </div>
                  <p className="muted">{learnRecordSummary(learnRecord)}</p>
                  <LazyDetails
                    summary={`模型调用（${learnCalls.length} 次${
                      learnPromptTotal || learnCompletionTotal
                        ? ` · 输入 ${learnPromptTotal} 输出 ${learnCompletionTotal} tok`
                        : ''
                    }${
                      learnCache.known
                        ? cacheHitSuffix(learnCache.cachedTokens, learnPromptTotal)
                        : ''
                    }）`}
                    content={() => (
                      <div className="run-steps">
                        <ModelDebugCalls calls={learnCalls} />
                        {!learnCalls.length && <p className="muted">没有模型调用</p>}
                      </div>
                    )}
                  />
                  {!hasRawTextFiles && (
                    <LazyDetails
                      summary="原始 JSON"
                      content={() => <CopyablePre text={pretty(preview.text || '')} />}
                    />
                  )}
                </div>
              )}

              {record && (
                <div className="run-summary">
                  <div className="run-meta">
                    <span className={record.ok ? 'ok' : 'bad'}>{record.ok ? '成功' : '失败'}</span>
                    <span className="mono">{record.skill}</span>
                    <span className="muted">耗时 {record.durationMs ?? '—'} ms</span>
                    {record.error && <span className="bad">{record.error}</span>}
                  </div>
                  <LazyDetails
                    summary={`步骤（${record.steps?.length || 0} 步）`}
                    content={() => (
                      <div className="run-steps">
                        {(record.steps || []).map((s) => (
                          <div className="run-step" key={s.index}>
                            <div className="run-step-head">
                              <span className="run-step-index">#{s.index + 1}</span>
                              <span className="mono run-step-op">{s.op}</span>
                              <span className="muted">{s.ms} ms</span>
                              <span className={s.ok ? 'ok' : 'bad'}>{s.ok ? 'OK' : '失败'}</span>
                            </div>
                            <div className="run-step-detail">{s.detail || '—'}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  />
                  {!hasRawTextFiles && (
                    <LazyDetails
                      summary="原始 JSON"
                      content={() => <CopyablePre text={pretty(preview.text || '')} />}
                    />
                  )}
                </div>
              )}

              {!taskRecord && !learnRecord && !record && !hasRawTextFiles && (
                <LazyDetails
                  summary="原始内容"
                  content={() => <CopyablePre text={pretty(preview.text || '')} />}
                />
              )}

              {images.length > 0 && (
                <LazyDetails
                  summary={`图片与证据（${images.length} 张）`}
                  content={() => (
                    <div className="run-image-grid">
                      {images.map((img) => (
                        <button
                          type="button"
                          className="run-image"
                          key={img.name}
                          onClick={() => img.url && openZoom(img.url)}
                        >
                          <img src={img.url} alt={img.name} />
                          <span>{img.name.split('/').pop()}</span>
                        </button>
                      ))}
                    </div>
                  )}
                />
              )}

              {videos.length > 0 && (
                <LazyDetails
                  summary={`录屏（${videos.length} 个）`}
                  content={() => (
                    <div className="run-steps">
                      {videos.map((video) => (
                        <div className="run-step" key={video.name}>
                          <div className="run-step-head">
                            <span className="run-step-op">{video.name.split('/').pop() || 'screen.mp4'}</span>
                            <span className="muted">{formatBytes(video.size)}</span>
                          </div>
                          <video className="run-video" src={video.url} controls preload="metadata" />
                          <a className="muted" href={video.url} download={video.name.split('/').pop() || 'screen.mp4'}>
                            下载录屏
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                />
              )}

              <ChildRecordsDetails files={groupChildren} includeTaskJson={taskJsonInChildren} />
            </>
          )}
        </div>
      </div>
      {zoomUrl && <ImageZoom url={zoomUrl} onClose={closeZoom} />}
      {toast && <div className="toast">{toast}</div>}
    </section>
  )
}
