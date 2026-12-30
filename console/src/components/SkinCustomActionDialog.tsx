import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { SkinCustomAction, SkinTrigger } from '../api'
import { useEscapeKey } from '../hooks/useEscapeKey'

interface Props {
  mode: 'add' | 'edit'
  action?: SkinCustomAction
  scope: 'daily' | 'festival'
  defaultName?: string
  fileName?: string
  festivals: Array<{ id: string; name: string }>
  busy: boolean
  error?: string
  onClose: () => void
  onSubmit: (payload: {
    name: string
    triggers: SkinTrigger[]
    enabled: boolean
  }) => void
}

export default function SkinCustomActionDialog({
  mode,
  action,
  scope,
  defaultName,
  fileName,
  festivals,
  busy,
  error: serverError,
  onClose,
  onSubmit
}: Props) {
  const initialTriggers = action?.triggers || []
  const initialAuto = initialTriggers.find((trigger) => trigger.type === 'auto')
  const initialHolidays = initialTriggers
    .filter((trigger) => trigger.type === 'festival')
    .map((trigger) => (trigger.type === 'festival' ? trigger.holiday : ''))
    .filter(Boolean)
  const [name, setName] = useState(action?.name || defaultName || '')
  const [enabled] = useState(action?.enabled !== false)
  const [weight, setWeight] = useState(initialAuto && initialAuto.type === 'auto' ? initialAuto.weight : 1)
  const [minEnergy, setMinEnergy] = useState(
    initialAuto && initialAuto.type === 'auto' ? initialAuto.minEnergy : 20
  )
  const [moodBias, setMoodBias] = useState(
    initialAuto && initialAuto.type === 'auto' ? initialAuto.moodBias : 0
  )
  const [social] = useState(
    initialAuto && initialAuto.type === 'auto' ? initialAuto.social : false
  )
  const [holidays, setHolidays] = useState<string[]>(initialHolidays)
  const [error, setError] = useState('')
  const dailyScope = scope === 'daily'
  const festivalScope = scope === 'festival'

  useEscapeKey(true, () => {
    if (!busy) onClose()
  })

  function toggleHoliday(id: string) {
    setHolidays((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    )
  }

  function submit() {
    const trimmed = name.trim()
    if (!trimmed) {
      setError('请填写动作名称')
      return
    }
    if (festivalScope && !holidays.length) {
      setError('请至少选择一个节日')
      return
    }
    const triggers: SkinTrigger[] = []
    const autoTrigger: SkinTrigger = {
      type: 'auto',
      weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
      minEnergy: Number.isFinite(minEnergy) ? Math.max(0, Math.min(100, minEnergy)) : 20,
      moodBias: Number.isFinite(moodBias) ? Math.max(-1, Math.min(1, moodBias)) : 0,
      social
    }
    if (dailyScope) {
      triggers.push(autoTrigger)
      for (const trigger of initialTriggers) {
        if (trigger.type === 'festival') triggers.push(trigger)
      }
    } else if (festivalScope) {
      for (const trigger of initialTriggers) {
        if (trigger.type === 'auto') triggers.push(trigger)
      }
    }
    if (!dailyScope) {
      for (const holiday of holidays) {
        triggers.push({ type: 'festival', holiday, oncePerOccurrence: true })
      }
    }
    setError('')
    onSubmit({ name: trimmed, triggers, enabled })
  }

  return createPortal(
    <div className="modal-mask" role="dialog" aria-modal="true">
      <div className="modal skin-action-modal">
        <h2>
          {mode === 'add'
            ? festivalScope
              ? '新增节日动作'
              : '新增日常动作'
            : dailyScope
              ? '编辑日常动作'
              : '编辑节日动作'}
        </h2>
        {fileName && <p className="muted">文件：{fileName}</p>}
        <div className="skin-modal-form">
          <label className="field-block">
            <span>动作名称</span>
            <input
              className="text"
              type="text"
              value={name}
              maxLength={40}
              placeholder="例如：挥手"
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {dailyScope && (
            <div className="skin-trigger-grid">
              <label className="field-block">
                <span>权重</span>
                <input
                  type="number"
                  min={0.1}
                  max={20}
                  step={0.1}
                  value={weight}
                  disabled={busy}
                  onChange={(event) => setWeight(Number(event.target.value))}
                />
              </label>
              <label className="field-block">
                <span>最低精力</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={minEnergy}
                  disabled={busy}
                  onChange={(event) => setMinEnergy(Number(event.target.value))}
                />
              </label>
              <label className="field-block">
                <span>心情偏置</span>
                <input
                  type="number"
                  min={-1}
                  max={1}
                  step={0.1}
                  value={moodBias}
                  disabled={busy}
                  onChange={(event) => setMoodBias(Number(event.target.value))}
                />
              </label>
            </div>
          )}
          {dailyScope && (
            <p className="hint">
              权重越大越容易被随机触发；精力低于最低精力时不会触发；心情偏置为正时心情越好越容易出现，为负时相反。
            </p>
          )}
          {!dailyScope && (
            <div className="skin-trigger-block">
              <span>节日限定（对应节日触发一次）</span>
              <div className="skin-festival-list">
                {festivals.map((festival) => (
                  <label className="check" key={festival.id}>
                    <input
                      type="checkbox"
                      checked={holidays.includes(festival.id)}
                      disabled={busy}
                      onChange={() => toggleHoliday(festival.id)}
                    />
                    <span>{festival.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          {!dailyScope && (
            <p className="hint">
              节日动作只会在勾选的节日当天触发一次。
            </p>
          )}
        </div>
        {(error || serverError) && <div className="error">{error || serverError}</div>}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn kb-primary" disabled={busy} onClick={submit}>
            {mode === 'add' ? '添加动作' : '保存'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
