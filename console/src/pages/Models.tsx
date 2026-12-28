import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  api,
  type ModelChatResult,
  type ModelDraft,
  type ModelInfo,
  type ModelTest,
  type ModelsConfig,
  type ProviderDefaults,
  type ProviderInfo,
  type ProviderSaveInput,
  type ReasoningLevel
} from '../api'
import { useEscapeKey } from '../hooks/useEscapeKey'
import RefreshButton from '../components/RefreshButton'

const PROVIDER_ID_RE = /^[a-z][a-z0-9-]{0,63}$/
const REASONING_LEVEL_OPTIONS = ['minimal', 'low', 'medium', 'high', 'max', 'xhigh']
const EMBEDDING_REBUILD_POLL_MS = 1000
const FALLBACK_LEVELS: ReasoningLevel[] = [
  { level: 'low', apiValue: 'low' },
  { level: 'high', apiValue: 'high' },
  { level: 'max', apiValue: 'max' }
]
const DEFAULT_MODEL_CAPACITIES = { contextWindow: 1000000, maxOutputTokens: 128000 }

function embeddingActiveLabel(cfg: ModelsConfig | null): string {
  const embedding = cfg?.embedding
  if (!embedding) return '未配置'
  if (!cfg?.modelEnabled) {
    return embedding.online?.model || embedding.local?.model ? '未启用（模型总开关关闭）' : '未配置'
  }
  if (embedding.active === 'online') {
    return `联网 · ${embedding.online?.providerId || '未选供应商'}${embedding.online?.model ? ` · ${embedding.online.model}` : ''}`
  }
  if (embedding.active === 'local') return `本地 · ${embedding.local?.model || '未填模型'}`
  return '未配置'
}

type EmbeddingStatusHint = { text: string; tone: 'ok' | 'pending' | 'bad' }

function embeddingStatusHint(status?: string | null): EmbeddingStatusHint | null {
  if (status === 'ready') return { text: '（嵌入成功）', tone: 'ok' }
  if (status === 'rebuilding') return { text: '（正在重建向量）', tone: 'pending' }
  if (status === 'stale') return { text: '（向量待重建）', tone: 'pending' }
  if (status === 'failed') return { text: '（嵌入失败）', tone: 'bad' }
  return null
}

type ProviderForm = {
  mode: 'create' | 'edit'
  tab: 'preset' | 'custom'
  presetId: string
  id: string
  name: string
  protocol: string
  baseURL: string
  apiKey: string
  models: ModelDraft[]
  hasKey: boolean
  keyTail: string
}

function cloneLevels(levels?: ReasoningLevel[]): ReasoningLevel[] {
  return (levels || []).map((x) => ({ level: String(x.level || ''), apiValue: String(x.apiValue || '') }))
}

function uniqueProviderId(base: string, providers: ProviderInfo[], excludeId = ''): string {
  const idBase = String(base || 'provider').replace(/[^a-z0-9-]/gi, '-').toLowerCase().replace(/^-+|-+$/g, '') || 'provider'
  const normalized = /^[a-z]/.test(idBase) ? idBase : 'p-' + idBase
  if (!providers.some((p) => p.id === normalized && p.id !== excludeId)) return normalized
  let id = `${normalized}-2`
  let n = 2
  while (providers.some((p) => p.id === id && p.id !== excludeId)) id = `${normalized}-${++n}`
  return id
}

function formatTokenCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return ''
  if (value >= 1_048_576 && value % 1_048_576 === 0) return `${value / 1_048_576}M`
  if (value >= 1_000_000 && value % 1_000_000 === 0) return `${value / 1_000_000}M`
  if (value >= 1000) {
    if (value % 1000 === 0) return `${value / 1000}K`
    if (value % 1024 === 0) return `${value / 1024}K`
    return `${Number((value / 1000).toFixed(1))}K`
  }
  return String(value)
}

function parseTokenInput(text: string): number | null {
  const raw = String(text || '').trim().replace(/[,_\s]/g, '')
  if (!raw) return 0
  const match = raw.match(/^(\d+(?:\.\d+)?)([kKmM])?$/)
  if (!match) return null
  const base = Number(match[1])
  if (!Number.isFinite(base)) return null
  const suffix = (match[2] || '').toLowerCase()
  if (suffix === 'k') return Math.max(0, Math.round(base * 1024))
  if (suffix === 'm') return Math.max(0, Math.round(base * 1_048_576))
  return Math.max(0, Math.round(base))
}

function TokenInput({
  value,
  onChange,
  placeholder
}: {
  value: number
  onChange: (value: number) => void
  placeholder?: string
}) {
  const [focused, setFocused] = useState(false)
  const [text, setText] = useState(value > 0 ? formatTokenCount(value) : '')

  useEffect(() => {
    if (!focused) setText(value > 0 ? formatTokenCount(value) : '')
  }, [value, focused])

  return (
    <input
      type="text"
      inputMode="numeric"
      value={text}
      placeholder={placeholder}
      title="显示为 K/M；点击编辑时显示原始 token 数，也可输入如 256K 或 1M"
      onFocus={() => {
        setFocused(true)
        setText(value > 0 ? String(value) : '')
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const parsed = parseTokenInput(text)
        if (parsed === null) {
          setFocused(false)
          setText(value > 0 ? formatTokenCount(value) : '')
          return
        }
        onChange(parsed)
        setFocused(false)
        setText(parsed > 0 ? formatTokenCount(parsed) : '')
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}

type SelectOption = { value: string; label: string; custom?: boolean }

function ClearableSelect({
  value,
  options,
  disabled = false,
  placeholder = '未选择',
  clearTitle = '清空选中的模型',
  ariaLabel,
  onChange
}: {
  value: string
  options: SelectOption[]
  disabled?: boolean
  placeholder?: string
  clearTitle?: string
  ariaLabel?: string
  onChange: (value: string) => void
}) {
  return (
    <div className={`select-clear-wrap${value && !disabled ? ' has-value' : ''}`}>
      <select
        className="select"
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="" disabled hidden>
          {placeholder}
        </option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {value && !disabled && (
        <button
          className="select-clear-btn"
          type="button"
          title={clearTitle}
          aria-label={clearTitle}
          onMouseDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          onClick={() => onChange('')}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
            <circle cx="7" cy="7" r="5.4" fill="none" stroke="currentColor" strokeWidth="1.1" />
            <path d="M5 5l4 4M9 5l-4 4" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
          </svg>
        </button>
      )}
    </div>
  )
}

function CreatableSelect({
  value,
  options,
  disabled = false,
  placeholder = '未选择',
  clearTitle = '清空选中的模型',
  ariaLabel,
  onChange,
  onCreate,
  onDelete
}: {
  value: string
  options: SelectOption[]
  disabled?: boolean
  placeholder?: string
  clearTitle?: string
  ariaLabel?: string
  onChange: (value: string) => void
  onCreate?: (name: string) => Promise<void>
  onDelete?: (name: string) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState('')
  const [error, setError] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setError('')
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0)
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
        setQuery('')
        setError('')
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [open])

  useEffect(() => {
    if (!disabled) return
    setOpen(false)
    setQuery('')
    setError('')
  }, [disabled])

  const trimmed = query.trim()
  const lower = trimmed.toLowerCase()
  const filtered = lower
    ? options.filter(
        (option) =>
          option.label.toLowerCase().includes(lower) ||
          option.value.toLowerCase().includes(lower)
      )
    : options
  const canCreate =
    !!onCreate && !!trimmed && !options.some((option) => option.value === trimmed)

  function close() {
    setOpen(false)
    setQuery('')
    setError('')
  }

  function choose(next: string) {
    onChange(next)
    close()
  }

  async function create() {
    if (!onCreate || !trimmed || creating) return
    setCreating(true)
    setError('')
    try {
      await onCreate(trimmed)
      onChange(trimmed)
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreating(false)
    }
  }

  async function remove(name: string) {
    if (!onDelete || deleting) return
    setDeleting(name)
    setError('')
    try {
      await onDelete(name)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setDeleting('')
    }
  }

  return (
    <div
      className={`select-clear-wrap creatable-select${value ? ' has-value' : ''}${
        open ? ' open' : ''
      }`}
      ref={rootRef}
    >
      <button
        className="select creatable-select-trigger"
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((old) => !old)}
      >
        <span className={value ? 'creatable-select-value' : 'creatable-select-placeholder'}>
          {value || placeholder}
        </span>
      </button>
      {value && !disabled && (
        <button
          className="select-clear-btn"
          type="button"
          title={clearTitle}
          aria-label={clearTitle}
          onMouseDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          onClick={() => {
            onChange('')
            close()
          }}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
            <circle cx="7" cy="7" r="5.4" fill="none" stroke="currentColor" strokeWidth="1.1" />
            <path
              d="M5 5l4 4M9 5l-4 4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.1"
              strokeLinecap="round"
            />
          </svg>
        </button>
      )}
      {open && (
        <div className="creatable-select-menu">
          <input
            ref={inputRef}
            className="creatable-select-search"
            value={query}
            disabled={creating}
            placeholder="输入模型名搜索或添加"
            aria-label={ariaLabel ? `${ariaLabel}搜索` : '搜索模型'}
            onChange={(e) => {
              setQuery(e.target.value)
              setError('')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                close()
              } else if (e.key === 'Enter') {
                e.preventDefault()
                if (canCreate) void create()
                else if (filtered.length) choose(filtered[0].value)
              }
            }}
          />
          <div className="creatable-select-options" role="listbox" aria-label={ariaLabel}>
            {filtered.map((option) => (
              <div className="creatable-select-option-row" key={option.value}>
                <button
                  className="creatable-select-option"
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  onClick={() => choose(option.value)}
                >
                  {option.label}
                </button>
                {option.custom && onDelete && (
                  <button
                    className="creatable-select-delete"
                    type="button"
                    title="删除手动模型"
                    aria-label={`删除手动模型 ${option.value}`}
                    disabled={!!deleting || creating}
                    onClick={() => void remove(option.value)}
                  >
                    {deleting === option.value ? '…' : '×'}
                  </button>
                )}
              </div>
            ))}
            {canCreate && (
              <button
                className="creatable-select-option is-add"
                type="button"
                role="option"
                aria-selected={false}
                disabled={creating}
                onClick={() => void create()}
              >
                {creating ? '正在保存…' : `添加“${trimmed}”`}
              </button>
            )}
            {!filtered.length && !canCreate && (
              <div className="creatable-select-empty muted">
                {onCreate ? '输入模型名后回车添加' : '没有可选项'}
              </div>
            )}
          </div>
          {error && <div className="error creatable-select-error">{error}</div>}
        </div>
      )}
    </div>
  )
}

