import { useEffect, useRef, useState } from 'react'
import { WEEKDAYS, buildMonthCells, normalizeInput, parseDate, toDateStr } from '../lib/date'

export default function DatePicker({
  value,
  onChange,
  placeholder = '请选择日期',
  className = '',
  ariaLabel,
  title,
  required = false
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  className?: string
  ariaLabel?: string
  title?: string
  required?: boolean
}) {
  const [draft, setDraft] = useState(value)
  const [open, setOpen] = useState(false)
  const initial = parseDate(value) || new Date()
  const [viewYear, setViewYear] = useState(initial.getFullYear())
  const [viewMonth, setViewMonth] = useState(initial.getMonth())
  const rootRef = useRef<HTMLDivElement>(null)
  const hasValue = Boolean(value)

  useEffect(() => {
    setDraft(value)
  }, [value])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  function openPopup() {
    const base = parseDate(value) || new Date()
    setViewYear(base.getFullYear())
    setViewMonth(base.getMonth())
    setOpen(true)
  }

  function togglePopup() {
    if (open) setOpen(false)
    else openPopup()
  }

  function shiftMonth(delta: number) {
    const d = new Date(viewYear, viewMonth + delta, 1)
    setViewYear(d.getFullYear())
    setViewMonth(d.getMonth())
  }

  function commitDate(next: string) {
    setDraft(next)
    setOpen(false)
    onChange(next)
  }

  function clearDate() {
    setDraft('')
    setOpen(false)
    onChange('')
  }

  function commitDraft() {
    const normalized = normalizeInput(draft)
    if (normalized === null) {
      setDraft(value)
      return
    }
    setDraft(normalized)
    if (normalized) {
      const d = parseDate(normalized)
      if (d) {
        setViewYear(d.getFullYear())
        setViewMonth(d.getMonth())
      }
    }
    onChange(normalized)
  }

  function handleInputChange(raw: string) {
    setDraft(raw)
    if (!raw.trim()) {
      onChange('')
      return
    }
    const strict = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : /^\d{8}$/.test(raw) ? normalizeInput(raw) : null
    if (strict && parseDate(strict)) {
      const d = parseDate(strict)
      if (d) {
        setDraft(strict)
        setViewYear(d.getFullYear())
        setViewMonth(d.getMonth())
        onChange(strict)
      }
    }
  }

  const today = toDateStr(new Date())
  const cells = buildMonthCells(viewYear, viewMonth)

  return (
    <div
      ref={rootRef}
      className={`date-control${hasValue ? ' has-value' : ''}${className ? ` ${className}` : ''}`}
    >
      <input
        type="text"
        className="date-control-input"
        value={draft}
        placeholder={placeholder}
        title={title}
        aria-label={ariaLabel || placeholder}
        aria-haspopup="dialog"
        aria-expanded={open}
        required={required}
        aria-required={required}
        autoComplete="off"
        spellCheck={false}
        maxLength={10}
        onClick={() => {
          if (!open) openPopup()
        }}
        onBlur={commitDraft}
        onChange={(e) => handleInputChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commitDraft()
            setOpen(false)
          } else if (e.key === 'Escape' && open) {
            if (e.nativeEvent.isComposing) return
            e.stopPropagation()
            setOpen(false)
          } else if (e.key === 'ArrowDown' && e.altKey) {
            e.preventDefault()
            openPopup()
          }
        }}
      />
      <button
        type="button"
        className="date-control-icon"
        aria-label="打开日期选择"
        aria-haspopup="dialog"
        title="选择日期"
        onClick={(e) => {
          e.stopPropagation()
          togglePopup()
        }}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M16 3v4M8 3v4M3 10h18" />
          <path d="M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01M16 17h.01" />
        </svg>
      </button>
      {hasValue && (
        <button
          type="button"
          className="date-control-clear"
          aria-label="清除日期"
          title="清除日期"
          onClick={(e) => {
            e.stopPropagation()
            clearDate()
          }}
        >
          <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      )}
      {open && (
        <div className="date-pop" role="dialog" aria-label="选择日期">
          <div className="date-pop-head">
            <button type="button" className="date-pop-nav" aria-label="上个月" onClick={() => shiftMonth(-1)}>
              ‹
            </button>
            <b>
              {viewYear}年{viewMonth + 1}月
            </b>
            <button type="button" className="date-pop-nav" aria-label="下个月" onClick={() => shiftMonth(1)}>
              ›
            </button>
          </div>
          <div className="date-pop-week">
            {WEEKDAYS.map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div className="date-pop-grid">
            {cells.map((cell) => (
              <button
                type="button"
                key={cell.date}
                className={`date-pop-day${cell.outside ? ' outside' : ''}${cell.date === value ? ' selected' : ''}${cell.date === today ? ' today' : ''}`}
                aria-label={cell.date}
                aria-pressed={cell.date === value}
                onClick={() => commitDate(cell.date)}
              >
                {cell.day}
              </button>
            ))}
          </div>
          <div className="date-pop-foot">
            <button type="button" className="date-pop-link" onClick={clearDate}>
              清除
            </button>
            <button type="button" className="date-pop-link" onClick={() => commitDate(today)}>
              今天
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
