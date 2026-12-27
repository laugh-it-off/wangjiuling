import { useEffect, useRef, useState } from 'react'

export default function ImageZoom({ url, onClose }: { url: string; onClose: () => void }) {
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  const moved = useRef(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      setZoom((z) => Math.max(0.2, Math.min(8, z * (e.deltaY < 0 ? 1.15 : 0.87))))
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('wheel', onWheel)
    }
  }, [onClose])

  return (
    <>
      <div
        className="image-zoom-mask"
        onClick={() => {
          if (moved.current) {
            moved.current = false
            return
          }
          onClose()
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          dragRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y }
          moved.current = false
          try {
            e.currentTarget.setPointerCapture(e.pointerId)
          } catch {}
        }}
        onPointerMove={(e) => {
          const d = dragRef.current
          if (!d) return
          const dx = e.clientX - d.x
          const dy = e.clientY - d.y
          if (Math.abs(dx) + Math.abs(dy) > 3) moved.current = true
          setPan({ x: d.px + dx, y: d.py + dy })
        }}
        onPointerUp={() => {
          dragRef.current = null
        }}
      >
        <img
          src={url}
          alt="截图"
          draggable={false}
          onClick={(e) => e.stopPropagation()}
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)` }}
        />
        <div className="image-zoom-hint">滚轮缩放 · 拖动平移 · 点空白处或按 Esc 关闭</div>
      </div>
      <div className="image-zoom-controls">
        <button type="button" title="放大" onClick={() => setZoom((z) => Math.min(8, z * 1.25))}>
          ＋
        </button>
        <button type="button" title="缩小" onClick={() => setZoom((z) => Math.max(0.2, z / 1.25))}>
          －
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button type="button" title="向左旋转 90°" onClick={() => setRotation((r) => (r - 90 + 360) % 360)}>
          ↺
        </button>
        <button type="button" title="向右旋转 90°" onClick={() => setRotation((r) => (r + 90) % 360)}>
          ↻
        </button>
        <button
          type="button"
          title="重置"
          onClick={() => {
            setZoom(1)
            setRotation(0)
            setPan({ x: 0, y: 0 })
          }}
        >
          ⤾
        </button>
        <button type="button" title="关闭" onClick={onClose}>
          ✕
        </button>
      </div>
    </>
  )
}
