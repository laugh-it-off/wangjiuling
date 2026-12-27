import { useMemo, useState } from 'react'
import { WEEKDAYS, buildMonthCells, parseDate, toDateStr } from '../lib/date'

export default function DateCalendar({
  selected,
  onToggle,
  initialDate = '',
  maxDate = '',
  disabled = false
}: {
  selected: Set<string>
  onToggle: (date: string) => void
  initialDate?: string
  maxDate?: string
  disabled?: boolean
}) {
  const [view, setView] = useState(() => {
    const d = parseDate(initialDate) || parseDate([...selected][0] || '') || new Date()
    return { year: d.getFullYear(), month: d.getMonth() }
  })
  const today = toDateStr(new Date())
  const cells = useMemo(() => buildMonthCells(view.year, view.month), [view.year, view.month])

  function shiftMonth(delta: number) {
    const d = new Date(view.year, view.month + delta, 1)
    setView({ year: d.getFullYear(), month: d.getMonth() })
  }

  function pick(cell: { date: string; outside: boolean }) {
    if (disabled || (maxDate && cell.date > maxDate)) return
    onToggle(cell.date)
    if (cell.outside) {
      const d = parseDate(cell.date)
      if (d) setView({ year: d.getFullYear(), month: d.getMonth() })
    }
  }

  return (
    <div className="date-pop date-calendar" role="group" aria-label="选择日期">
      <div className="date-pop-head">
        <button
          type="button"
          className="date-pop-nav"
          aria-label="上个月"
          disabled={disabled}
          onClick={() => shiftMonth(-1)}
        >
          ‹
        </button>
        <b>
          {view.year}年{view.month + 1}月
        </b>
        <button
          type="button"
          className="date-pop-nav"
          aria-label="下个月"
          disabled={disabled}
          onClick={() => shiftMonth(1)}
        >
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
            className={`date-pop-day${cell.outside ? ' outside' : ''}${selected.has(cell.date) ? ' selected' : ''}${cell.date === today ? ' today' : ''}`}
            aria-label={cell.date}
            aria-pressed={selected.has(cell.date)}
            disabled={disabled || Boolean(maxDate && cell.date > maxDate)}
            onClick={() => pick(cell)}
          >
            {cell.day}
          </button>
        ))}
      </div>
    </div>
  )
}
