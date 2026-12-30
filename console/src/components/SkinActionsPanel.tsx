import { Fragment, useEffect, useRef, useState } from 'react'
import {
  api,
  type PetState,
  type SkinActionEntry,
  type SkinCustomAction,
  type SkinDetail,
  type SkinManageResult,
  type SkinTrigger,
  type SkinVideoPick
} from '../api'
import SkinCustomActionDialog from './SkinCustomActionDialog'
import ConfirmDialog from './ConfirmDialog'
import SkinPreviewModal from './SkinPreviewModal'
import SkinTimelineModal from './SkinTimelineModal'
import VideoThumb from './VideoThumb'
import { CheckIcon, EditIcon, EyeIcon, TimelineIcon, TrashIcon, UploadIcon } from './SkinIcons'
import { captureFirstFrameDataUrl } from '../lib/skin-video'
import { useEscapeKey } from '../hooks/useEscapeKey'

interface Props {
  state: PetState | null
  targetSkinId: string
  onRefresh: () => void
  notify: (message: string) => void
  onClose: () => void
}

type GroupKey = 'idle' | 'click' | 'mutter' | 'dragged' | 'sleep'
type SleepPart = 'start' | 'loop' | 'end'

const GROUPS: Array<{ key: GroupKey; title: string }> = [
  { key: 'idle', title: '待机' },
  { key: 'dragged', title: '拖拽' },
  { key: 'mutter', title: '说话' },
  { key: 'sleep', title: '睡眠' },
  { key: 'click', title: '点击回应' }
]

const ADD_LABELS: Record<GroupKey, string> = {
  idle: '上传待机视频',
  click: '添加点击回应',
  mutter: '添加说话',
  dragged: '添加拖拽',
  sleep: '添加睡眠'
}

const TOP_FIXED_KEYS: GroupKey[] = ['idle', 'dragged', 'mutter', 'sleep']

const EMPTY_HINTS: Record<GroupKey, string> = {
  idle: '常驻画面',
  click: '',
  mutter: '说话时循环播放',
  dragged: '悬空循环、松手落下',
  sleep: '按睡眠动作序列播放'
}

const SLEEP_SLOTS: Array<{ part: SleepPart; semantic: string; label: string }> = [
  { part: 'start', semantic: 'state.sleep.start', label: '睡眠-开始' },
  { part: 'loop', semantic: 'state.sleep', label: '睡眠-循环' },
  { part: 'end', semantic: 'state.sleep.end', label: '睡眠-起来' }
]

function triggersSummary(action: SkinCustomAction, festivals: Map<string, string>): string {
  const triggers = action.triggers || []
  const parts: string[] = []
  for (const trigger of triggers) {
    if (trigger.type === 'auto') {
      const social = trigger.social ? '，社交' : ''
      parts.push(
        `日常池：权重 ${trigger.weight}，最低精力 ${trigger.minEnergy}，心情 ${trigger.moodBias >= 0 ? '+' : ''}${trigger.moodBias}${social}`
      )
    } else if (trigger.type === 'festival') {
      const name = festivals.get(trigger.holiday) || trigger.holiday
      parts.push('节日：' + name)
    }
  }
  return parts.join('；')
}

function baseVideoName(fileName?: string): string {
  return String(fileName || '').replace(/\.(?:webm|mp4)$/i, '')
}

