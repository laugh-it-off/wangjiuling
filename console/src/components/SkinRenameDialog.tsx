import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useEscapeKey } from '../hooks/useEscapeKey'

interface Props {
  initialName: string
  busy?: boolean
  error?: string
  onCancel: () => void
  onSubmit: (name: string) => void
}

export default function SkinRenameDialog({
  initialName,
  busy = false,
  error = '',
  onCancel,
  onSubmit
}: Props) {
  const [name, setName] = useState(initialName)
  const [validationError, setValidationError] = useState('')

  useEscapeKey(!busy, onCancel)

  function submit() {
    const value = name.trim()
    if (!value) {
      setValidationError('请填写形象名称')
      return
    }
    setValidationError('')
    onSubmit(value)
  }

  return createPortal(
    <div
      className="modal-mask"
      onClick={() => {
        if (!busy) onCancel()
      }}
    >
      <div
        className="modal skin-rename-modal"
        role="dialog"
        aria-modal="true"
        aria-label="重命名形象"
        onClick={(event) => event.stopPropagation()}
      >
        <h2>重命名形象</h2>
        <label className="field-block">
          <span>形象名称</span>
          <input
            className="text"
            type="text"
            value={name}
            maxLength={40}
            autoFocus
            disabled={busy}
            onChange={(event) => {
              setValidationError('')
              setName(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                submit()
              }
            }}
          />
        </label>
        {(validationError || error) && (
          <div className="error">{validationError || error}</div>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button type="button" className="btn kb-primary" disabled={busy} onClick={submit}>
            {busy ? '正在保存…' : '保存'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
