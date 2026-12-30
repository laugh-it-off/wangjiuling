import { createPortal } from 'react-dom'
import type { SkinActionEntry } from '../api'
import { useEscapeKey } from '../hooks/useEscapeKey'
import DragTimelineEditor from './DragTimelineEditor'

interface Props {
  entry: SkinActionEntry
  busy: boolean
  onClose: () => void
  onSave: (patch: { holdStart: number; holdEnd: number; fallStart: number | null }) => void
}

export default function SkinTimelineModal({ entry, busy, onClose, onSave }: Props) {
  useEscapeKey(!busy, onClose)

  return createPortal(
    <div
      className="modal-mask"
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <div
        className="modal skin-timeline-modal"
        role="dialog"
        aria-modal="true"
        aria-label="拖拽时间线"
        onClick={(event) => event.stopPropagation()}
      >
        <DragTimelineEditor entry={entry} busy={busy} onClose={onClose} onSave={onSave} />
      </div>
    </div>,
    document.body
  )
}
