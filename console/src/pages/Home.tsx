import { useEffect, useRef, useState } from 'react'
import { api, type PetState } from '../api'
import { moodFace } from '../lib/format'

interface Props {
  state: PetState | null
  onRefresh: () => void
}

function Bar({ value, tone }: { value: number; tone: string }) {
  const v = Math.max(0, Math.min(100, value))
  return (
    <div className="bar">
      <i className={tone} style={{ width: `${v}%` }} />
    </div>
  )
}

export default function Home({ state, onRefresh }: Props) {
  const refreshRef = useRef(onRefresh)
  const [docsError, setDocsError] = useState('')
  refreshRef.current = onRefresh
  useEffect(() => {
    // 睡觉/精力会随时间变化；推送漏掉时首页自己兜底刷新。
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshRef.current()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [])

  async function openDocs() {
    setDocsError('')
    try {
      const result = await api.openDiagnosticsDocs()
      if (!result.ok) setDocsError(result.error || '打不开许可与隐私说明')
    } catch (e) {
      setDocsError('打不开许可与隐私说明：' + (e && (e as Error).message ? (e as Error).message : String(e)))
    }
  }

  if (!state) return <section className="panel">加载中…</section>
  const skin = state.skins.find((s) => s.id === state.skin)
  const nextLabel =
    state.nextSchedulePhase === 'awake'
      ? '醒来'
      : state.nextSchedulePhase === 'nap'
        ? '午睡'
        : state.nextSchedulePhase === 'night'
          ? '夜眠'
          : ''
  const nextText = state.nextScheduleAt ? `${nextLabel} ${state.nextScheduleAt}` : '—'
  return (
    <section className="page home-page">
      <header className="page-head">
        <div>
          <h1>状态</h1>
          <p>
            当前形象：{skin?.name || state.skin || '未选择'} · 缩放 {state.scale}% · 状态 {state.sleepLabel}
          </p>
        </div>
        <button className="btn" onClick={onRefresh}>
          刷新
        </button>
      </header>

      <div className="cards">
        <div className="card">
          <div className="card-label">精力</div>
          <div className="card-value">{state.energy.toFixed(1)}</div>
          <Bar value={state.energy} tone="energy" />
        </div>
        <div className="card">
          <div className="card-label">心情 · {moodFace(state.mood)}</div>
          <div className="card-value">{state.mood.toFixed(1)}</div>
          <Bar value={state.mood} tone="mood" />
        </div>
        <div className="card">
          <div className="card-label">亲密 · {state.bondLevel}</div>
          <div className="card-value">{state.bond.toFixed(1)}</div>
          <Bar value={state.bond} tone="bond" />
        </div>
      </div>

      <div className="panel">
        <h2>作息</h2>
        <dl className="kv">
          <dt>当前状态</dt>
          <dd>{state.sleepLabel}</dd>
          <dt>下次变化</dt>
          <dd>{nextText}</dd>
          <dt>午睡</dt>
          <dd>
            {state.schedule.napEnabled ? `${state.schedule.napStart}–${state.schedule.napEnd}` : '已关闭'}
          </dd>
          <dt>夜眠</dt>
          <dd>
            {state.schedule.nightSleepEnabled
              ? `${state.schedule.nightSleepStart}–${state.schedule.nightSleepEnd}`
              : '已关闭'}
          </dd>
        </dl>
      </div>

      <div className="panel">
        <h2>程序信息</h2>
        <dl className="kv">
          <dt>版本</dt>
          <dd>{state.version}</dd>
          <dt>数据目录</dt>
          <dd className="mono">{state.dataDir || '—'}</dd>
          <dt>服务协议</dt>
          <dd>
            <a
              className="text-link"
              href="#"
              onClick={(e) => {
                e.preventDefault()
                void openDocs()
              }}
            >
              许可与隐私说明
            </a>
            {docsError && <div className="error">{docsError}</div>}
          </dd>
        </dl>
      </div>
    </section>
  )
}
