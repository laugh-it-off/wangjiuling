import { createPortal } from 'react-dom'
import { useEscapeKey } from '../hooks/useEscapeKey'

interface Props {
  label: string
  src: string
  onClose: () => void
}

export default function SkinPreviewModal({ label, src, onClose }: Props) {
  useEscapeKey(true, onClose)

  return createPortal(
    <div className="modal-mask" onClick={onClose}>
      <div
        className="modal skin-preview-modal"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="skin-preview-head">
          <h2>{label}</h2>
          <button type="button" className="btn skin-mini-btn" onClick={onClose}>
            关闭
          </button>
        </div>
        <video
          className="skin-preview-video"
          src={src}
          controls
          muted
          playsInline
          preload="metadata"
        />
      </div>
    </div>,
    document.body
  )
}
