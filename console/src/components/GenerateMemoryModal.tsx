import { useState } from 'react'
import { useEscapeKey } from '../hooks/useEscapeKey'
import { toDateStr } from '../lib/date'
import {
  memoryGenerationResultText,
  type MemoryGenerationMode,
  type MemoryGenerationProgress,
  type MemoryGenerationResult
} from '../lib/memoryGeneration'
import DateCalendar from './DateCalendar'

export default function GenerateMemoryModal({
  mode,
  progress,
  results,
  onClose,
  onStart
}: {
  mode: MemoryGenerationMode
  progress: MemoryGenerationProgress | null
  results: MemoryGenerationResult[] | null
  onClose: () => void
  onStart: (dates: string[]) => void
}) {
  const today = toDateStr(new Date())
  const [selected, setSelected] = useState<string[]>([])
  const selectedDates = [...selected].sort()

  useEscapeKey(true, onClose)

  function toggleDate(date: string) {
    setSelected((old) => (old.includes(date) ? old.filter((item) => item !== date) : [...old, date]))
  }

  function start() {
    if (!selectedDates.length) return
    onStart(selectedDates)
  }

  return (
    <div className="modal-mask" onClick={onClose}>
      <div
        className="modal generate-memory-modal"
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'select' ? '生成记忆' : '生成记忆进度'}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{mode === 'select' ? '生成记忆' : results ? '生成结果' : '生成中'}</h2>
        {mode === 'select' ? (
          <>
            <p className="muted">选择需要重新生成长期记忆的日期，可多选；开始后可以关闭弹窗，生成会在后台继续。</p>
            <div className="generate-calendar">
              <DateCalendar
                selected={new Set(selected)}
                onToggle={toggleDate}
                initialDate={today}
                maxDate={today}
              />
            </div>
            <div className="generate-selected-head">
              <span>已选 {selectedDates.length} 天</span>
              <button
                type="button"
                className="btn generate-clear-btn"
                disabled={!selectedDates.length}
                onClick={() => setSelected([])}
              >
                清空
              </button>
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={onClose}>
                取消
              </button>
              <button className="btn primary" disabled={!selectedDates.length} onClick={start}>
                开始生成
              </button>
            </div>
          </>
        ) : results ? (
          <>
            <div className="generate-results">
              {results.map((result) => (
                <div className={`generate-result${result.ok ? ' ok' : ' bad'}`} key={result.date}>
                  <b>{result.date}</b>
                  <span>{memoryGenerationResultText(result)}</span>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button className="btn primary" onClick={onClose}>
                关闭
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="generate-progress" aria-live="polite">
              {progress ? `正在生成 ${progress.current}/${progress.total}：${progress.date}` : '正在生成，请稍候…'}
            </p>
            <p className="muted">关闭弹窗后会在后台继续生成，可再次点击页面上的「生成中」查看进度。</p>
            <div className="modal-actions">
              <button className="btn primary" onClick={onClose}>
                关闭
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