export default function Models({
  preferCloud,
  modelEnabled
}: {
  preferCloud?: boolean
  modelEnabled?: boolean
}) {
  const [cfg, setCfg] = useState<ModelsConfig | null>(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [providerTests, setProviderTests] = useState<Record<string, ModelTest>>({})
  const [providerForm, setProviderForm] = useState<ProviderForm | null>(null)
  const [expandedModel, setExpandedModel] = useState<number | null>(null)
  const [dragModelIndex, setDragModelIndex] = useState<number | null>(null)
  const [formError, setFormError] = useState('')
  const [formBusy, setFormBusy] = useState(false)
  const [listError, setListError] = useState('')
  const [listing, setListing] = useState(false)
  const [availableModels, setAvailableModels] = useState<string[]>([])
  const [deleteProviderTarget, setDeleteProviderTarget] = useState<ProviderInfo | null>(null)
  const [chatText, setChatText] = useState('你好，介绍一下你自己。')
  const [chatBusy, setChatBusy] = useState(false)
  const [chatResult, setChatResult] = useState<ModelChatResult | null>(null)
  const [limitsDraft, setLimitsDraft] = useState({ inputTokens: 16384, outputTokens: 8192 })
  const [limitsBusy, setLimitsBusy] = useState(false)
  const [limitsError, setLimitsError] = useState('')
  const [embeddingDraft, setEmbeddingDraft] = useState({
    onlineProviderId: '',
    onlineModel: '',
    localProviderId: '',
    localModel: ''
  })
  const [embeddingBusy, setEmbeddingBusy] = useState(false)
  const [embeddingError, setEmbeddingError] = useState('')
  const [embeddingOnlineModels, setEmbeddingOnlineModels] = useState<string[]>([])
  const [embeddingLocalModels, setEmbeddingLocalModels] = useState<string[]>([])
  const [embeddingOnlineModelsError, setEmbeddingOnlineModelsError] = useState('')
  const [embeddingLocalModelsError, setEmbeddingLocalModelsError] = useState('')
  const [embeddingCustomModels, setEmbeddingCustomModels] = useState<string[]>([])
  const [embeddingReloadTick, setEmbeddingReloadTick] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState<{ top: number; right: number; bottom: number } | null>(null)
  const headMenuRef = useRef<HTMLDivElement | null>(null)
  const pageRef = useRef<HTMLElement | null>(null)
  const headerRef = useRef<HTMLElement | null>(null)
  const toastTimer = useRef<number | null>(null)

  useEscapeKey(Boolean(deleteProviderTarget), () => setDeleteProviderTarget(null))

  useEffect(() => {
    if (!menuOpen) return
    const onMouseDown = (event: MouseEvent) => {
      if (!headMenuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  useLayoutEffect(() => {
    if (!menuOpen) return
    function updateMenuPos() {
      const page = pageRef.current
      const header = headerRef.current
      if (!page || !header) return
      const hr = header.getBoundingClientRect()
      const pr = page.getBoundingClientRect()
      const main = page.closest('.main') as HTMLElement | null
      const mr = main?.getBoundingClientRect()
      const paddingBottom = main ? Number.parseFloat(getComputedStyle(main).paddingBottom) || 0 : 16
      const bottom = mr ? Math.max(16, window.innerHeight - (mr.bottom - paddingBottom)) : 16
      setMenuPos({
        top: Math.max(0, Math.round(hr.bottom)),
        right: Math.max(0, Math.round(window.innerWidth - pr.right)),
        bottom: Math.round(bottom)
      })
    }
    updateMenuPos()
    window.addEventListener('resize', updateMenuPos)
    return () => window.removeEventListener('resize', updateMenuPos)
  }, [menuOpen])

  async function load() {
    try {
      setCfg(await api.getModels())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function refreshModels() {
    await load()
    // 顶栏“刷新”除了重读模型配置，也要重拉知识库嵌入的供应商模型列表；
    // 仅在供应商变化时才请求的话，手动点刷新会继续显示上次的旧列表/错误。
    setEmbeddingReloadTick((n) => n + 1)
  }

  useEffect(() => {
    void load()
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current)
    }
  }, [])

  useEffect(() => {
    if (preferCloud === undefined && modelEnabled === undefined) return
    setCfg((old) => {
      if (!old) return old
      const nextPreferCloud = preferCloud ?? old.preferCloud
      const nextModelEnabled = modelEnabled ?? old.modelEnabled
      if (nextPreferCloud === old.preferCloud && nextModelEnabled === old.modelEnabled) return old
      return { ...old, preferCloud: nextPreferCloud, modelEnabled: nextModelEnabled }
    })
  }, [preferCloud, modelEnabled])

  useEffect(() => {
    if (!cfg?.limits) return
    setLimitsDraft({ inputTokens: cfg.limits.inputTokens, outputTokens: cfg.limits.outputTokens })
  }, [cfg?.limits?.inputTokens, cfg?.limits?.outputTokens])

  const customEmbeddingModelsKey = (cfg?.embedding?.customModels || []).join('\u0000')

  useEffect(() => {
    if (!cfg?.embedding) return
    setEmbeddingDraft({
      onlineProviderId: cfg.embedding.online?.providerId || '',
      onlineModel: cfg.embedding.online?.model || '',
      localProviderId: cfg.embedding.local?.providerId || '',
      localModel: cfg.embedding.local?.model || ''
    })
    setEmbeddingCustomModels(
      Array.isArray(cfg.embedding.customModels) ? [...cfg.embedding.customModels] : []
    )
  }, [
    cfg?.embedding?.online?.providerId,
    cfg?.embedding?.online?.model,
    cfg?.embedding?.local?.providerId,
    cfg?.embedding?.local?.model,
    customEmbeddingModelsKey
  ])

  useEffect(() => {
    const providerId = embeddingDraft.onlineProviderId
    let active = true
    setEmbeddingOnlineModelsError('')
    if (!providerId) {
      setEmbeddingOnlineModels([])
      return
    }
    setEmbeddingOnlineModels([])
    void api
      .listEmbeddingModels({ source: 'online', providerId })
      .then((result) => {
        if (!active) return
        if (!result?.ok) {
          setEmbeddingOnlineModelsError(result?.error || '读取联网嵌入模型失败')
          return
        }
        const provider =
          result.online?.providers?.find((item) => item.id === providerId) ||
          result.online?.providers?.[0]
        if (provider?.error) {
          setEmbeddingOnlineModelsError(provider.error)
          return
        }
        setEmbeddingOnlineModels(Array.from(new Set(provider?.models || [])))
      })
      .catch((e) => {
        if (active) {
          setEmbeddingOnlineModelsError(e instanceof Error ? e.message : String(e))
        }
      })
    return () => {
      active = false
    }
  }, [embeddingDraft.onlineProviderId, embeddingReloadTick])

  useEffect(() => {
    const providerId = embeddingDraft.localProviderId
    let active = true
    setEmbeddingLocalModelsError('')
    if (!providerId) {
      setEmbeddingLocalModels([])
      return
    }
    setEmbeddingLocalModels([])
    void api
      .listEmbeddingModels({ source: 'local', providerId })
      .then((result) => {
        if (!active) return
        if (!result?.ok) {
          setEmbeddingLocalModelsError(result?.error || '读取本地嵌入模型失败')
          return
        }
        if (result.local?.error) {
          setEmbeddingLocalModelsError(result.local.error)
          return
        }
        setEmbeddingLocalModels(Array.from(new Set(result.local?.models || [])))
      })
      .catch((e) => {
        if (active) {
          setEmbeddingLocalModelsError(e instanceof Error ? e.message : String(e))
        }
      })
    return () => {
      active = false
    }
  }, [embeddingDraft.localProviderId, embeddingReloadTick])

  useEffect(() => {
    if (cfg?.embedding?.status?.status !== 'rebuilding') return
    let cancelled = false
    let timer = 0
    const poll = async () => {
      try {
        const next = await api.getModels()
        if (cancelled) return
        setCfg(next)
        if (next.embedding?.status?.status === 'rebuilding') {
          timer = window.setTimeout(() => void poll(), EMBEDDING_REBUILD_POLL_MS)
        }
      } catch {
        if (!cancelled) {
          timer = window.setTimeout(() => void poll(), EMBEDDING_REBUILD_POLL_MS)
        }
      }
    }
    timer = window.setTimeout(() => void poll(), EMBEDDING_REBUILD_POLL_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [cfg?.embedding?.status?.status])

  function notify(msg: string) {
    setToast(msg)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2800)
  }

  function providerById(id: string): ProviderInfo | undefined {
    return (cfg?.providers || []).find((p) => p.id === id)
  }

  function modelsOf(providerId: string): ModelInfo[] {
    return (cfg?.models || []).filter((m) => m.providerId === providerId)
  }

  function protocolLabel(id: string): string {
    return (cfg?.protocols || []).find((p) => p.id === id)?.label || id
  }

  function defaultLevels(protocol: string): ReasoningLevel[] {
    const item = (cfg?.protocols || []).find((p) => p.id === protocol)
    return item?.defaultReasoningLevels?.length ? cloneLevels(item.defaultReasoningLevels) : cloneLevels(FALLBACK_LEVELS)
  }

  function modelOptionLabel(m: ModelInfo): string {
    const p = providerById(m.providerId)
    return `${p?.name || m.providerId} / ${m.name || m.model}`
  }

  function presetForEndpoint(protocol: string, baseURL: string) {
    const normalize = (url: string) => String(url || '').trim().replace(/\/+$/, '')
    return (cfg?.presets || []).find((x) => {
      if (x.protocol !== protocol) return false
      return [x.baseURL, ...(x.aliases || [])].some((url) => normalize(url) === normalize(baseURL))
    })
  }

  function presetForProvider(p: ProviderInfo) {
    return presetForEndpoint(p.protocol, p.baseURL)
  }

  function presetDefaultsForForm(): ProviderDefaults | undefined {
    if (!providerForm) return undefined
    const byId =
      providerForm.tab === 'preset' && providerForm.presetId
        ? (cfg?.presets || []).find((x) => x.id === providerForm.presetId)
        : undefined
    const preset = byId || presetForEndpoint(providerForm.protocol, providerForm.baseURL)
    if (preset) return preset.defaults
    return DEFAULT_MODEL_CAPACITIES
  }

  function resetTransferState() {
    setListError('')
    setAvailableModels([])
    setExpandedModel(null)
  }

  function makeModelDraft(model: string, name = ''): ModelDraft {
    const protocol = providerForm?.protocol || cfg?.protocols?.[0]?.id || 'openai-completions'
    const defaults = presetDefaultsForForm()
    return {
      model: String(model || ''),
      name: String(name || ''),
      reasoning: 'off',
      reasoningLevels: defaultLevels(protocol),
      contextWindow: Number(defaults?.contextWindow) || 0,
      maxOutputTokens: Number(defaults?.maxOutputTokens) || 0,
      inputTypes: ['text']
    }
  }

  function applyPreset(presetId: string) {
    const preset = (cfg?.presets || []).find((p) => p.id === presetId)
    if (!preset) return
    setFormError('')
    resetTransferState()
    setProviderForm({
      mode: 'create',
      tab: 'preset',
      presetId: preset.id,
      id: uniqueProviderId(preset.id, cfg?.providers || []),
      name: preset.name,
      protocol: preset.protocol,
      baseURL: preset.baseURL,
      apiKey: '',
      models: [],
      hasKey: false,
      keyTail: ''
    })
  }

  function startCreateProvider() {
    const firstPreset = (cfg?.presets || [])[0]
    if (firstPreset) applyPreset(firstPreset.id)
    else startCustomProvider()
  }

  function startCustomProvider() {
    setFormError('')
    resetTransferState()
    setProviderForm({
      mode: 'create',
      tab: 'custom',
      presetId: '',
      id: '',
      name: '',
      protocol: cfg?.protocols?.[0]?.id || 'openai-completions',
      baseURL: '',
      apiKey: '',
      models: [],
      hasKey: false,
      keyTail: ''
    })
  }

  function openEditProvider(p: ProviderInfo) {
    if (providerForm?.mode === 'edit' && providerForm.id === p.id) {
      closeProviderModal()
      return
    }
    setFormError('')
    resetTransferState()
    const preset = presetForProvider(p)
    setProviderForm({
      mode: 'edit',
      tab: preset ? 'preset' : 'custom',
      presetId: preset?.id || '',
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      baseURL: p.baseURL,
      apiKey: '',
      models: modelsOf(p.id).map((m) => ({
        ...m,
        reasoningLevels: cloneLevels(m.reasoningLevels),
        inputTypes: Array.isArray(m.inputTypes) && m.inputTypes.length ? [...m.inputTypes] : ['text']
      })),
      hasKey: p.hasKey,
      keyTail: p.keyTail
    })
  }

  function closeProviderModal() {
    if (formBusy) return
    setProviderForm(null)
    setFormError('')
    resetTransferState()
  }

  function updateFormModel(index: number, patch: Partial<ModelDraft>) {
    if (!providerForm) return
    setProviderForm({
      ...providerForm,
      models: providerForm.models.map((m, i) => (i === index ? { ...m, ...patch } : m))
    })
  }

  function addBlankModel() {
    if (!providerForm) return
    const models = [...providerForm.models, makeModelDraft('', '')]
    setProviderForm({ ...providerForm, models })
    setExpandedModel(models.length - 1)
  }

  function addFormModel(remote: string) {
    const model = String(remote || '').trim()
    if (!providerForm || !model) return
    if (providerForm.models.some((m) => m.model === model)) {
      notify(`模型「${model}」已经添加`)
      return
    }
    setProviderForm({
      ...providerForm,
      models: [...providerForm.models, makeModelDraft(model, model)]
    })
  }

  function removeFormModel(index: number) {
    if (!providerForm) return
    setProviderForm({
      ...providerForm,
      models: providerForm.models.filter((_, i) => i !== index)
    })
    setExpandedModel((old) => {
      if (old === null) return null
      if (old === index) return null
      return old > index ? old - 1 : old
    })
  }

  function moveModel(from: number, to: number) {
    if (!providerForm || from === to) return
    const models = [...providerForm.models]
    const [moved] = models.splice(from, 1)
    if (!moved) return
    models.splice(to, 0, moved)
    setProviderForm({ ...providerForm, models })
    setExpandedModel(null)
  }

  function updateModelLevel(modelIndex: number, levelIndex: number, patch: Partial<ReasoningLevel>) {
    if (!providerForm) return
    const model = providerForm.models[modelIndex]
    if (!model) return
    const levels = cloneLevels(model.reasoningLevels)
    const old = levels[levelIndex] || { level: '', apiValue: '' }
    const next = { ...old, ...patch }
    if (patch.level && (!old.apiValue || old.apiValue === old.level) && next.apiValue === old.apiValue) {
      next.apiValue = patch.level
    }
    levels[levelIndex] = next
    const reasoning = model.reasoning === old.level && patch.level ? patch.level : model.reasoning
    updateFormModel(modelIndex, { reasoningLevels: levels, reasoning })
  }

  function addModelLevel(modelIndex: number) {
    if (!providerForm) return
    const model = providerForm.models[modelIndex]
    if (!model) return
    const levels = cloneLevels(model.reasoningLevels)
    const used = new Set(levels.map((x) => x.level))
    const next = REASONING_LEVEL_OPTIONS.find((x) => !used.has(x)) || ''
    updateFormModel(modelIndex, {
      reasoningLevels: [...levels, { level: next, apiValue: next }]
    })
  }

  function removeModelLevel(modelIndex: number, levelIndex: number) {
    if (!providerForm) return
    const model = providerForm.models[modelIndex]
    if (!model) return
    const oldLevel = model.reasoningLevels?.[levelIndex]?.level || ''
    const levels = cloneLevels(model.reasoningLevels).filter((_, i) => i !== levelIndex)
    const reasoning =
      model.reasoning === oldLevel
        ? levels.find((x) => x.level && x.level !== 'off')?.level || 'off'
        : model.reasoning
    updateFormModel(modelIndex, { reasoningLevels: levels, reasoning })
  }

  function toggleModelReasoning(modelIndex: number, on: boolean) {
    if (!providerForm) return
    const model = providerForm.models[modelIndex]
    if (!model) return
    if (!on) {
      updateFormModel(modelIndex, { reasoning: 'off' })
      return
    }
    const levels =
      Array.isArray(model.reasoningLevels) && model.reasoningLevels.length
        ? cloneLevels(model.reasoningLevels)
        : defaultLevels(providerForm.protocol)
    const current = levels.find((x) => x.level && x.level !== 'off')?.level || ''
    updateFormModel(modelIndex, { reasoningLevels: levels, reasoning: current || 'off' })
  }

  async function fetchAvailableModels() {
    if (!providerForm) return
    if (!providerForm.baseURL.trim()) {
      setListError('先填写 API 地址')
      return
    }
    setListing(true)
    setListError('')
    try {
      const r = await api.listProviderModels(
        {
          id: providerForm.mode === 'edit' ? providerForm.id : undefined,
          baseURL: providerForm.baseURL,
          protocol: providerForm.protocol
        },
        providerForm.apiKey || undefined
      )
      if (!r.ok) {
        setListError(r.error || '获取模型列表失败')
        return
      }
      const list = r.models || []
      setAvailableModels(list)
      if (!list.length) setListError('接口没有返回可用模型，可以点“添加模型”手动填写')
      else notify(`已获取 ${list.length} 个模型`)
    } finally {
      setListing(false)
    }
  }

  async function saveProviderForm() {
    if (!providerForm) return
    setFormError('')
    const id = providerForm.id.trim()
    if (!id) {
      setFormError('Provider ID 不能为空')
      return
    }
    if (!PROVIDER_ID_RE.test(id)) {
      setFormError('Provider ID 只能用小写字母、数字和横线，且必须以字母开头')
      return
    }
    if (!providerForm.baseURL.trim()) {
      setFormError('API 地址不能为空')
      return
    }
    const isPresetCreate = providerForm.mode === 'create' && providerForm.tab === 'preset'
    if (!providerForm.models.length && !isPresetCreate) {
      setFormError('至少添加一个模型')
      return
    }
    const blank = providerForm.models.find((m) => !String(m.model || '').trim())
    if (blank) {
      setFormError('每个模型都要填写模型 ID')
      return
    }
    const seenModels = new Set<string>()
    for (const m of providerForm.models) {
      const modelId = String(m.model || '').trim()
      if (seenModels.has(modelId)) {
        setFormError(`模型重复：${modelId}`)
        return
      }
      seenModels.add(modelId)
    }
    setFormBusy(true)
    try {
      let models = providerForm.models
      if (!models.length && isPresetCreate) {
        const modelList = await api.listProviderModels(
          {
            id: undefined,
            baseURL: providerForm.baseURL,
            protocol: providerForm.protocol
          },
          providerForm.apiKey || undefined
        )
        if (!modelList.ok) {
          setFormError(`自动获取可用模型失败：${modelList.error || '未知错误'}`)
          return
        }
        const list = modelList.models || []
        if (!list.length) {
          setFormError('没有获取到可用模型；请先点“获取可用模型”或点“添加模型”手动填写')
          return
        }
        models = list.map((model) => ({ model, name: model }))
        setAvailableModels(list)
      }
      const payload: ProviderSaveInput = {
        mode: providerForm.mode,
        id: providerForm.mode === 'edit' ? providerForm.id : id,
        name: providerForm.name.trim() || id,
        protocol: providerForm.protocol,
        baseURL: providerForm.baseURL.trim(),
        apiKey: providerForm.apiKey || undefined,
        models
      }
      const r = await api.saveProvider(payload)
      if (!r.ok) {
        setFormError(r.error || '保存失败')
        return
      }
      setProviderForm(null)
      setFormError('')
      resetTransferState()
      setProviderTests((old) => {
        const next = { ...old }
        delete next[id]
        return next
      })
      await load()
      notify(providerForm.mode === 'edit' ? '供应商已保存' : '模型提供商已添加')
    } finally {
      setFormBusy(false)
    }
  }

  async function deleteProvider() {
    if (!deleteProviderTarget) return
    const r = await api.deleteProvider(deleteProviderTarget.id)
    if (!r.ok) {
      notify(r.error || '删除失败')
      return
    }
    if (providerForm?.id === deleteProviderTarget.id) {
      setProviderForm(null)
      resetTransferState()
    }
    setProviderTests((old) => {
      const next = { ...old }
      delete next[deleteProviderTarget.id]
      return next
    })
    setDeleteProviderTarget(null)
    await load()
    notify('已删除供应商和它的模型')
  }

  async function testProvider(p: ProviderInfo) {
    const first = modelsOf(p.id)[0]
    if (!first) {
      notify('这个供应商还没有模型')
      return
    }
    setProviderTests((old) => ({ ...old, [p.id]: { ok: false, error: '测试中…' } }))
    const r = await api.testModel(first.id)
    setProviderTests((old) => ({ ...old, [p.id]: r }))
  }

  async function toggleModelEnabled(v: boolean) {
    const r = await api.setModelEnabled(v)
    if (!r.ok) {
      notify(r.error || '设置失败')
      return
    }
    await load()
    notify(v ? '已开启模型调用' : '已关闭模型调用：聊天、任务和视觉都走离线')
  }

  async function togglePreferCloud(v: boolean) {
    const r = await api.setPreferCloud(v)
    if (!r.ok) {
      notify(r.error || '设置失败')
      return
    }
    await load()
    notify(v ? '已开启：对话和视觉都先试联网模型，失败再试本地模型' : '联网模型不会被调用；对话和视觉都只使用选中的本地模型')
  }

  async function toggleWebSearch(v: boolean) {
    const r = await api.setWebSearchEnabled(v)
    if (!r.ok) {
      notify(r.error || '设置失败')
      return
    }
    await load()
    notify(v ? '已开启联网搜索' : '已关闭联网搜索：聊天和任务不再提供 web_search / web_fetch')
  }

  async function changeWebSearchProvider(id: string) {
    const r = await api.setWebSearchProvider(id)
    if (!r.ok) {
      notify(r.error || '选择供应商失败')
      await load()
      return
    }
    await load()
  }

  async function changeRouting(which: 'online' | 'local' | 'visionOnline' | 'visionLocal', modelId: string) {
    const r = await api.setRouting({ [which]: modelId })
    if (!r.ok) {
      notify(r.error || '选择模型失败')
      await load()
      return
    }
    await load()
  }

  async function saveLimits() {
    const inputTokens = Number(limitsDraft.inputTokens)
    const outputTokens = Number(limitsDraft.outputTokens)
    if (!Number.isInteger(inputTokens) || !Number.isInteger(outputTokens) || inputTokens <= 0 || outputTokens <= 0) {
      setLimitsError('输入上限和输出上限都必须是正整数')
      return
    }
    setLimitsBusy(true)
    setLimitsError('')
    try {
      const r = await api.setModelLimits({ inputTokens, outputTokens })
      if (!r.ok) {
        setLimitsError(r.error || '保存失败')
        return
      }
      await load()
      notify('模型调用上限已保存')
    } catch (e) {
      setLimitsError(e instanceof Error ? e.message : String(e))
    } finally {
      setLimitsBusy(false)
    }
  }

  async function saveEmbedding() {
    if (embeddingBusy) return
    setEmbeddingBusy(true)
    setEmbeddingError('')
    try {
      const r = await api.setEmbedding({
        online: {
          providerId: embeddingDraft.onlineProviderId,
          model: embeddingDraft.onlineModel
        },
        local: {
          providerId: embeddingDraft.localProviderId,
          model: embeddingDraft.localModel
        },
        customModels: embeddingCustomModels
      })
      if (!r.ok) {
        setEmbeddingError(r.error || '保存嵌入设置失败')
        return
      }
      await load()
      notify('知识库嵌入设置已保存')
    } catch (e) {
      setEmbeddingError(e instanceof Error ? e.message : String(e))
    } finally {
      setEmbeddingBusy(false)
    }
  }

  async function sendChat() {
    if (!chatText.trim()) return
    setChatBusy(true)
    setChatResult(null)
    try {
      setChatResult(await api.chatModel(chatText.trim(), 'chat'))
    } finally {
      setChatBusy(false)
    }
  }

  const allModels = cfg?.models || []
  const modelOptions = allModels.map((m) => ({ value: m.id, label: modelOptionLabel(m) }))
  const visionModelOptions = allModels
    .filter((m) => Array.isArray(m.inputTypes) && m.inputTypes.includes('image'))
    .map((m) => ({ value: m.id, label: modelOptionLabel(m) }))
  const embeddingProviderOptions: SelectOption[] = (cfg?.embedding?.providers || []).map(
    (provider) => ({
      value: provider.id,
      label: `${provider.name}${provider.keyTail ? `（…${provider.keyTail}）` : ''}`
    })
  )
  function embeddingProviderOptionsWithCurrent(currentId: string): SelectOption[] {
    const options = [...embeddingProviderOptions]
    if (currentId && !options.some((option) => option.value === currentId)) {
      options.unshift({ value: currentId, label: `${currentId}（当前配置）` })
    }
    return options
  }
  const onlineProviderOptions = embeddingProviderOptionsWithCurrent(
    embeddingDraft.onlineProviderId
  )
  const localProviderOptions = embeddingProviderOptionsWithCurrent(
    embeddingDraft.localProviderId
  )
  function embeddingModelOptions(
    fetched: string[],
    current: string
  ): SelectOption[] {
    const options: SelectOption[] = fetched.map((model) => ({
      value: model,
      label: model,
      custom: embeddingCustomModels.includes(model)
    }))
    for (const model of embeddingCustomModels) {
      if (!options.some((option) => option.value === model)) {
        options.push({ value: model, label: model, custom: true })
      }
    }
    if (current && !options.some((option) => option.value === current)) {
      options.unshift({ value: current, label: `${current}（当前配置）` })
    }
    return options
  }
  const onlineModelOptions = embeddingModelOptions(
    embeddingOnlineModels,
    embeddingDraft.onlineModel
  )
  const localModelOptions = embeddingModelOptions(
    embeddingLocalModels,
    embeddingDraft.localModel
  )

  async function createEmbeddingModel(name: string) {
    const trimmed = name.trim()
    if (!trimmed) throw new Error('请输入模型名称')
    if (trimmed.length > 200) throw new Error('模型名称不能超过 200 个字符')
    const next = Array.from(new Set([...embeddingCustomModels, trimmed]))
    const r = await api.setEmbedding({ customModels: next })
    if (!r.ok) throw new Error(r.error || '保存模型名称失败')
    setEmbeddingCustomModels(
      Array.isArray(r.embedding?.customModels) ? r.embedding.customModels : next
    )
  }

  async function deleteEmbeddingModel(name: string) {
    const next = embeddingCustomModels.filter((model) => model !== name)
    if (next.length === embeddingCustomModels.length) return
    const r = await api.setEmbedding({ customModels: next })
    if (!r.ok) throw new Error(r.error || '删除模型名称失败')
    setEmbeddingCustomModels(
      Array.isArray(r.embedding?.customModels) ? r.embedding.customModels : next
    )
    setEmbeddingDraft((old) => ({
      ...old,
      onlineModel: old.onlineModel === name ? '' : old.onlineModel,
      localModel: old.localModel === name ? '' : old.localModel
    }))
  }

  function renderModelCard(m: ModelDraft, index: number) {
    const open = expandedModel === index
    const levels = cloneLevels(m.reasoningLevels)
    const reasoningOn = !!m.reasoning && m.reasoning !== 'off'
    const levelOptions = Array.from(
      new Set([...REASONING_LEVEL_OPTIONS, ...levels.map((x) => x.level), m.reasoning].filter((x) => x && x !== 'off'))
    )
    const currentOptions = levelOptions.length ? levelOptions : ['low', 'high', 'max']
    return (
      <div
        className={`model-edit-card${open ? ' expanded' : ''}`}
        key={`${m.id || 'new'}-${index}`}
        onDragOver={(e) => {
          if (dragModelIndex !== null) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
          }
        }}
        onDrop={(e) => {
          e.preventDefault()
          const from = dragModelIndex ?? Number(e.dataTransfer.getData('text/plain'))
          if (Number.isFinite(from) && from !== index) moveModel(from, index)
          setDragModelIndex(null)
        }}
      >
        <div className="model-edit-head">
          <span
            className="model-drag-handle"
            draggable
            title="拖动排序"
            onDragStart={(e) => {
              setDragModelIndex(index)
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', String(index))
            }}
            onDragEnd={() => setDragModelIndex(null)}
          >
            ⠿
          </span>
          {open ? (
            <div className="model-title-inputs">
              <input
                value={m.model || ''}
                onChange={(e) => updateFormModel(index, { model: e.target.value })}
                placeholder="模型 ID"
              />
              <input
                value={m.name || ''}
                onChange={(e) => updateFormModel(index, { name: e.target.value })}
                placeholder="显示名称"
              />
            </div>
          ) : (
            <div className="model-edit-title">
              <b>{m.model || '未填写模型 ID'}</b>
              {m.name && m.name !== m.model && <span>{m.name}</span>}
            </div>
          )}
          <div className="model-edit-tools">
            <button
              className="icon-plain chevron-btn"
              type="button"
              title={open ? '收起' : '展开'}
              onClick={() => setExpandedModel(open ? null : index)}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
                <path
                  d={open ? 'M2 4.5l5 5 5-5' : 'M4.5 2l5 5-5 5'}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <button
              className="icon-plain danger"
              type="button"
              title="移除模型"
              onClick={() => removeFormModel(index)}
            >
              🗑
            </button>
          </div>
        </div>
        {open && (
          <div className="model-edit-body">
            <div className="field-grid">
              <label className="field-block">
                <span>上下文窗口（token）</span>
                <TokenInput
                  value={Number(m.contextWindow) || 0}
                  onChange={(value) => updateFormModel(index, { contextWindow: value })}
                  placeholder="如 128000；留空默认"
                />
              </label>
              <label className="field-block">
                <span>最大输出 token 数</span>
                <TokenInput
                  value={Number(m.maxOutputTokens) || 0}
                  onChange={(value) => updateFormModel(index, { maxOutputTokens: value })}
                  placeholder="如 8192；留空默认"
                />
              </label>
            </div>
            <div className="field-block">
              <span>输入类型</span>
              <div className="check-inline">
                <label className="check">
                  <input type="checkbox" checked disabled /> 文本
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={Array.isArray(m.inputTypes) && m.inputTypes.includes('image')}
                    onChange={(e) =>
                      updateFormModel(index, {
                        inputTypes: e.target.checked
                          ? ['text', 'image']
                          : ['text']
                      })
                    }
                  />{' '}
                  图片
                </label>
              </div>
            </div>
            <div className="reasoning-section">
              <div className="reasoning-head">
                <span>推理等级</span>
                <div className="reasoning-head-right">
                  {reasoningOn && (
                    <label className="current-level">
                      <span>当前档位</span>
                      <select
                        className="select"
                        value={m.reasoning || ''}
                        onChange={(e) => updateFormModel(index, { reasoning: e.target.value })}
                      >
                        {currentOptions.map((lv) => (
                          <option key={lv} value={lv}>
                            {lv}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="toggle-switch" title="推理等级">
                    <input
                      type="checkbox"
                      checked={reasoningOn}
                      onChange={(e) => toggleModelReasoning(index, e.target.checked)}
                    />
                    <span className="toggle-slider" />
                  </label>
                </div>
              </div>
              {reasoningOn && (
                <>
                  <div className="reasoning-row-head">
                    <span>档位</span>
                    <span>API 参数值</span>
                    <span />
                  </div>
                  <div className="reasoning-rows">
                    {levels.map((level, levelIndex) => {
                      const rowOptions = Array.from(
                        new Set([...levelOptions, level.level].filter((x) => x && x !== 'off'))
                      )
                      return (
                        <div className="reasoning-row" key={levelIndex}>
                          <select
                            className="select"
                            value={level.level || ''}
                            onChange={(e) => updateModelLevel(index, levelIndex, { level: e.target.value })}
                          >
                            <option value="">选择档位</option>
                            {rowOptions.map((lv) => (
                              <option key={lv} value={lv}>
                                {lv}
                              </option>
                            ))}
                          </select>
                          <input
                            value={level.apiValue || ''}
                            onChange={(e) => updateModelLevel(index, levelIndex, { apiValue: e.target.value })}
                            placeholder="API 参数值"
                          />
                          <button
                            className="icon-plain danger"
                            type="button"
                            title="删除档位"
                            onClick={() => removeModelLevel(index, levelIndex)}
                          >
                            🗑
                          </button>
                        </div>
                      )
                    })}
                  </div>
                  <button className="btn add-level-btn" type="button" onClick={() => addModelLevel(index)}>
                    ＋ 添加档位
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  function renderProviderForm() {
    if (!providerForm) return null
    const isEdit = providerForm.mode === 'edit'
    const isPreset = providerForm.tab === 'preset'
    const isPresetCreate = providerForm.mode === 'create' && isPreset
    const presets = cfg?.presets || []
    const selectedPreset = providerForm.tab === 'preset' ? providerForm.presetId : ''
    const missingAvailable = availableModels.filter((id) => !providerForm.models.some((m) => m.model === id))
    return (
      <div className="provider-form-wrap">
        {formError && <div className="error">{formError}</div>}
        {!isEdit && (
          <div className="add-tabs">
            <button
              className={providerForm.tab === 'preset' ? 'add-tab active' : 'add-tab'}
              onClick={() => {
                const p = presets.find((x) => x.id === providerForm.presetId) || presets[0]
                if (p) applyPreset(p.id)
              }}
            >
              第三方模型提供商
            </button>
            <button
              className={providerForm.tab === 'custom' ? 'add-tab active' : 'add-tab'}
              onClick={startCustomProvider}
            >
              自定义模型 API
            </button>
          </div>
        )}
        <div className="model-form provider-form">
          {isPreset && (
            <label className="param">
              <span>提供商</span>
              <select
                className="select"
                value={selectedPreset}
                disabled={isEdit}
                onChange={(e) => applyPreset(e.target.value)}
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!isEdit && providerForm.tab === 'custom' && (
            <label className="param">
              <span>Provider ID</span>
              <input
                value={providerForm.id}
                onChange={(e) => setProviderForm({ ...providerForm, id: e.target.value })}
                placeholder="小写字母、数字、横线，如 my-gateway"
              />
            </label>
          )}
          {isPreset ? (
            <>
              <label className="param">
                <span>API 密钥</span>
                <input
                  type="password"
                  value={providerForm.apiKey}
                  onChange={(e) => setProviderForm({ ...providerForm, apiKey: e.target.value })}
                  placeholder={isEdit ? '留空则保留原密钥' : '输入 API 密钥（本地/免鉴权可留空）'}
                />
              </label>
              {isEdit && providerForm.hasKey && (
                <p className="muted field-hint">当前已保存密钥 ••••{providerForm.keyTail || ''}；留空不会改动。</p>
              )}
              <details className="preset-advanced">
                <summary>高级设置</summary>
                <div className="preset-advanced-body">
                  <label className="param">
                    <span>显示名称</span>
                    <input
                      value={providerForm.name}
                      onChange={(e) => setProviderForm({ ...providerForm, name: e.target.value })}
                      placeholder="如 DeepSeek / 本地 Ollama"
                    />
                  </label>
                  <label className="param">
                    <span>API 协议</span>
                    <select
                      className="select"
                      value={providerForm.protocol}
                      onChange={(e) => setProviderForm({ ...providerForm, protocol: e.target.value })}
                    >
                      {(cfg?.protocols || []).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {(cfg?.protocols || []).find((p) => p.id === providerForm.protocol)?.hint && (
                    <p className="muted field-hint">
                      {(cfg?.protocols || []).find((p) => p.id === providerForm.protocol)?.hint}
                    </p>
                  )}
                  <label className="param">
                    <span>API 地址</span>
                    <input
                      value={providerForm.baseURL}
                      onChange={(e) => setProviderForm({ ...providerForm, baseURL: e.target.value })}
                      placeholder="https://api.example.com/v1"
                    />
                  </label>
                </div>
              </details>
            </>
          ) : (
            <>
              <label className="param">
                <span>显示名称</span>
                <input
                  value={providerForm.name}
                  onChange={(e) => setProviderForm({ ...providerForm, name: e.target.value })}
                  placeholder="如 DeepSeek / 本地 Ollama"
                />
              </label>
              <label className="param">
                <span>API 协议</span>
                <select
                  className="select"
                  value={providerForm.protocol}
                  onChange={(e) => setProviderForm({ ...providerForm, protocol: e.target.value })}
                >
                  {(cfg?.protocols || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              {(cfg?.protocols || []).find((p) => p.id === providerForm.protocol)?.hint && (
                <p className="muted field-hint">
                  {(cfg?.protocols || []).find((p) => p.id === providerForm.protocol)?.hint}
                </p>
              )}
              <label className="param">
                <span>API 地址</span>
                <input
                  value={providerForm.baseURL}
                  onChange={(e) => setProviderForm({ ...providerForm, baseURL: e.target.value })}
                  placeholder="https://api.example.com/v1"
                />
              </label>
              <label className="param">
                <span>API 密钥</span>
                <input
                  type="password"
                  value={providerForm.apiKey}
                  onChange={(e) => setProviderForm({ ...providerForm, apiKey: e.target.value })}
                  placeholder={isEdit ? '留空则保留原密钥' : '输入 API 密钥'}
                />
              </label>
              {isEdit && providerForm.hasKey && (
                <p className="muted field-hint">当前已保存密钥 ••••{providerForm.keyTail || ''}；留空不会改动。</p>
              )}
            </>
          )}

          <div className="provider-model-section">
            <div className="model-section-head">
              <div className="section-title">模型</div>
              <button className="btn" type="button" disabled={listing} onClick={() => void fetchAvailableModels()}>
                {listing ? '获取中…' : '获取可用模型'}
              </button>
            </div>
            <p className="muted field-hint">
              {isPresetCreate && providerForm.models.length === 0
                ? '不添加模型时，保存会自动获取该供应商的可用模型；也可以先点“获取可用模型”自己挑，或点“添加模型”手动填写。'
                : '点“获取可用模型”从列表添加，或点“添加模型”手动填写模型 ID。'}
            </p>
            {listError && <div className="inline-error">{listError}</div>}
            {missingAvailable.length > 0 && (
              <div className="available-models">
                <div className="available-models-head muted">获取到的模型（点击添加）</div>
                {missingAvailable.map((id) => (
                  <div className="available-model-row" key={id}>
                    <span className="mono">{id}</span>
                    <button className="btn" type="button" onClick={() => addFormModel(id)}>
                      添加
                    </button>
                  </div>
                ))}
              </div>
            )}
            {providerForm.models.length > 0 ? (
              <div className="model-cards">{providerForm.models.map((m, index) => renderModelCard(m, index))}</div>
            ) : (
              <p className="muted">还没有模型。</p>
            )}
            <button className="btn add-model-btn" type="button" onClick={addBlankModel}>
              ＋ 添加模型
            </button>
          </div>
        </div>
        <div className="modal-actions">
          <button className="btn" type="button" disabled={formBusy} onClick={closeProviderModal}>
            取消
          </button>
          <button className="btn primary" type="button" disabled={formBusy} onClick={() => void saveProviderForm()}>
            {formBusy ? '保存中…' : isEdit ? '保存' : '创建供应商'}
          </button>
        </div>
      </div>
    )
  }

  const embeddingStatus = cfg?.embedding?.status
  const embeddingHint = embeddingStatusHint(embeddingStatus?.status)

  return (
    <section className="page" ref={pageRef}>
      <header className="page-head" ref={headerRef}>
        <h1>模型</h1>
        <div className="head-actions">
          <div className="head-menu-anchor" ref={headMenuRef}>
            <button
              type="button"
              className="chat-icon-btn"
              aria-label="模型开关"
              title="模型开关"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="1.6" />
                <circle cx="12" cy="12" r="1.6" />
                <circle cx="19" cy="12" r="1.6" />
              </svg>
            </button>
            {menuOpen && menuPos && (
              <div
                className="chat-popover models-menu"
                role="menu"
                style={{ top: menuPos.top, right: menuPos.right, bottom: menuPos.bottom }}
              >
                <label className="chat-menu-row chat-menu-switch">
                  <span className="chat-menu-label">允许调用模型</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={cfg?.modelEnabled === true}
                    disabled={!cfg}
                    onChange={(e) => void toggleModelEnabled(e.target.checked)}
                  />
                </label>
                <label className="chat-menu-row chat-menu-switch">
                  <span className="chat-menu-label">优先联网模型</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={cfg?.preferCloud === true}
                    disabled={!cfg || cfg?.modelEnabled !== true}
                    onChange={(e) => void togglePreferCloud(e.target.checked)}
                  />
                </label>
                <label className="chat-menu-row chat-menu-switch">
                  <span className="chat-menu-label">允许联网搜索</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={cfg?.webSearch?.enabled === true}
                    disabled={!cfg}
                    onChange={(e) => void toggleWebSearch(e.target.checked)}
                  />
                </label>
                <div className="chat-menu-note">
                  总开关关闭后聊天、任务和视觉都走离线；未选择 DeepSeek 供应商时联网搜索用 Bing 兜底。
                </div>
              </div>
            )}
          </div>
          <RefreshButton onClick={refreshModels} />
        </div>
      </header>
      <p className="page-desc">对话模型和视觉模型各可选联网/本地，均可留空；总开关关闭时走离线。</p>

      {error && <div className="error">{error}</div>}
      {cfg?.encryption === 'none' && (
        <div className="error">系统安全存储不可用，API 密钥会以明文保存在本地 models.json。</div>
      )}

      <div className="panel model-route-panel">
        <div className="model-route-group">
          <div className="model-route-line">
            <div className="model-route-group-title">对话模型</div>
            <div className="model-route-selects">
              <label className="param">
                <span>联网</span>
                <ClearableSelect
                  value={cfg?.routing?.online || ''}
                  options={modelOptions}
                  disabled={!cfg}
                  onChange={(value) => void changeRouting('online', value)}
                />
              </label>
              <label className="param">
                <span>本地</span>
                <ClearableSelect
                  value={cfg?.routing?.local || ''}
                  options={modelOptions}
                  disabled={!cfg}
                  onChange={(value) => void changeRouting('local', value)}
                />
              </label>
            </div>
          </div>
        </div>
        <div className="model-route-group">
          <div className="model-route-line">
            <div className="model-route-group-title">视觉模型</div>
            <div className="model-route-selects">
              <label className="param">
                <span>联网</span>
                <ClearableSelect
                  value={cfg?.routing?.visionOnline || ''}
                  options={visionModelOptions}
                  disabled={!cfg}
                  onChange={(value) => void changeRouting('visionOnline', value)}
                />
              </label>
              <label className="param">
                <span>本地</span>
                <ClearableSelect
                  value={cfg?.routing?.visionLocal || ''}
                  options={visionModelOptions}
                  disabled={!cfg}
                  onChange={(value) => void changeRouting('visionLocal', value)}
                />
              </label>
            </div>
          </div>
        </div>
        <div className="model-route-group">
          <div className="model-route-line">
            <div className="model-route-group-title">联网搜索</div>
            <div className="model-route-selects model-route-selects-single">
              <label className="param">
                <span>DS</span>
                <ClearableSelect
                  value={cfg?.webSearch?.providerId || ''}
                  options={(cfg?.webSearch?.providers || []).map((provider) => ({
                    value: provider.id,
                    label: `${provider.name}${provider.keyTail ? `（…${provider.keyTail}）` : ''}`
                  }))}
                  disabled={!cfg}
                  placeholder="请选择"
                  clearTitle="清空选中的 DeepSeek 供应商"
                  onChange={(value) => void changeWebSearchProvider(value)}
                />
              </label>
            </div>
          </div>
          {!cfg?.webSearch?.providers?.length && (
            <p className="muted">
              还没有 DeepSeek 供应商，先用 Bing 兜底；可在下方添加。
            </p>
          )}
          <p className="muted">
            未选 DeepSeek 时用 Bing 兜底 · web_search {cfg?.webSearch?.usage?.webSearch ?? 0} 次 · web_fetch{' '}
            {cfg?.webSearch?.usage?.webFetch ?? 0} 次
          </p>
        </div>
      </div>

      <div className="panel model-embedding-panel">
        <div className="model-limits-head">
          <div>
            <h2>知识库嵌入</h2>
            <p className="muted">
              不配置时只用 FTS5；联网和本地都配置时，按“优先联网模型”选择使用哪一个。
            </p>
          </div>
          <div className="head-actions">
            <button
              className="btn primary"
              type="button"
              disabled={embeddingBusy || !cfg}
              onClick={() => void saveEmbedding()}
            >
              {embeddingBusy ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
        <div className="model-route-group">
          <div className="model-route-line">
            <div className="model-route-group-title">联网嵌入</div>
            <div className="model-route-selects">
            <label className="param">
              <span>供应商</span>
              <ClearableSelect
                value={embeddingDraft.onlineProviderId}
                options={onlineProviderOptions}
                disabled={!cfg}
                placeholder="未选择"
                clearTitle="清空联网嵌入供应商"
                ariaLabel="联网嵌入供应商"
                onChange={(value) =>
                  setEmbeddingDraft((old) => ({
                    ...old,
                    onlineProviderId: value,
                    onlineModel: value === old.onlineProviderId ? old.onlineModel : ''
                  }))
                }
              />
            </label>
            <label className="param">
              <span>模型</span>
              <CreatableSelect
                value={embeddingDraft.onlineModel}
                options={onlineModelOptions}
                disabled={!cfg || !embeddingDraft.onlineProviderId}
                placeholder="未选择"
                clearTitle="清空联网嵌入模型"
                ariaLabel="联网嵌入模型"
                onChange={(value) =>
                  setEmbeddingDraft((old) => ({ ...old, onlineModel: value }))
                }
                onCreate={createEmbeddingModel}
                onDelete={deleteEmbeddingModel}
              />
            </label>
            </div>
          </div>
          {embeddingOnlineModelsError && (
            <div className="error">{embeddingOnlineModelsError}</div>
          )}
          {cfg?.embedding?.online?.error && <div className="error">{cfg.embedding.online.error}</div>}
        </div>
        <div className="model-route-group">
          <div className="model-route-line">
            <div className="model-route-group-title">本地嵌入</div>
            <div className="model-route-selects">
            <label className="param">
              <span>供应商</span>
              <ClearableSelect
                value={embeddingDraft.localProviderId}
                options={localProviderOptions}
                disabled={!cfg}
                placeholder="未选择"
                clearTitle="清空本地嵌入供应商"
                ariaLabel="本地嵌入供应商"
                onChange={(value) =>
                  setEmbeddingDraft((old) => ({
                    ...old,
                    localProviderId: value,
                    localModel: value === old.localProviderId ? old.localModel : ''
                  }))
                }
              />
            </label>
            <label className="param">
              <span>模型</span>
              <CreatableSelect
                value={embeddingDraft.localModel}
                options={localModelOptions}
                disabled={!cfg || !embeddingDraft.localProviderId}
                placeholder="未选择"
                clearTitle="清空本地嵌入模型"
                ariaLabel="本地嵌入模型"
                onChange={(value) =>
                  setEmbeddingDraft((old) => ({ ...old, localModel: value }))
                }
                onCreate={createEmbeddingModel}
                onDelete={deleteEmbeddingModel}
                />
              </label>
            </div>
          </div>
          {embeddingLocalModelsError && (
            <div className="error">{embeddingLocalModelsError}</div>
          )}
          {cfg?.embedding?.local?.error && (
            <div className="error">{cfg.embedding.local.error}</div>
          )}
        </div>
        {embeddingError && <div className="error">{embeddingError}</div>}
        <p className="muted">
          当前使用：{embeddingActiveLabel(cfg)}。向量 {cfg?.embedding?.status?.embeddedChunks ?? 0}/
          {cfg?.embedding?.status?.totalChunks ?? 0}
          {embeddingHint && (
            <span
              className={`embedding-status ${embeddingHint.tone}`}
              title={embeddingHint.tone === 'bad' ? embeddingStatus?.error || undefined : undefined}
            >
              {embeddingHint.text}
            </span>
          )}
        </p>
      </div>

      <div className="panel model-limits-panel">
        <div className="model-limits-head">
          <div>
            <h2>模型调用上限</h2>
            <p className="muted">所有常规模型调用共用；输出上限包含推理 token。</p>
          </div>
          <button
            className="btn primary"
            type="button"
            disabled={limitsBusy || !cfg}
            onClick={() => void saveLimits()}
          >
            {limitsBusy ? '保存中…' : '保存'}
          </button>
        </div>
        <div className="field-grid">
          <label className="field-block">
            <span>单次输入上限（token）</span>
            <TokenInput
              value={Number(limitsDraft.inputTokens) || 0}
              onChange={(value) => setLimitsDraft((old) => ({ ...old, inputTokens: value }))}
              placeholder="如 16384"
            />
          </label>
          <label className="field-block">
            <span>单次输出上限（token）</span>
            <TokenInput
              value={Number(limitsDraft.outputTokens) || 0}
              onChange={(value) => setLimitsDraft((old) => ({ ...old, outputTokens: value }))}
              placeholder="如 8192"
            />
          </label>
        </div>
        {limitsError && <div className="error">{limitsError}</div>}
        {cfg?.budget && (
          <p className="muted model-limits-effective">
            实际生效：输入 {formatTokenCount(cfg.budget.inputTokens) || cfg.budget.inputTokens} token / 输出{' '}
            {formatTokenCount(cfg.budget.outputTokens) || cfg.budget.outputTokens} token
            {cfg.budget.contextTokens > 0
              ? `；当前模型链最小上下文 ${formatTokenCount(cfg.budget.contextTokens) || cfg.budget.contextTokens} token`
              : '；当前模型链上下文未配置'}
          </p>
        )}
        <p className="muted model-limits-note">
          输入上限按约 0.8 token/字估算裁剪；模型卡片里的上下文窗口和最大输出 token 仍作为模型能力上限。
        </p>
      </div>

      <div className="panel">
        <h2>试聊 / 回退链</h2>
        <p className="muted">用当前选择发送一句话测试模型；失败会自动换下一个。</p>
        <div className="model-chat-row">
          <input
            value={chatText}
            onChange={(e) => setChatText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void sendChat()
              }
            }}
            placeholder="输入一句话测试模型"
          />
          <button className="btn" disabled={chatBusy || !chatText.trim()} onClick={sendChat}>
            {chatBusy ? '请求中…' : '发送'}
          </button>
        </div>
        {chatResult && (
          <div className={chatResult.ok ? 'model-chat-result ok' : 'model-chat-result bad'}>
            <div className="model-chat-meta">
              {chatResult.ok
                ? [
                    chatResult.model && chatResult.model !== chatResult.name
                      ? `${chatResult.name || chatResult.modelId} · ${chatResult.model}`
                      : chatResult.name || chatResult.modelId,
                    chatResult.latencyMs != null ? `${chatResult.latencyMs} ms` : '',
                    chatResult.usage?.completion_tokens && chatResult.latencyMs
                      ? `${(chatResult.usage.completion_tokens / (chatResult.latencyMs / 1000)).toFixed(1)} tok/s`
                      : '',
                    chatResult.usage?.completion_tokens ? `${chatResult.usage.completion_tokens} tok` : ''
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : chatResult.error}
            </div>
            {chatResult.content && <div className="model-chat-content">{chatResult.content}</div>}
            {chatResult.attempts && chatResult.attempts.length > 1 && (
              <div className="muted model-attempts">
                回退：
                {chatResult.attempts.map((a) => `${a.name}${a.ok ? '✓' : '✗'}`).join(' → ')}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="panel">
        <h2>已配置供应商</h2>
        <div className="model-list">
          {(cfg?.providers || []).map((p) => {
            const models = modelsOf(p.id)
            const editing = providerForm?.mode === 'edit' && providerForm.id === p.id
            const pt = providerTests[p.id]
            const testing = !!pt && pt.error === '测试中…'
            return (
              <div className="model-card-wrap provider-card" key={p.id}>
                <div className="model-card">
                  <div className="model-main">
                    <div className="model-title">
                      <b>{p.name}</b>
                      {p.keyBroken && <span className="bad">密钥无法解密，请重新填写</span>}
                      {!p.keyBroken && p.hasKey && <span className="muted">密钥 ••••{p.keyTail}</span>}
                      {!p.keyBroken && !p.hasKey && <span className="muted">未填密钥</span>}
                    </div>
                    <div className="model-sub mono">
                      {protocolLabel(p.protocol)} · {p.baseURL}
                    </div>
                    <div className="muted provider-meta">{models.length} 个模型</div>
                    {pt && !testing && (
                      <div className={pt.ok ? 'ok model-test' : 'bad model-test'}>
                        {pt.ok
                          ? `连通正常 · ${pt.latencyMs ?? '—'} ms · ${pt.reply || '已回复'}`
                          : `测试失败：${pt.error || '未知错误'}`}
                      </div>
                    )}
                  </div>
                  <div className="model-actions">
                    <button className="btn" disabled={testing} onClick={() => void testProvider(p)}>
                      {testing ? '测试中…' : '测试连通'}
                    </button>
                    <button className="btn" onClick={() => openEditProvider(p)}>
                      编辑
                    </button>
                    <button className="btn danger" onClick={() => setDeleteProviderTarget(p)}>
                      删除
                    </button>
                  </div>
                </div>
                {editing && <div className="model-edit-inline provider-inline-edit">{renderProviderForm()}</div>}
              </div>
            )
          })}
          {!cfg?.providers?.length && (
            <p className="muted">还没有供应商。点下方按钮添加 DeepSeek、Ollama 或自定义 API。</p>
          )}
        </div>
        {!providerForm && (
          <button className="add-provider-bar provider-add-bar" onClick={startCreateProvider}>
            ＋ 添加模型提供商
          </button>
        )}
      </div>

      {providerForm?.mode === 'create' && (
        <div className="panel provider-create-panel">
          <div className="section-title">添加模型提供商</div>
          {renderProviderForm()}
        </div>
      )}

      {deleteProviderTarget && (
        <div className="modal-mask" onClick={() => setDeleteProviderTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>删除供应商</h2>
            <p className="muted">
              删除「{deleteProviderTarget.name}」？它的模型和保存的 API 密钥也会一起删除，不可恢复。
            </p>
            <div className="modal-actions">
              <button className="btn" onClick={() => setDeleteProviderTarget(null)}>
                取消
              </button>
              <button className="btn danger" onClick={() => void deleteProvider()}>
                删除
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </section>
  )
}
