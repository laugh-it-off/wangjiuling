import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, type PetState, type RecordingState, type Schedule } from '../api'
import ActionFrequencySlider from '../components/ActionFrequencySlider'
import DataTransferPanel from '../components/DataTransferPanel'
import RefreshButton from '../components/RefreshButton'
import SkinActionsPanel from '../components/SkinActionsPanel'
import SkinCreateDialog from '../components/SkinCreateDialog'
import ConfirmDialog from '../components/ConfirmDialog'
import SkinRenameDialog from '../components/SkinRenameDialog'
import { DEFAULT_ACTION_FREQUENCY } from '../lib/action-frequency'

interface Props {
  state: PetState | null
  onRefresh: () => void
}

const LOCAL_VOICES = [{ name: 'offline', label: 'Huayan · 本地离线女声' }]

const DEFAULT_RECORDING: RecordingState = {
  enabled: false,
  mode: 'screen',
  systemAudio: true,
  microphone: false,
  active: null
}

const EDGE_VOICES = [
  { name: 'zh-CN-XiaoyiNeural', label: '晓伊 · 在线女声' },
  { name: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 在线女声' },
  { name: 'zh-CN-YunxiNeural', label: '云希 · 在线男声' },
  { name: 'zh-CN-YunjianNeural', label: '云健 · 在线男声' }
]

function shortVoice(name: string): string {
  if (name === 'offline') return '本地 Huayan'
  if (!name) return '晓晓'
  const m = name.match(/(Xiaoxiao|Yunxi|Xiaoyi|Yunjian|Yunyang)/i)
  if (m) return m[1]
  return name.replace(/^Microsoft\s+/i, '').split(/\s*[-–(]/)[0].slice(0, 12)
}

export default function Settings({ state, onRefresh }: Props) {
  const [scale, setScale] = useState(state?.scale ?? 80)
  const [opacity, setOpacity] = useState(Math.round((state?.bubbleOpacity ?? 0.3) * 100))
  const [offX, setOffX] = useState(state?.bubbleOffset.x ?? 0)
  const [offY, setOffY] = useState(state?.bubbleOffset.y ?? 0)
  const [bubbleSizeMode, setBubbleSizeMode] = useState<'follow' | 'manual'>(
    state?.bubbleSizeMode === 'manual' ? 'manual' : 'follow'
  )
  const [bubbleSize, setBubbleSize] = useState(state?.bubbleSize ?? 100)
  const [monologueMode, setMonologueMode] = useState<string>(state?.innerMonologueMode ?? 'rules')
  const [nightStart, setNightStart] = useState(state?.schedule?.nightSleepStart ?? '22:00')
  const [nightEnd, setNightEnd] = useState(state?.schedule?.nightSleepEnd ?? '08:00')
  const [napStart, setNapStart] = useState(state?.schedule?.napStart ?? '12:00')
  const [napEnd, setNapEnd] = useState(state?.schedule?.napEnd ?? '13:00')
  const [nightEnabled, setNightEnabled] = useState(state?.schedule?.nightSleepEnabled ?? true)
  const [napEnabled, setNapEnabled] = useState(state?.schedule?.napEnabled ?? true)
  const [monologueTesting, setMonologueTesting] = useState(false)
  const [interactionModel, setInteractionModel] = useState(state?.interactionModelEnabled ?? true)
  const [stickerModel, setStickerModel] = useState(state?.stickerModelEnabled ?? true)
  const [actionFrequency, setActionFrequency] = useState(
    state?.actionFrequency ?? DEFAULT_ACTION_FREQUENCY
  )
  const [permissionOn, setPermissionOn] = useState(state?.permission?.masterEnabled ?? false)
  const [allowAllYellow, setAllowAllYellow] = useState(state?.permission?.allowAllYellow ?? false)
  const [ttsOn, setTtsOn] = useState(state?.ttsEnabled ?? false)
  const [ttsMuted, setTtsMuted] = useState(state?.ttsMuted ?? false)
  const [ttsRate, setTtsRate] = useState(state?.ttsRate ?? 1)
  const [ttsVolume, setTtsVolume] = useState(state?.ttsVolume ?? 50)
  const [ttsVoice, setTtsVoice] = useState(state?.ttsVoice ?? '')
  const [recording, setRecording] = useState<RecordingState>(state?.recording || DEFAULT_RECORDING)
  const [sayText, setSayText] = useState('你好')
  const [toast, setToast] = useState('')
  const [editSkinId, setEditSkinId] = useState<string | null>(null)
  const [createSkinOpen, setCreateSkinOpen] = useState(false)
  const [skinMenu, setSkinMenu] = useState<{ skinId: string; x: number; y: number } | null>(null)
  const [skinDeleteTarget, setSkinDeleteTarget] = useState<{ id: string; name: string } | null>(
    null
  )
  const [skinRenameTarget, setSkinRenameTarget] = useState<{ id: string; name: string } | null>(
    null
  )
  const [skinRenameError, setSkinRenameError] = useState('')
  const [skinBusy, setSkinBusy] = useState(false)
  const toastTimer = useRef<number | null>(null)

  function notify(msg: string) {
    setToast(msg)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 4000)
  }

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current)
    }
  }, [])

  useEffect(() => {
    if (!skinMenu) return
    const close = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.skin-context-menu')) return
      setSkinMenu(null)
    }
    const closeOther = () => setSkinMenu(null)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeOther()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', closeOther)
    window.addEventListener('blur', closeOther)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', closeOther)
      window.removeEventListener('blur', closeOther)
    }
  }, [skinMenu])

  async function deleteSkinById(skinId: string) {
    if (skinBusy) return
    const skin = (state?.skins || []).find((item) => item.id === skinId)
    if (!skin || skin.canDelete === false) return
    setSkinBusy(true)
    try {
      const result = await api.manageSkin({ op: 'delete-skin', skinId })
      if (!result.ok) {
        notify(result.error || '删除形象失败')
        return
      }
      notify('已删除形象')
      if (editSkinId === skinId) setEditSkinId(null)
      onRefresh()
      window.setTimeout(onRefresh, 1000)
    } catch (e) {
      notify(e instanceof Error ? e.message : '删除形象失败')
    } finally {
      setSkinBusy(false)
    }
  }

  async function renameSkinById(skinId: string, name: string) {
    if (skinBusy) return
    const skin = (state?.skins || []).find((item) => item.id === skinId)
    if (!skin || skin.canRename === false) {
      setSkinRenameError('当前形象不能重命名')
      return
    }
    setSkinBusy(true)
    setSkinRenameError('')
    try {
      const result = await api.manageSkin({ op: 'rename-skin', skinId, name })
      if (!result.ok) {
        const message = result.error || '重命名形象失败'
        setSkinRenameError(message)
        notify(message)
        return
      }
      notify('已重命名形象')
      setSkinRenameTarget(null)
      onRefresh()
      window.setTimeout(onRefresh, 1000)
    } catch (e) {
      const message = e instanceof Error ? e.message : '重命名形象失败'
      setSkinRenameError(message)
      notify(message)
    } finally {
      setSkinBusy(false)
    }
  }

  useEffect(() => {
    if (!state) return
    setScale(state.scale)
    setOpacity(Math.round(state.bubbleOpacity * 100))
    setOffX(state.bubbleOffset.x)
    setOffY(state.bubbleOffset.y)
    setBubbleSizeMode(state.bubbleSizeMode === 'manual' ? 'manual' : 'follow')
    setBubbleSize(state.bubbleSize ?? 100)
    setMonologueMode(state.innerMonologueMode || 'rules')
    setNightStart(state.schedule?.nightSleepStart ?? '22:00')
    setNightEnd(state.schedule?.nightSleepEnd ?? '08:00')
    setNapStart(state.schedule?.napStart ?? '12:00')
    setNapEnd(state.schedule?.napEnd ?? '13:00')
    setNightEnabled(state.schedule?.nightSleepEnabled ?? true)
    setNapEnabled(state.schedule?.napEnabled ?? true)
    setActionFrequency(state.actionFrequency ?? DEFAULT_ACTION_FREQUENCY)
    setPermissionOn(state.permission?.masterEnabled ?? false)
    setAllowAllYellow(state.permission?.allowAllYellow ?? false)
    setTtsOn(state.ttsEnabled)
    setTtsMuted(state.ttsMuted)
    setTtsRate(state.ttsRate)
    setTtsVolume(state.ttsVolume)
    setTtsVoice(state.ttsVoice)
    if (state.recording) setRecording(state.recording)
  }, [state])

  useEffect(() => {
    let alive = true
    api
      .getPersona()
      .then((r) => {
        if (!alive || !r?.ok || !r.persona?.name) return
        const name = r.persona.name
        setSayText((prev) => (prev === '你好' || !prev ? `你好，我是${name}` : prev))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const selectedVoice = [...LOCAL_VOICES, ...EDGE_VOICES].some((v) => v.name === ttsVoice)
    ? ttsVoice
    : 'zh-CN-XiaoxiaoNeural'

  function pushOffset(x: number, y: number) {
    setOffX(x)
    setOffY(y)
    api.setBubbleOffset({ x, y })
    notify('已调整气泡位置')
  }

  async function saveSchedule(patch: Partial<Schedule>) {
    const r = await api.setSchedule(patch)
    if (!r.ok) {
      notify(r.error || '作息时间无效')
      if (state) {
        setNightStart(state.schedule?.nightSleepStart ?? '22:00')
        setNightEnd(state.schedule?.nightSleepEnd ?? '08:00')
        setNapStart(state.schedule?.napStart ?? '12:00')
        setNapEnd(state.schedule?.napEnd ?? '13:00')
        setNightEnabled(state.schedule?.nightSleepEnabled ?? true)
        setNapEnabled(state.schedule?.napEnabled ?? true)
      }
      return
    }
    notify('已更新作息')
    onRefresh()
  }

  async function savePermission(patch: { masterEnabled?: boolean; allowAllYellow?: boolean }) {
    const r = await api.setPermission(patch)
    if (!r.ok) {
      notify(r.error || '权限设置失败')
      if (state) {
        setPermissionOn(state.permission?.masterEnabled ?? false)
        setAllowAllYellow(state.permission?.allowAllYellow ?? false)
      }
      return
    }
    notify('已更新操作权限')
    onRefresh()
  }

  async function saveRecording(patch: Partial<RecordingState>) {
    const previous = recording
    setRecording((old) => ({ ...old, ...patch }))
    try {
      const r = await api.setRecording(patch)
      if (!r.ok) {
        setRecording(previous)
        notify(r.error || '录屏设置失败')
        return
      }
      if (r.recording) setRecording(r.recording)
      onRefresh()
    } catch (e) {
      setRecording(previous)
      notify(e instanceof Error ? e.message : '录屏设置失败')
    }
  }

  async function testMonologue() {
    setMonologueTesting(true)
    try {
      const r = await api.testMonologue()
      if (!r.ok) {
        notify(r.error || '没有说出话')
        return
      }
      notify(r.fallback ? `模型没回，已用规则台词：${r.text}` : `说了一句：${r.text}`)
    } finally {
      setMonologueTesting(false)
    }
  }

  return (
    <section className="page">
      <header className="page-head">
        <h1>设置</h1>
        <RefreshButton onClick={onRefresh} />
      </header>
      <div className="panel">
        <div className="panel-head">
          <h2>形象</h2>
          <button type="button" className="btn" onClick={() => setCreateSkinOpen(true)}>
            新建视频形象
          </button>
        </div>
        <div className="skins">
          {(state?.skins || []).map((s) => (
            <button
              key={s.id}
              type="button"
              data-own-contextmenu="1"
              className={state?.skin === s.id ? 'skin on' : 'skin'}
              title={
                s.canEdit === false
                  ? s.name || s.id
                  : `${s.name || s.id}（左键切换；右键${s.isBuiltin ? '编辑' : '编辑或删除'}）`
              }
              onClick={() => {
                if (state?.skin === s.id) return
                api.setSkin(s.id)
                notify('正在切换形象…')
                window.setTimeout(onRefresh, 900)
              }}
              onContextMenu={(event) => {
                event.preventDefault()
                if (s.canEdit === false) return
                setSkinMenu({ skinId: s.id, x: event.clientX, y: event.clientY })
              }}
            >
              {s.name || s.id}
            </button>
          ))}
          {!state?.skins.length && <span className="muted">没有形象包</span>}
        </div>
      </div>

      {editSkinId && (
        <SkinActionsPanel
          state={state}
          targetSkinId={editSkinId}
          onRefresh={onRefresh}
          notify={notify}
          onClose={() => setEditSkinId(null)}
        />
      )}
      {createSkinOpen && (
        <SkinCreateDialog
          notify={notify}
          onRefresh={onRefresh}
          onClose={() => setCreateSkinOpen(false)}
        />
      )}
      {skinDeleteTarget && (
        <ConfirmDialog
          title="删除形象"
          message={`确定删除形象“${skinDeleteTarget.name}”吗？`}
          onCancel={() => {
            if (!skinBusy) setSkinDeleteTarget(null)
          }}
          onConfirm={() => {
            const id = skinDeleteTarget.id
            setSkinDeleteTarget(null)
            void deleteSkinById(id)
          }}
        />
      )}
      {skinRenameTarget && (
        <SkinRenameDialog
          key={skinRenameTarget.id}
          initialName={skinRenameTarget.name}
          busy={skinBusy}
          error={skinRenameError}
          onCancel={() => {
            if (!skinBusy) {
              setSkinRenameTarget(null)
              setSkinRenameError('')
            }
          }}
          onSubmit={(name) => void renameSkinById(skinRenameTarget.id, name)}
        />
      )}
      {skinMenu &&
        createPortal(
          <div
            className="skin-context-menu"
            role="menu"
            style={{ left: skinMenu.x, top: skinMenu.y }}
            onPointerDown={(event) => event.stopPropagation()}
            onContextMenu={(event) => event.preventDefault()}
          >
            {(state?.skins || []).find((item) => item.id === skinMenu.skinId)?.canEdit !==
              false && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSkinMenu(null)
                  setEditSkinId(skinMenu.skinId)
                }}
              >
                编辑
              </button>
            )}
            {(state?.skins || []).find((item) => item.id === skinMenu.skinId)?.canRename !==
              false && (
              <button
                type="button"
                role="menuitem"
                disabled={skinBusy}
                onClick={() => {
                  const id = skinMenu.skinId
                  const skin = (state?.skins || []).find((item) => item.id === id)
                  setSkinMenu(null)
                  setSkinRenameError('')
                  setSkinRenameTarget({ id, name: skin?.name || id })
                }}
              >
                重命名
              </button>
            )}
            {(state?.skins || []).find((item) => item.id === skinMenu.skinId)?.isBuiltin !==
              true && (
              <button
                type="button"
                role="menuitem"
                className="danger"
                disabled={
                  skinBusy ||
                  (state?.skins || []).find((item) => item.id === skinMenu.skinId)?.canDelete ===
                    false
                }
                title={
                  (state?.skins || []).find((item) => item.id === skinMenu.skinId)?.canDelete ===
                  false
                    ? '这是最后一个形象，不能删除'
                    : undefined
                }
                onClick={() => {
                  const id = skinMenu.skinId
                  const skin = (state?.skins || []).find((item) => item.id === id)
                  setSkinMenu(null)
                  setSkinDeleteTarget({ id, name: skin?.name || id })
                }}
              >
                删除
              </button>
            )}
          </div>,
          document.body
        )}

      <div className="panel">
        <h2>外观</h2>
        <label className="field">
          <span>大小</span>
          <b>{scale}%</b>
          <input
            type="range"
            min={30}
            max={120}
            value={scale}
            onChange={(e) => {
              const v = Number(e.target.value)
              setScale(v)
              api.setScale(v)
              notify('已更新大小')
            }}
          />
        </label>
      </div>

      <div className="panel">
        <h2>行为</h2>
        <div className="behavior-row">
          <label className="check" title="点击/拖拽时用模型回应；失败自动回退预设台词">
            <input
              type="checkbox"
              checked={interactionModel}
              onChange={(e) => {
                setInteractionModel(e.target.checked)
                api.setInteractionModel(e.target.checked)
                notify(e.target.checked ? '点击/拖拽将用模型回应' : '点击/拖拽使用预设台词')
              }}
            />
            <span>点击/拖拽用模型</span>
          </label>
          <label className="check" title="表情包先用模型挑选；失败或未开启时走关键词">
            <input
              type="checkbox"
              checked={stickerModel}
              onChange={(e) => {
                setStickerModel(e.target.checked)
                api.setStickerModel(e.target.checked)
                notify(e.target.checked ? '表情包将先用模型挑选' : '表情包使用关键词匹配')
              }}
            />
            <span>表情包用模型</span>
          </label>
        </div>
        <div className="field">
          <span>动作频率</span>
          <b>{actionFrequency}×</b>
          <ActionFrequencySlider
            value={actionFrequency}
            onChange={(frequency) => {
              setActionFrequency(frequency)
              api.setActionFrequency(frequency)
              notify('已更新动作频率')
            }}
          />
        </div>
        <p className="muted">默认 1×；档位越高，桌宠自己做动作越频繁。</p>
        <div className="monologue-toggle">
          <div className="monologue-head">
            <span>主动说话</span>
            <div className="monologue-controls">
            <select
              className="select"
              value={monologueMode}
              onChange={(e) => {
                const mode = e.target.value as 'off' | 'rules' | 'model'
                setMonologueMode(mode)
                api.setMonologue(mode)
                notify(
                  mode === 'off'
                    ? '已关闭主动说话'
                    : mode === 'rules'
                      ? '主动说话：规则台词'
                      : '主动说话：模型生成'
                )
              }}
            >
              <option value="off">Off · 关闭</option>
              <option value="rules">规则 · 按状态选台词</option>
              <option value="model">模型 · 按状态生成</option>
            </select>
            <button
              className="btn"
              type="button"
              disabled={monologueTesting || monologueMode === 'off'}
              onClick={testMonologue}
            >
              {monologueTesting ? '生成中…' : '现在说一句'}
            </button>
          </div>
          </div>
          <p className="muted monologue-note">
            只在清醒时主动说话；亲密度越高越频繁；连续 3 条没回应就停，等你回应后再继续。
          </p>
        </div>
      </div>

      <div className="panel">
        <h2>操作权限</h2>
        <div className="permission-row">
          <label className="check">
            <input
              type="checkbox"
              checked={permissionOn}
              onChange={(e) => {
                const on = e.target.checked
                setPermissionOn(on)
                if (!on) setAllowAllYellow(false)
                void savePermission({ masterEnabled: on })
              }}
            />
            <span>允许操作电脑</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={allowAllYellow}
              disabled={!permissionOn}
              onChange={(e) => {
                const on = e.target.checked
                setAllowAllYellow(on)
                void savePermission({ allowAllYellow: on })
              }}
            />
            <span>黄档全部放行</span>
          </label>
        </div>
        <p className="muted">
          红档和敏感操作仍逐次确认；普通电脑操作不再每次询问目标或范围。
        </p>
      </div>

      <div className="panel">
        <h2>录屏</h2>
        <div className="recording-row recording-toggles-row">
          <label className="check">
            <input
              type="checkbox"
              checked={recording.enabled}
              onChange={(e) => void saveRecording({ enabled: e.target.checked })}
            />
            <span>自动录屏</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={recording.systemAudio}
              disabled={!recording.enabled}
              onChange={(e) => void saveRecording({ systemAudio: e.target.checked })}
            />
            <span>录制系统声音</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={recording.microphone}
              disabled={!recording.enabled}
              onChange={(e) => void saveRecording({ microphone: e.target.checked })}
            />
            <span>录制麦克风</span>
          </label>
        </div>
        {recording.enabled && (
          <p className="muted rec-warning">
            录屏会包含桌面上的其他可见内容和系统声音。
          </p>
        )}
        {state?.recording?.active && (
          <p className="recording-live">
            ● 正在录屏：{state.recording.active.sourceTitle || state.recording.active.taskId || '当前任务'}
          </p>
        )}
        <div className="recording-row">
          <span className="recording-label">画面</span>
          <label className="check">
            <input
              type="radio"
              name="recording-mode"
              checked={recording.mode === 'screen'}
              disabled={!recording.enabled}
              onChange={() => void saveRecording({ mode: 'screen' })}
            />
            <span>全屏</span>
          </label>
          <label className="check">
            <input
              type="radio"
              name="recording-mode"
              checked={recording.mode === 'target'}
              disabled={!recording.enabled}
              onChange={() => void saveRecording({ mode: 'target' })}
            />
            <span>目标窗口</span>
          </label>
        </div>
        <p className="muted">
          默认录全屏和系统声音，不录麦克风；目标窗口模式只录任务窗口，找不到时本次不录。录屏只保存在本机。
        </p>
      </div>

      <div className="panel">
        <h2>作息</h2>
        <div className="schedule-row">
          <div className="monologue-hours">
            <label className="schedule-toggle" title={napEnabled ? '关闭午睡' : '开启午睡'}>
              <input
                type="checkbox"
                checked={napEnabled}
                onChange={(e) => {
                  const on = e.target.checked
                  setNapEnabled(on)
                  void saveSchedule({ napEnabled: on })
                }}
              />
              <span>午睡</span>
            </label>
            <input
              type="time"
              value={napStart}
              disabled={!napEnabled}
              onChange={(e) => {
                const v = e.target.value
                setNapStart(v)
                void saveSchedule({ napStart: v })
              }}
            />
            <span>至</span>
            <input
              type="time"
              value={napEnd}
              disabled={!napEnabled}
              onChange={(e) => {
                const v = e.target.value
                setNapEnd(v)
                void saveSchedule({ napEnd: v })
              }}
            />
          </div>
          <div className="monologue-hours">
            <label className="schedule-toggle" title={nightEnabled ? '关闭夜眠' : '开启夜眠'}>
              <input
                type="checkbox"
                checked={nightEnabled}
                onChange={(e) => {
                  const on = e.target.checked
                  setNightEnabled(on)
                  void saveSchedule({ nightSleepEnabled: on })
                }}
              />
              <span>夜眠</span>
            </label>
            <input
              type="time"
              value={nightStart}
              disabled={!nightEnabled}
              onChange={(e) => {
                const v = e.target.value
                setNightStart(v)
                void saveSchedule({ nightSleepStart: v })
              }}
            />
            <span>至</span>
            <input
              type="time"
              value={nightEnd}
              disabled={!nightEnabled}
              onChange={(e) => {
                const v = e.target.value
                setNightEnd(v)
                void saveSchedule({ nightSleepEnd: v })
              }}
            />
          </div>
        </div>
        <p className="muted monologue-note">
          午睡和夜眠可分别开关；到点自动睡、到点醒，任务运行中会等当前步骤结束。
        </p>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h2>气泡</h2>
          <button
            className="btn danger"
            title="恢复透明度、气泡大小和位置偏移的默认值"
            onClick={() => {
              api.resetBubble()
              setOpacity(30)
              setOffX(0)
              setOffY(0)
              setBubbleSizeMode('follow')
              setBubbleSize(100)
              notify('已恢复气泡默认值')
            }}
          >
            恢复默认
          </button>
        </div>
        <label className="check" style={{ marginBottom: 14 }}>
          <input
            type="checkbox"
            checked={bubbleSizeMode === 'follow'}
            onChange={(e) => {
              const mode = e.target.checked ? 'follow' : 'manual'
              setBubbleSizeMode(mode)
              api.setBubbleSizeMode(mode)
              notify(mode === 'follow' ? '气泡大小改为跟随外观' : '气泡大小改为手动调节')
            }}
          />
          <span>气泡跟随外观大小</span>
        </label>
        <label
          className={`field${bubbleSizeMode === 'follow' ? ' field-disabled' : ''}`}
          title={
            bubbleSizeMode === 'follow'
              ? '跟随外观大小时，字号过小会自动保底，手动大小不可调节'
              : '手动调节气泡大小'
          }
        >
          <span>气泡大小</span>
          <b>{bubbleSizeMode === 'follow' ? '跟随外观' : `${bubbleSize}%`}</b>
          <input
            type="range"
            min={60}
            max={150}
            value={bubbleSize}
            disabled={bubbleSizeMode === 'follow'}
            onChange={(e) => {
              const v = Number(e.target.value)
              setBubbleSize(v)
              api.setBubbleSize(v)
              notify('已调整气泡大小')
            }}
          />
        </label>
        <label className="field">
          <span>透明度</span>
          <b>{opacity}%</b>
          <input
            type="range"
            min={15}
            max={95}
            value={opacity}
            onChange={(e) => {
              const v = Number(e.target.value)
              setOpacity(v)
              api.setBubbleOpacity(v / 100)
              notify('已调整气泡透明度')
            }}
          />
        </label>
        <label className="field">
          <span>水平偏移</span>
          <b>{offX} px</b>
          <input
            type="range"
            min={-300}
            max={300}
            value={offX}
            onChange={(e) => pushOffset(Number(e.target.value), offY)}
          />
        </label>
        <label className="field">
          <span>垂直偏移</span>
          <b>{offY} px</b>
          <input
            type="range"
            min={-300}
            max={300}
            value={offY}
            onChange={(e) => pushOffset(offX, Number(e.target.value))}
          />
        </label>
      </div>

      <div className="panel">
        <h2>语音（本地 Huayan / 在线）</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={ttsOn}
            onChange={(e) => {
              setTtsOn(e.target.checked)
              api.setTts({ enabled: e.target.checked })
              notify(e.target.checked ? '自动朗读已开启' : '自动朗读已关闭')
            }}
          />
            <span>自动朗读气泡</span>
        </label>

        <label className="field">
          <span>语速</span>
          <b>{ttsRate.toFixed(1)}×</b>
          <input
            type="range"
            min={0.5}
            max={2}
            step={0.1}
            value={ttsRate}
            onChange={(e) => {
              const v = Number(e.target.value)
              setTtsRate(v)
              api.setTts({ rate: v })
              notify('已调整语速')
            }}
          />
        </label>

        <label className="field">
          <span>音量</span>
          <b>{ttsVolume}%</b>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={ttsVolume}
            onChange={(e) => {
              const v = Number(e.target.value)
              setTtsVolume(v)
              api.setTts({ volume: v })
              notify('已调整音量')
            }}
          />
        </label>

        <label className="check mute-row">
          <input
            type="checkbox"
            checked={ttsMuted}
            onChange={(e) => {
              setTtsMuted(e.target.checked)
              api.setTts({ muted: e.target.checked })
              notify(e.target.checked ? '已静音' : '已取消静音')
            }}
          />
          <span>静音（不朗读，保留音量设置）</span>
        </label>

        <label className="field">
          <span>音色</span>
          <b title={selectedVoice}>{shortVoice(selectedVoice)}</b>
          <select
            className="select"
            value={selectedVoice}
            onChange={(e) => {
              setTtsVoice(e.target.value)
              api.setTts({ voice: e.target.value })
              notify('已切换音色')
            }}
          >
            <optgroup label="本地离线">
              {LOCAL_VOICES.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="在线 edge-tts（需要联网）">
              {EDGE_VOICES.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.label}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <p className="hint">在线默认晓晓（需要联网）；断网时手动切「Huayan · 本地离线」。</p>

        <div className="speak-row">
          <input className="text" value={sayText} onChange={(e) => setSayText(e.target.value)} />
          <button className="btn" onClick={() => { api.speak(sayText); notify('试听已发送') }}>
            试听
          </button>
          <button className="btn danger" onClick={() => { api.stopSpeak(); notify('已停止朗读') }}>
            停止
          </button>
        </div>
      </div>
      <DataTransferPanel notify={notify} />
      {toast && <div className="toast">{toast}</div>}
    </section>
  )
}
