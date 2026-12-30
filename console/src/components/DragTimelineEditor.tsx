import { useEffect, useRef, useState } from 'react'
import type { SkinActionEntry } from '../api'

interface Props {
  entry: SkinActionEntry
  busy: boolean
  onClose: () => void
  onSave: (patch: { holdStart: number; holdEnd: number; fallStart: number | null }) => void
}

type MarkerKey = 'holdStart' | 'holdEnd' | 'fallStart'

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function roundTime(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 100) / 100
}

function fmt(value: number): string {
  if (!Number.isFinite(value)) return '0.00'
  return value.toFixed(2)
}

export default function DragTimelineEditor({ entry, busy, onClose, onSave }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)
  const hasSavedTimes = entry.holdStart !== undefined && entry.holdEnd !== undefined
  const [duration, setDuration] = useState(0)
  const [holdStart, setHoldStart] = useState(hasSavedTimes ? Number(entry.holdStart) : 0)
  const [holdEnd, setHoldEnd] = useState(hasSavedTimes ? Number(entry.holdEnd) : 0)
  const [fallStart, setFallStart] = useState(entry.fallStart !== undefined ? Number(entry.fallStart) : 0)
  const [hasFall, setHasFall] = useState(entry.fallStart !== undefined)
  const [dragKey, setDragKey] = useState<MarkerKey | null>(null)
  const [mode, setMode] = useState<'hold' | 'fall' | null>(null)
  const [error, setError] = useState('')

  function markerPercent(value: number): number {
    if (!duration || !Number.isFinite(value)) return 0
    return clamp((value / duration) * 100, 0, 100)
  }

  function handleLoadedMetadata() {
    const video = videoRef.current
    const dur = video && Number.isFinite(video.duration) ? video.duration : 0
    if (!dur) return
    setDuration(dur)
    if (hasSavedTimes) {
      setHoldStart(roundTime(clamp(Number(entry.holdStart), 0, dur)))
      setHoldEnd(roundTime(clamp(Number(entry.holdEnd), 0, dur)))
      if (entry.fallStart !== undefined) {
        setHasFall(true)
        setFallStart(roundTime(clamp(Number(entry.fallStart), 0, dur)))
      } else {
        setHasFall(false)
        setFallStart(roundTime(dur))
      }
    } else {
      setHoldStart(0)
      setHoldEnd(roundTime(dur))
      setFallStart(roundTime(dur))
      setHasFall(false)
    }
  }

  function updateMarker(key: MarkerKey, value: number) {
    if (!duration) return
    const next = roundTime(clamp(value, 0, duration))
    if (key === 'holdStart') setHoldStart(next)
    else if (key === 'holdEnd') setHoldEnd(next)
    else setFallStart(next)
  }

  useEffect(() => {
    if (!dragKey) return
    const move = (event: PointerEvent) => {
      const bar = barRef.current
      if (!bar || !duration) return
      const rect = bar.getBoundingClientRect()
      if (!rect.width) return
      const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1)
      updateMarker(dragKey, ratio * duration)
    }
    const up = () => setDragKey(null)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [dragKey, duration])

  function validationError(): string {
    if (!duration) return '还没有读到视频时长'
    if (!Number.isFinite(holdStart) || !Number.isFinite(holdEnd)) return '时间点必须是数字'
    if (holdStart < 0 || holdEnd < 0) return '时间点不能为负数'
    if (holdEnd <= holdStart) return '悬空结束点必须大于开始点'
    if (holdEnd > duration + 0.05) return '悬空结束点不能超过视频时长'
    if (hasFall) {
      if (!Number.isFinite(fallStart) || fallStart < 0) return '落下开始点必须是数字'
      if (fallStart < holdEnd) return '落下开始点不能早于悬空结束点'
      if (fallStart > duration + 0.05) return '落下开始点不能超过视频时长'
    }
    return ''
  }

  function playHold() {
    const video = videoRef.current
    if (!video || !duration || holdEnd <= holdStart) return
    setError('')
    setMode('hold')
    try {
      video.currentTime = clamp(holdStart, 0, Math.max(0, duration - 0.05))
      video.play().catch(() => setMode(null))
    } catch {}
  }

  function playFall() {
    const video = videoRef.current
    if (!video || !hasFall || fallStart < 0) return
    setError('')
    setMode('fall')
    try {
      video.currentTime = clamp(fallStart, 0, Math.max(0, duration - 0.05))
      video.play().catch(() => setMode(null))
    } catch {}
  }

  function stopPreview() {
    const video = videoRef.current
    if (video) {
      try {
        video.pause()
      } catch {}
    }
    setMode(null)
  }

  function onTimeUpdate() {
    const video = videoRef.current
    if (!video || !mode) return
    if (mode === 'hold') {
      if (video.currentTime >= holdEnd - 0.02) {
        try {
          video.currentTime = holdStart
          video.play().catch(() => setMode(null))
        } catch {
          setMode(null)
        }
      }
    } else if (mode === 'fall') {
      if (video.currentTime >= duration - 0.03 || video.ended) {
        try {
          video.pause()
        } catch {}
        setMode(null)
      }
    }
  }

  function save() {
    const problem = validationError()
    if (problem) {
      setError(problem)
      return
    }
    setError('')
    onSave({
      holdStart: roundTime(holdStart),
      holdEnd: roundTime(holdEnd),
      fallStart: hasFall ? roundTime(fallStart) : null
    })
  }

  return (
    <div className="timeline-editor">
      <div className="timeline-head">
        <strong>拖拽时间线</strong>
        <span className="muted">视频时长 {fmt(duration)}s</span>
      </div>
      <video
        ref={videoRef}
        className="timeline-video"
        src={entry.src || entry.previewSrc || ''}
        controls
        muted
        preload="metadata"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={onTimeUpdate}
        onEnded={() => setMode(null)}
        onError={() => setError('视频加载失败')}
      />
      <div className="timeline-wrap">
        <div className="timeline-track" ref={barRef}>
          <div
            className="timeline-range hold"
            style={{
              left: `${markerPercent(holdStart)}%`,
              width: `${Math.max(0, markerPercent(holdEnd) - markerPercent(holdStart))}%`
            }}
          />
          {hasFall && (
            <div
              className="timeline-range fall"
              style={{ left: `${markerPercent(fallStart)}%`, right: 0 }}
            />
          )}
          <button
            type="button"
            className="timeline-marker"
            style={{ left: `${markerPercent(holdStart)}%` }}
            onPointerDown={(event) => {
              event.preventDefault()
              setDragKey('holdStart')
            }}
            aria-label="悬空开始"
            title="悬空开始"
          >
            <span>起</span>
          </button>
          <button
            type="button"
            className="timeline-marker"
            style={{ left: `${markerPercent(holdEnd)}%` }}
            onPointerDown={(event) => {
              event.preventDefault()
              setDragKey('holdEnd')
            }}
            aria-label="悬空结束"
            title="悬空结束"
          >
            <span>止</span>
          </button>
          {hasFall && (
            <button
              type="button"
              className="timeline-marker fall"
              style={{ left: `${markerPercent(fallStart)}%` }}
              onPointerDown={(event) => {
                event.preventDefault()
                setDragKey('fallStart')
              }}
              aria-label="落下开始"
              title="落下开始"
            >
              <span>落</span>
            </button>
          )}
        </div>
      </div>
      <div className="timeline-fields">
        <label className="field-block">
          <span>悬空开始（秒）</span>
          <input
            type="number"
            min={0}
            max={duration || undefined}
            step={0.01}
            value={holdStart}
            disabled={busy}
            onChange={(event) => setHoldStart(Number(event.target.value) || 0)}
            onBlur={() => setHoldStart(roundTime(holdStart))}
          />
        </label>
        <label className="field-block">
          <span>悬空结束（秒）</span>
          <input
            type="number"
            min={0}
            max={duration || undefined}
            step={0.01}
            value={holdEnd}
            disabled={busy}
            onChange={(event) => setHoldEnd(Number(event.target.value) || 0)}
            onBlur={() => setHoldEnd(roundTime(holdEnd))}
          />
        </label>
        <label className="field-block">
          <span>松手后</span>
          <select
            className="select"
            value={hasFall ? 'fall' : 'stop'}
            disabled={busy}
            onChange={(event) => {
              const next = event.target.value === 'fall'
              setHasFall(next)
              if (next && fallStart < holdEnd) setFallStart(roundTime(holdEnd))
            }}
          >
            <option value="stop">直接回待机</option>
            <option value="fall">播放落下段</option>
          </select>
        </label>
        {hasFall && (
          <label className="field-block">
            <span>落下开始（秒）</span>
            <input
              type="number"
              min={0}
              max={duration || undefined}
            step={0.01}
              value={fallStart}
              disabled={busy}
              onChange={(event) => setFallStart(Number(event.target.value) || 0)}
              onBlur={() => setFallStart(roundTime(fallStart))}
            />
          </label>
        )}
      </div>
      <p className="hint">
        拖动时间线上的三个标记，或直接输入秒数。松手后从落下开始点播放到视频结束。
      </p>
      {error && <div className="error">{error}</div>}
      <div className="timeline-actions">
        <button type="button" className="btn" disabled={busy || !duration} onClick={playHold}>
          试播悬空
        </button>
        <button type="button" className="btn" disabled={busy || !duration || !hasFall} onClick={playFall}>
          试播落下
        </button>
        <button type="button" className="btn" disabled={!mode} onClick={stopPreview}>
          停止
        </button>
        <span className="timeline-spacer" />
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          关闭
        </button>
        <button type="button" className="btn kb-primary" disabled={busy || !duration} onClick={save}>
          保存时间线
        </button>
      </div>
    </div>
  )
}
