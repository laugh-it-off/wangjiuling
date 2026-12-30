import { createPortal } from 'react-dom'
import { useEscapeKey } from '../hooks/useEscapeKey'

interface Props {
  title: string
  message: string
  confirmText?: string
  cancelText?: string
  busy?: boolean
  onCancel: () => void
  onConfirm: () => void
}

export default function ConfirmDialog({
  title,
  message,
  confirmText = '删除',
  cancelText = '取消',
  busy = false,
  onCancel,
  onConfirm
}: Props) {
  useEscapeKey(!busy, onCancel)

  return createPortal(
    <div
      className="modal-mask"
      onClick={() => {
        if (!busy) onCancel()
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <h2>{title}</h2>
        <p className="muted">{message}</p>
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            {cancelText}
          </button>
          <button type="button" className="btn danger" disabled={busy} onClick={onConfirm}>
            {busy ? '正在处理…' : confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
