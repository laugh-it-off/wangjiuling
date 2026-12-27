import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import {
  ACTION_FREQUENCIES,
  ACTION_FREQUENCY_MAX,
  ACTION_FREQUENCY_MIN,
  actionFrequencyPercent,
  snapActionFrequency
} from '../lib/action-frequency'

interface Props {
  value: number
  onChange: (frequency: number) => void
}

export default function ActionFrequencySlider({ value, onChange }: Props) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef(false)
  const current = snapActionFrequency(value)
  const percent = actionFrequencyPercent(current)

  function commit(next: number) {
    const snapped = snapActionFrequency(next)
    if (snapped !== current) onChange(snapped)
  }

  function frequencyFromClientX(clientX: number): number {
    const el = trackRef.current
    const rect = el?.getBoundingClientRect()
    if (!el || !rect || !rect.width) return current
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    return ACTION_FREQUENCY_MIN + ratio * (ACTION_FREQUENCY_MAX - ACTION_FREQUENCY_MIN)
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    draggingRef.current = true
    e.currentTarget.setPointerCapture?.(e.pointerId)
    commit(frequencyFromClientX(e.clientX))
    e.preventDefault()
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return
    commit(frequencyFromClientX(e.clientX))
  }

  function handlePointerEnd(e: PointerEvent<HTMLDivElement>) {
    draggingRef.current = false
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {}
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const index = Math.max(
      0,
      ACTION_FREQUENCIES.findIndex((frequency) => frequency === current)
    )
    let nextIndex = index
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      nextIndex = Math.min(ACTION_FREQUENCIES.length - 1, index + 1)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      nextIndex = Math.max(0, index - 1)
    } else if (e.key === 'Home') {
      nextIndex = 0
    } else if (e.key === 'End') {
      nextIndex = ACTION_FREQUENCIES.length - 1
    } else {
      return
    }
    e.preventDefault()
    if (nextIndex !== index) onChange(ACTION_FREQUENCIES[nextIndex])
  }

  return (
    <div
      className="freq-slider"
      role="slider"
      tabIndex={0}
      aria-label="动作频率"
      aria-valuemin={ACTION_FREQUENCY_MIN}
      aria-valuemax={ACTION_FREQUENCY_MAX}
      aria-valuenow={current}
      aria-valuetext={`${current}×`}
      title="档位越高，动作越频繁"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={handlePointerEnd}
      onKeyDown={handleKeyDown}
    >
      <div className="freq-track" ref={trackRef}>
        <div className="freq-fill" style={{ width: `${percent}%` }} />
        {ACTION_FREQUENCIES.map((frequency) => (
          <span
            key={frequency}
            className={`freq-tick${frequency <= current ? ' on' : ''}`}
            style={{ left: `${actionFrequencyPercent(frequency)}%` }}
            data-frequency={frequency}
          />
        ))}
        <div className="freq-knob" style={{ left: `${percent}%` }} />
      </div>
    </div>
  )
}
