import { useEffect, useRef, useState } from 'react'
import { api, type PetState, type RecordingState, type Schedule } from '../api'
import ActionFrequencySlider from '../components/ActionFrequencySlider'
import DataTransferPanel from '../components/DataTransferPanel'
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
    if (!state) return
    setScale(state.scale)
    setOpacity(Math.round(state.bubbleOpacity * 100))
    setOffX(state.bubbleOffset.x)
    setOffY(state.bubbleOffset.y)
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
        <div>
          <h1>设置</h1>
          <p>即时生效；和桌宠设置窗共用同一份 config.json</p>
        </div>
        <button className="btn" onClick={onRefresh}>
          刷新
        </button>
      </header>

      <div className="panel">
        <h2>形象</h2>
        <div className="skins">
          {(state?.skins || []).map((s) => (
            <button
              key={s.id}
              className={state?.skin === s.id ? 'skin on' : 'skin'}
              onClick={() => {
                api.setSkin(s.id)
                notify('正在切换形象…')
                window.setTimeout(onRefresh, 900)
              }}
            >
              {s.name || s.id}
            </button>
          ))}
          {!state?.skins.length && <span className="muted">没有形象包</span>}
        </div>
      </div>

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
          红档和敏感动作仍逐次确认，敏感应用需任务级授权；普通 Computer Use 任务不再每次询问目标/范围；直接工具黄档连续成功 5 次自动放行，失败清零。
        </p>
      </div>

      <div className="panel">
        <h2>自动录屏</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={recording.enabled}
            onChange={(e) => void saveRecording({ enabled: e.target.checked })}
          />
          <span>自动录屏（默认关闭；开启后从任务执行时录到结束、失败、超时或停止）</span>
        </label>
        {recording.enabled && (
          <p className="muted rec-warning">
            全屏会录到桌面上的其他可见内容，系统声音也会录到通知、会议等声音；敏感软件画面也会被录到。录屏只保存在本地运行记录，请按需开启。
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
            <span>主屏全屏（含鼠标指针）</span>
          </label>
          <label className="check">
            <input
              type="radio"
              name="recording-mode"
              checked={recording.mode === 'target'}
              disabled={!recording.enabled}
              onChange={() => void saveRecording({ mode: 'target' })}
            />
            <span>仅目标 GUI</span>
          </label>
        </div>
        <div className="recording-row">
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
            <span>录制麦克风（默认不录）</span>
          </label>
        </div>
        <p className="muted">
          默认主屏全屏 + 系统声音，麦克风不录。仅目标 GUI 只录任务目标窗口，系统级独立弹窗可能录不到；目标窗口暂时找不到时不会退回全屏，只记日志、不录。执行中关闭总开关只影响下一次任务。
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
          午睡和夜眠可分别开关，默认开启；关闭后不再按该时段自动睡，手动睡仍可用。到点自动睡、到点醒；正在跑任务时等当前步骤结束。
        </p>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h2>气泡</h2>
          <button
            className="btn danger"
            onClick={() => {
              api.resetBubble()
              setOpacity(30)
              setOffX(0)
              setOffY(0)
              notify('已恢复气泡默认值')
            }}
          >
            恢复默认（30% / 0 / 0）
          </button>
        </div>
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
            只在清醒时主动说话，午睡/夜眠自动静音；不设次数，只按频率：亲密度高 4–12 分钟一次；不会因打字/工作自动静音。
          </p>
          <label className="check" style={{ marginTop: 10 }}>
            <input
              type="checkbox"
              checked={interactionModel}
              onChange={(e) => {
                setInteractionModel(e.target.checked)
                api.setInteractionModel(e.target.checked)
                notify(e.target.checked ? '点击/拖拽将用模型回应' : '点击/拖拽使用预设台词')
              }}
            />
            <span>点击 / 拖拽时用模型回应（失败自动回退预设台词）</span>
          </label>
          <label className="check" style={{ marginTop: 8 }}>
            <input
              type="checkbox"
              checked={stickerModel}
              onChange={(e) => {
                setStickerModel(e.target.checked)
                api.setStickerModel(e.target.checked)
                notify(e.target.checked ? '表情包将先用模型挑选' : '表情包使用关键词匹配')
              }}
            />
            <span>表情包先用模型挑选（失败/未开启时走关键词）</span>
          </label>
        </div>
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
          <span>自动朗读气泡（本地 Huayan 离线；在线音色需联网）</span>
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