export default function SkinActionsPanel({
  state,
  targetSkinId,
  onRefresh,
  notify,
  onClose
}: Props) {
  const [detail, setDetail] = useState<SkinDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [generatingLines, setGeneratingLines] = useState(false)
  const [backgroundGenerating, setBackgroundGenerating] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<{ label: string; src: string } | null>(null)
  const [timelineSemantic, setTimelineSemantic] = useState<string | null>(null)
  const [customDialog, setCustomDialog] = useState<{
    mode: 'add' | 'edit'
    action?: SkinCustomAction
    video?: SkinVideoPick
    scope: 'daily' | 'festival'
  } | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'action'; entry: SkinActionEntry }
    | { kind: 'custom'; action: SkinCustomAction }
    | null
  >(null)
  const thumbnailAttemptRef = useRef('')

  useEscapeKey(true, () => {
    if (!busy) onClose()
  })

  useEffect(() => {
    setPreview(null)
    setTimelineSemantic(null)
    setCustomDialog(null)
    setDialogError('')
    setDeleteTarget(null)
    if (!targetSkinId) {
      setDetail(null)
      setLoading(false)
      setError('')
      return
    }
    let alive = true
    setDetail(null)
    setError('')
    setLoading(true)
    const load = async () => {
      try {
        const result = await api.getSkinDetail(targetSkinId)
        if (!alive) return
        if (result.ok) setDetail(result)
        else setError(result.error || '读取动作配置失败')
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (alive) setLoading(false)
      }
    }
    void load()
    return () => {
      alive = false
    }
  }, [targetSkinId])

  useEffect(() => {
    if (!targetSkinId || !detail) return
    let alive = true
    const check = async () => {
      try {
        const result = await api.getSkinActionLineJobs()
        if (!alive || !result.ok) return
        const job = (result.jobs || []).find((item) => item.skinId === targetSkinId)
        if (job && job.running) {
          setGeneratingLines(true)
          setBackgroundGenerating(true)
        } else if (job && job.seen === false) {
          announceLineJobFinished(job)
          void api.ackSkinActionLineJob(targetSkinId)
          onRefresh()
        }
      } catch {}
    }
    void check()
    return () => {
      alive = false
    }
  }, [targetSkinId, detail])

  useEffect(() => {
    if (!backgroundGenerating) return
    let alive = true
    const poll = async () => {
      try {
        const result = await api.getSkinActionLineJobs()
        if (!alive || !result.ok) return
        const job = (result.jobs || []).find((item) => item.skinId === targetSkinId)
        if (!job) {
          setBackgroundGenerating(false)
          setGeneratingLines(false)
          return
        }
        if (job.running) return
        setBackgroundGenerating(false)
        setGeneratingLines(false)
        announceLineJobFinished(job)
        void api.ackSkinActionLineJob(targetSkinId)
        onRefresh()
      } catch {}
    }
    void poll()
    const timer = window.setInterval(() => {
      void poll()
    }, 1200)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [backgroundGenerating, targetSkinId])

  useEffect(() => {
    if (!detail || !detail.skin?.editable || detail.skin.thumbnailSrc) return
    const idle = (detail.core && detail.core.idle ? detail.core.idle : []).find(
      (entry) => entry.semantic === 'state.idle'
    )
    const src = idle && (idle.previewSrc || idle.src)
    if (!src) return
    const key = `${detail.skin.id}:${src}`
    if (thumbnailAttemptRef.current === key) return
    thumbnailAttemptRef.current = key
    let alive = true
    const create = async () => {
      const data = await captureFirstFrameDataUrl(src)
      if (!alive || !data) return
      const result = await api.manageSkin({
        op: 'save-thumbnail',
        skinId: detail.skin!.id,
        thumbnailDataUrl: data
      })
      if (alive && result.ok && result.detail) setDetail(result.detail)
    }
    void create().catch(() => {})
    return () => {
      alive = false
    }
  }, [detail?.skin?.id, detail?.skin?.editable, detail?.skin?.thumbnailSrc, detail?.core?.idle])

  if (!targetSkinId) return null

  const skinId = detail?.skin?.id || targetSkinId
  const initialName =
    (state?.skins || []).find((skin) => skin.id === targetSkinId)?.name || targetSkinId
  const editable = !!detail?.skin?.editable
  const festivalMap = new Map((detail?.festivals || []).map((festival) => [festival.id, festival.name]))
  const draggedEntries = (detail?.core && detail.core.dragged) || []
  const timelineEntry = timelineSemantic
    ? draggedEntries.find((entry) => entry.semantic === timelineSemantic) || null
    : null
  const customActions = detail?.customActions || []
  const dailyCustom = customActions.filter((action) =>
    (action.triggers || []).some((trigger) => trigger.type === 'auto')
  )
  const festivalCustom = customActions.filter((action) =>
    (action.triggers || []).some((trigger) => trigger.type === 'festival')
  )
  const fixedLineTargets = ['click', 'dragged', 'sleep'].reduce(
    (total, key) => total + ((detail?.core && detail.core[key]) || []).length,
    0
  )
  const canGenerateActionLines =
    dailyCustom.length > 0 || festivalCustom.length > 0 || fixedLineTargets > 0
  const topFixedGroups = GROUPS.filter((group) => TOP_FIXED_KEYS.includes(group.key))
  const otherFixedGroups = GROUPS.filter((group) => !TOP_FIXED_KEYS.includes(group.key))

  function showFailure(e: unknown) {
    const message = e instanceof Error ? e.message : String(e)
    setError(message)
    notify(message)
  }

  function announceLineJobFinished(job: {
    ok?: boolean | null
    generated?: number
    total?: number
    error?: string
  }) {
    if (job.ok) {
      notify(`后台动作台词生成完成：${job.generated ?? 0}/${job.total ?? 0} 个动作`)
    } else {
      notify(job.error || '后台动作台词生成失败')
    }
  }

  async function runOperation(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await task()
    } catch (e) {
      showFailure(e)
    } finally {
      setBusy(false)
    }
  }

  async function pickVideo(): Promise<SkinVideoPick | null> {
    const picked = await api.pickSkinVideo()
    if (picked.canceled) return null
    if (!picked.ok) throw new Error(picked.error || '无法读取视频')
    return picked
  }

  async function pickVideos(): Promise<SkinVideoPick[]> {
    const picked = await api.pickSkinVideos()
    if (picked.canceled) return []
    if (!picked.ok) throw new Error(picked.error || '无法读取视频')
    return (picked.videos || []).filter((video) => video && video.path)
  }

  function applyResult(result: SkinManageResult, success: string) {
    if (!result.ok) throw new Error(result.error || '操作失败')
    if (result.detail) setDetail(result.detail)
    notify(success)
    onRefresh()
  }

  async function runManage(payload: Record<string, unknown>, success: string) {
    const result = await api.manageSkin({ skinId, ...payload })
    applyResult(result, success)
  }

  function handleAddGroup(group: GroupKey) {
    void runOperation(async () => {
      if (group === 'click') {
        const pickedList = await pickVideos()
        if (!pickedList.length) return
        await runManage(
          {
            op: 'add-click',
            files: pickedList.map((picked) => ({
              filePath: picked.path,
              name: baseVideoName(picked.name) || '点击回应'
            }))
          },
          pickedList.length > 1
            ? `已新增 ${pickedList.length} 个点击回应动作`
            : '已新增点击回应动作'
        )
        return
      }
      const picked = await pickVideo()
      if (!picked) return
      if (
        group === 'idle' ||
        group === 'mutter' ||
        group === 'dragged' ||
        group === 'sleep'
      ) {
        const thumbnailDataUrl =
          group === 'idle' && picked.url ? await captureFirstFrameDataUrl(picked.url) : ''
        await runManage(
          {
            op: 'set-fixed',
            group,
            filePath: picked.path,
            ...(thumbnailDataUrl ? { thumbnailDataUrl } : {})
          },
          '已更新固定动作'
        )
      }
    })
  }

  function handleAddSleepClip(part: SleepPart) {
    void runOperation(async () => {
      const picked = await pickVideo()
      if (!picked) return
      await runManage(
        { op: 'set-sleep-clip', part, filePath: picked.path },
        '已更新睡眠动作'
      )
    })
  }

  function handleRemove(entry: SkinActionEntry) {
    if (entry.semantic === 'state.idle') return
    setDeleteTarget({ kind: 'action', entry })
  }

  function removeAction(entry: SkinActionEntry) {
    void runOperation(async () => {
      await runManage({ op: 'remove', semantic: entry.semantic }, '已删除动作')
      if (timelineSemantic === entry.semantic) setTimelineSemantic(null)
    })
  }

  function handleRemoveCustom(action: SkinCustomAction) {
    setDeleteTarget({ kind: 'custom', action })
  }

  function toggleCustomEnabled(action: SkinCustomAction, enabled: boolean) {
    void runOperation(async () => {
      await runManage(
        { op: 'update', semantic: action.semantic, patch: { enabled } },
        enabled ? '已启用动作' : '已停用动作'
      )
    })
  }

  function removeCustomAction(action: SkinCustomAction) {
    void runOperation(async () => {
      await runManage({ op: 'remove', semantic: action.semantic }, '已删除自定义动作')
    })
  }

  function confirmDelete() {
    const target = deleteTarget
    if (!target) return
    setDeleteTarget(null)
    if (target.kind === 'action') removeAction(target.entry)
    else removeCustomAction(target.action)
  }

  function handleAddCustom(preset: 'daily' | 'festival') {
    void runOperation(async () => {
      if (preset === 'daily') {
        const pickedList = await pickVideos()
        if (!pickedList.length) return
        await runManage(
          {
            op: 'add-custom',
            files: pickedList.map((picked) => ({
              filePath: picked.path,
              name: baseVideoName(picked.name) || '日常动作'
            })),
            triggers: [
              { type: 'auto', weight: 1, minEnergy: 20, moodBias: 0, social: false }
            ],
            enabled: true
          },
          pickedList.length > 1
            ? `已新增 ${pickedList.length} 个日常动作`
            : '已新增日常动作'
        )
        return
      }
      const picked = await pickVideo()
      if (!picked) return
      setDialogError('')
      setCustomDialog({ mode: 'add', video: picked, scope: preset })
    })
  }

  function generateActionLines() {
    if (!detail || generatingLines) return
    const targetSkinId = detail.skin?.id || skinId
    setGeneratingLines(true)
    setError('')
    notify('已开始后台生成动作台词，可以关闭此窗口')
    void (async () => {
      try {
        const result = await api.generateSkinActionLines(targetSkinId)
        if (!result.ok) throw new Error(result.error || '生成动作台词失败')
        const generated = result.generated ?? 0
        const total = result.total ?? generated
        notify(
          result.missing
            ? `已生成 ${generated}/${total} 个动作台词，其余使用默认台词`
            : `已为 ${generated} 个动作生成台词`
        )
        onRefresh()
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        setError(message)
        notify(message)
      } finally {
        void api.ackSkinActionLineJob(targetSkinId)
        setGeneratingLines(false)
      }
    })()
  }

  function handleDialogSubmit(payload: {
    name: string
    triggers: SkinTrigger[]
    enabled: boolean
  }) {
    if (!customDialog || busy) return
    const dialog = customDialog
    setBusy(true)
    setDialogError('')
    setError('')
    const work = async () => {
      let result: SkinManageResult
      if (dialog.mode === 'add') {
        if (!dialog.video?.path) throw new Error('缺少动作视频')
        result = await api.manageSkin({
          skinId,
          op: 'add-custom',
          filePath: dialog.video.path,
          name: payload.name,
          triggers: payload.triggers,
          enabled: payload.enabled
        })
      } else if (dialog.action) {
        result = await api.manageSkin({
          skinId,
          op: 'update',
          semantic: dialog.action.semantic,
          patch: {
            name: payload.name,
            triggers: payload.triggers,
            enabled: payload.enabled
          }
        })
      } else {
        throw new Error('缺少要编辑的动作')
      }
      if (!result.ok) throw new Error(result.error || '保存失败')
      if (result.detail) setDetail(result.detail)
      setCustomDialog(null)
      notify(dialog.mode === 'add' ? '已添加自定义动作' : '已保存自定义动作')
      onRefresh()
    }
    work()
      .catch((e) => {
        const message = e instanceof Error ? e.message : String(e)
        setDialogError(message)
        setError(message)
        notify(message)
      })
      .finally(() => setBusy(false))
  }

  function handleTimelineSave(patch: {
    holdStart: number
    holdEnd: number
    fallStart: number | null
  }) {
    if (!timelineEntry) return
    void runOperation(async () => {
      await runManage(
        { op: 'update', semantic: timelineEntry.semantic, patch },
        '已保存拖拽时间线'
      )
      setTimelineSemantic(null)
    })
  }

  function renderCustomCard(
    action: SkinCustomAction,
    scope: 'daily' | 'festival'
  ) {
    const summary = triggersSummary(action, festivalMap)
    const previewSrc = action.previewSrc || action.src || ''
    return (
      <div className="skin-video-card" key={action.semantic || action.id}>
        <div className="skin-video-frame" title={scope === 'daily' ? undefined : summary}>
          <VideoThumb src={previewSrc} />
          <div className="skin-tile-actions">
            <div className="skin-tile-action-group">
              {previewSrc && (
                <button
                  type="button"
                  className="skin-tile-icon"
                  aria-label={`预览 ${action.name}`}
                  title="预览"
                  disabled={busy}
                  onClick={() => setPreview({ label: action.name, src: previewSrc })}
                >
                  <EyeIcon />
                </button>
              )}
              {editable && (
                <button
                  type="button"
                  className="skin-tile-icon"
                  aria-label={`编辑 ${action.name}`}
                  title="编辑"
                  disabled={busy}
                  onClick={() => {
                    setDialogError('')
                    setCustomDialog({ mode: 'edit', action, scope })
                  }}
                >
                  <EditIcon />
                </button>
              )}
            </div>
            {editable && (
              <button
                type="button"
                className="skin-tile-icon danger"
                aria-label={`删除 ${action.name}`}
                title="删除"
                disabled={busy}
                onClick={() => handleRemoveCustom(action)}
              >
                <TrashIcon />
              </button>
            )}
          </div>
          {editable && (
            <button
              type="button"
              role="switch"
              aria-checked={action.enabled !== false}
              aria-label={`启用 ${action.name}`}
              title={action.enabled === false ? '已停用，点击启用' : '已启用，点击停用'}
              className={`skin-tile-enable${action.enabled === false ? ' off' : ''}`}
              disabled={busy}
              onClick={() => toggleCustomEnabled(action, action.enabled === false)}
            >
              {action.enabled === false ? null : <CheckIcon />}
            </button>
          )}
        </div>
        <div className="skin-tile-caption">
          <span className="skin-tile-name" title={action.name}>
            {action.name}
          </span>
        </div>
        {scope !== 'daily' && (
          <div className="skin-tile-meta" title={summary}>
            {action.enabled === false ? '已停用 · ' : ''}
            {summary}
          </div>
        )}
      </div>
    )
  }

  function renderAddTile(
    group: GroupKey,
    hint: string = EMPTY_HINTS[group],
    onClick: () => void = () => handleAddGroup(group),
    label: string = ADD_LABELS[group]
  ) {
    return (
      <button
        type="button"
        className="skin-video-add"
        aria-label={label}
        title={label}
        disabled={busy}
        onClick={onClick}
      >
        <span className="skin-video-add-plus" aria-hidden="true">
          +
        </span>
        {hint ? <span className="skin-video-add-text">{hint}</span> : null}
      </button>
    )
  }

  function renderSleepGroup(entries: SkinActionEntry[]) {
    return (
      <div className="skin-group" key="sleep" style={{ gridColumn: 'span 3' }}>
        <div className="skin-group-head">
          <div>
            <b>睡眠</b>
          </div>
        </div>
        <div
          className="skin-video-grid"
          style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}
        >
          {SLEEP_SLOTS.map((slot) => {
            const entry = entries.find((item) => item.semantic === slot.semantic)
            if (!entry) {
              if (!editable) {
                return (
                  <div className="skin-video-card" key={slot.part}>
                    <div className="skin-video-frame">
                      <div className="skin-video-no-preview" />
                    </div>
                    <div className="skin-tile-caption">
                      <span className="skin-tile-name">{slot.label}</span>
                    </div>
                  </div>
                )
              }
              return (
                <Fragment key={slot.part}>
                  {renderAddTile(
                    'sleep',
                    slot.label,
                    () => handleAddSleepClip(slot.part),
                    `上传${slot.label}`
                  )}
                </Fragment>
              )
            }
            const label = entry.label || entry.name || slot.label
            const previewSrc = entry.previewSrc || entry.src || ''
            return (
              <div className="skin-video-card" key={entry.semantic}>
                <div className="skin-video-frame">
                  <VideoThumb src={previewSrc} />
                  <div className="skin-tile-actions">
                    {previewSrc && (
                      <button
                        type="button"
                        className="skin-tile-icon"
                        aria-label={`预览 ${label}`}
                        title="预览"
                        disabled={busy}
                        onClick={() => setPreview({ label, src: previewSrc })}
                      >
                        <EyeIcon />
                      </button>
                    )}
                    {editable && (
                      <button
                        type="button"
                        className="skin-tile-icon danger"
                        aria-label={`删除 ${label}`}
                        title="删除"
                        disabled={busy}
                        onClick={() => handleRemove(entry)}
                      >
                        <TrashIcon />
                      </button>
                    )}
                  </div>
                </div>
                <div className="skin-tile-caption">
                  <span className="skin-tile-name" title={label}>
                    {label}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  function renderFixedGroup(group: (typeof GROUPS)[number]) {
    const entries = (detail?.core && detail.core[group.key]) || []
    const showAdd = editable && (group.key === 'click' || entries.length === 0)
    return (
      <div className="skin-group" key={group.key}>
        <div className="skin-group-head">
          <div>
            <b>{group.title}</b>
          </div>
        </div>
        {entries.length === 0 && !showAdd && (
          <p className="muted skin-empty">还没有这类动作。</p>
        )}
        {(entries.length > 0 || showAdd) && (
          <div className="skin-video-grid">
            {entries.map((entry) => {
              const label = entry.label || entry.name || entry.semantic
              const previewSrc = entry.previewSrc || entry.src || ''
              return (
                <div className="skin-video-card" key={entry.semantic}>
                  <div className="skin-video-frame">
                    <VideoThumb src={previewSrc} />
                    <div className="skin-tile-actions">
                      {previewSrc && (
                        <button
                          type="button"
                          className="skin-tile-icon"
                          aria-label={`预览 ${label}`}
                          title="预览"
                          disabled={busy}
                          onClick={() => setPreview({ label, src: previewSrc })}
                        >
                          <EyeIcon />
                        </button>
                      )}
                      {editable && (
                        <button
                          type="button"
                          className={group.key === 'idle' ? 'skin-tile-icon' : 'skin-tile-icon danger'}
                          aria-label={
                            group.key === 'idle' ? `重新上传 ${label}` : `删除 ${label}`
                          }
                          title={
                            group.key === 'idle' ? '重新上传待机视频' : '删除'
                          }
                          disabled={busy}
                          onClick={() =>
                            group.key === 'idle'
                              ? handleAddGroup('idle')
                              : handleRemove(entry)
                          }
                        >
                          {group.key === 'idle' ? <UploadIcon /> : <TrashIcon />}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="skin-tile-caption">
                    <span className="skin-tile-name" title={label}>
                      {label}
                    </span>
                  </div>
                </div>
              )
            })}
            {showAdd && renderAddTile(group.key)}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="modal-mask" role="dialog" aria-modal="true">
      <div className="modal skin-edit-modal">
        <div className="skin-edit-head">
          <div className="skin-edit-title">
            <h2>{detail?.skin?.name || initialName}</h2>
          </div>
          <div className="skin-edit-head-actions">
            {editable && (
              <button
                type="button"
                className="btn skin-mini-btn"
                disabled={busy || generatingLines || !canGenerateActionLines}
                title={
                  canGenerateActionLines
                    ? '用模型为日常、节日、点击回应、拖拽和睡眠动作重新生成台词，并覆盖现有台词文件'
                    : '当前没有可生成台词的动作'
                }
                onClick={generateActionLines}
              >
                {generatingLines ? '生成中…' : '生成台词'}
              </button>
            )}
            <button type="button" className="btn skin-mini-btn" disabled={busy} onClick={onClose}>
              关闭
            </button>
          </div>
        </div>
        <div className="skin-edit-body">
        {error && <div className="error">{error}</div>}
        {loading && <p className="muted">正在读取动作配置…</p>}
        {detail && !detail.skin?.editable && (
          <div className="skin-readonly">
            当前是发布版的默认形象，动作只读；可以切换或新建自己的视频形象。
          </div>
        )}
        {detail && (
        <>
          <div className="skin-fixed-row">
          {topFixedGroups.map((group) => {
            const entries = (detail.core && detail.core[group.key]) || []
            if (group.key === 'sleep') return renderSleepGroup(entries)
            const showAdd =
              editable &&
              (group.key === 'click' ||
                entries.length === 0)
            const tileCount = entries.length + (showAdd ? 1 : 0)
            return (
              <div
                className="skin-group"
                key={group.key}
                style={{ gridColumn: `span ${Math.max(1, tileCount)}` }}
              >
                <div className="skin-group-head">
                  <div>
                    <b>{group.title}</b>
                  </div>
                </div>
                {entries.length === 0 && !showAdd && (
                  <p className="muted skin-empty">还没有这类动作。</p>
                )}
                {(entries.length > 0 || showAdd) && (
                  <div
                    className="skin-video-grid"
                    style={{
                      gridTemplateColumns: `repeat(${Math.max(1, tileCount)}, minmax(0, 1fr))`
                    }}
                  >
                    {entries.map((entry) => {
                      const label = entry.label || entry.name || entry.semantic
                      const previewSrc = entry.previewSrc || entry.src || ''
                      return (
                        <div className="skin-video-card" key={entry.semantic}>
                          <div className="skin-video-frame">
                            <VideoThumb src={previewSrc} />
                            <div className="skin-tile-actions">
                              <div className="skin-tile-action-group">
                                {previewSrc && (
                                  <button
                                    type="button"
                                    className="skin-tile-icon"
                                    aria-label={`预览 ${label}`}
                                    title="预览"
                                    disabled={busy}
                                    onClick={() => setPreview({ label, src: previewSrc })}
                                  >
                                    <EyeIcon />
                                  </button>
                                )}
                                {editable && group.key === 'dragged' && (
                                  <button
                                    type="button"
                                    className="skin-tile-icon"
                                    aria-label="编辑拖拽时间线"
                                    title="编辑拖拽时间线"
                                    disabled={busy}
                                    onClick={() => setTimelineSemantic(entry.semantic)}
                                  >
                                    <TimelineIcon />
                                  </button>
                                )}
                              </div>
                              {editable && (
                                <button
                                  type="button"
                                  className={
                                    group.key === 'idle' ? 'skin-tile-icon' : 'skin-tile-icon danger'
                                  }
                                  aria-label={
                                    group.key === 'idle' ? `重新上传 ${label}` : `删除 ${label}`
                                  }
                                  title={
                                    group.key === 'idle' ? '重新上传待机视频' : '删除'
                                  }
                                  disabled={busy}
                                  onClick={() =>
                                    group.key === 'idle'
                                      ? handleAddGroup('idle')
                                      : handleRemove(entry)
                                  }
                                >
                                  {group.key === 'idle' ? <UploadIcon /> : <TrashIcon />}
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="skin-tile-caption">
                            <span className="skin-tile-name" title={label}>
                              {label}
                            </span>
                            </div>
                        </div>
                      )
                    })}
                    {showAdd && renderAddTile(group.key)}
                  </div>
                )}
              </div>
            )
          })}
          </div>
          {otherFixedGroups.map(renderFixedGroup)}

          {customActions.length === 0 && !editable && (
            <p className="muted skin-empty">还没有自定义动作。</p>
          )}
          {(editable || dailyCustom.length > 0) && (
            <div className="skin-group">
              <div className="skin-group-head">
                <div>
                  <b>日常动作</b>
                </div>
              </div>
              <div className="skin-video-grid">
                {dailyCustom.map((action) => renderCustomCard(action, 'daily'))}
                {editable && (
                  <button
                    type="button"
                    className="skin-video-add"
                    aria-label="新增日常动作"
                    title="新增日常动作"
                    disabled={busy}
                    onClick={() => handleAddCustom('daily')}
                  >
                    <span aria-hidden="true">+</span>
                  </button>
                )}
              </div>
            </div>
          )}
          {(editable || festivalCustom.length > 0) && (
            <div className="skin-group">
              <div className="skin-group-head">
                <div>
                  <b>节日动作</b>
                </div>
              </div>
              <div className="skin-video-grid">
                {festivalCustom.map((action) => renderCustomCard(action, 'festival'))}
                {editable && (
                  <button
                    type="button"
                    className="skin-video-add"
                    aria-label="新增节日动作"
                    title="新增节日动作"
                    disabled={busy}
                    onClick={() => handleAddCustom('festival')}
                  >
                    <span aria-hidden="true">+</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
        </div>

      {customDialog && (
        <SkinCustomActionDialog
          mode={customDialog.mode}
          action={customDialog.action}
          scope={customDialog.scope}
          defaultName={
            customDialog.mode === 'add'
              ? baseVideoName(customDialog.video?.name)
              : undefined
          }
          fileName={customDialog.video?.name}
          festivals={detail?.festivals || []}
          busy={busy}
          error={dialogError}
          onClose={() => {
            if (busy) return
            setCustomDialog(null)
            setDialogError('')
          }}
          onSubmit={handleDialogSubmit}
        />
      )}
      {preview && (
        <SkinPreviewModal
          label={preview.label}
          src={preview.src}
          onClose={() => setPreview(null)}
        />
      )}
      {timelineEntry && (
        <SkinTimelineModal
          key={`${timelineEntry.semantic}:${timelineEntry.file || ''}:${timelineEntry.holdStart ?? ''}`}
          entry={timelineEntry}
          busy={busy}
          onClose={() => setTimelineSemantic(null)}
          onSave={handleTimelineSave}
        />
      )}
      {deleteTarget && (
        <ConfirmDialog
          title={deleteTarget.kind === 'custom' ? '删除自定义动作' : '删除动作'}
          message={
            deleteTarget.kind === 'custom'
              ? `确定删除“${deleteTarget.action.name}”这个自定义动作吗？`
              : `确定删除“${deleteTarget.entry.label || deleteTarget.entry.name || deleteTarget.entry.semantic}”这个动作吗？`
          }
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDelete}
        />
      )}
      </div>
    </div>
  )
}
