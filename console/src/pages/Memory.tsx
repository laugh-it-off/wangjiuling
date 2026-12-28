import { useEffect, useRef, useState } from 'react'
import { api, type DailyItem, type MemoryItem, type PersonaCard } from '../api'
import { CopyableTextarea } from '../components/CopyButton'
import DatePicker from '../components/DatePicker'
import GenerateMemoryModal from '../components/GenerateMemoryModal'
import PromptEditorModal from '../components/PromptEditorModal'
import RefreshButton from '../components/RefreshButton'
import { useEscapeKey } from '../hooks/useEscapeKey'
import { MEMORY_KINDS, memoryKindLabel } from '../lib/memoryKinds'
import type {
  MemoryGenerationMode,
  MemoryGenerationProgress,
  MemoryGenerationResult
} from '../lib/memoryGeneration'

const PAGE_SIZE = 5

function Pager({
  page,
  pages,
  total,
  onChange
}: {
  page: number
  pages: number
  total: number
  onChange: (page: number) => void
}) {
  return (
    <div className="pager">
      <span className="muted">
        共 {total} 条 · 每页 {PAGE_SIZE} 条
      </span>
      <button className="btn" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        上一页
      </button>
      <span className="pager-num">
        {page} / {pages}
      </span>
      <button className="btn" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        下一页
      </button>
    </div>
  )
}

function dateOf(ms: number): string {
  const d = new Date(Number(ms) || Date.now())
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export default function Memory({ active }: { active: boolean }) {
  const [persona, setPersona] = useState<{ id: string; name: string; card: PersonaCard; prompt: string } | null>(null)
  const [personaList, setPersonaList] = useState<Array<{ id: string; name: string }>>([])
  const [newPersonaId, setNewPersonaId] = useState('')
  const [newPersonaName, setNewPersonaName] = useState('')
  const [personaAddOpen, setPersonaAddOpen] = useState(false)
  const [promptOpen, setPromptOpen] = useState(false)
  const [promptTab, setPromptTab] = useState<'memory' | 'daily'>('memory')
  const [cardText, setCardText] = useState('')
  const [promptText, setPromptText] = useState('')
  const [profile, setProfile] = useState('')
  const [relationship, setRelationship] = useState('')
  const [items, setItems] = useState<MemoryItem[]>([])
  const [daily, setDaily] = useState<DailyItem[]>([])
  const [newText, setNewText] = useState('')
  const [newKind, setNewKind] = useState('preference')
  const [newDate, setNewDate] = useState(dateOf(Date.now()))
  const [addOpen, setAddOpen] = useState(false)
  const [generateOpen, setGenerateOpen] = useState(false)
  const [generateMode, setGenerateMode] = useState<MemoryGenerationMode>('select')
  const [generating, setGenerating] = useState(false)
  const [genProgress, setGenProgress] = useState<MemoryGenerationProgress | null>(null)
  const [genResults, setGenResults] = useState<MemoryGenerationResult[] | null>(null)
  const generateBusyRef = useRef(false)
  const [filterKind, setFilterKind] = useState('all')
  const [filterDate, setFilterDate] = useState('all')
  const [memoryPage, setMemoryPage] = useState(1)
  const [dailyPage, setDailyPage] = useState(1)
  const [deleteTarget, setDeleteTarget] = useState<
    { kind: 'persona'; name: string } | { kind: 'memory'; id: number } | null
  >(null)
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)

  useEscapeKey(personaAddOpen, () => {
    if (!busy) setPersonaAddOpen(false)
  })
  useEscapeKey(addOpen, () => {
    if (!busy) setAddOpen(false)
  })
  useEscapeKey(Boolean(deleteTarget), () => setDeleteTarget(null))

  async function load() {
    const p = await api.getPersona()
    if (p.ok && p.persona) {
      setPersona(p.persona)
      setPersonaList(p.list || [])
      setCardText(JSON.stringify(p.persona.card, null, 2))
      setPromptText(p.persona.prompt)
    }
    const core = await api.getCoreMemory()
    if (core.ok) {
      setProfile(core.profile || '')
      setRelationship(core.relationship || '')
    }
    const m = await api.listMemories(200)
    if (m.ok) setItems(m.items || [])
    const d = await api.listDaily(30)
    if (d.ok) setDaily(d.items || [])
  }

  useEffect(() => {
    if (!active) return
    void load()
  }, [active])

  useEffect(() => {
    if (!busy && !daily.some((d) => d.status === 'running')) return
    const timer = window.setInterval(() => {
      void api.listDaily(30).then((r) => {
        if (r.ok) setDaily(r.items || [])
      })
    }, 2000)
    return () => window.clearInterval(timer)
  }, [busy, daily])

  function notify(text: string) {
    setToast(text)
    window.setTimeout(() => setToast(''), 2200)
  }

  async function savePersona() {
    if (!persona || busy) return
    let card: PersonaCard
    try {
      card = JSON.parse(cardText)
    } catch (e) {
      notify('人设 JSON 格式错误：' + (e instanceof Error ? e.message : String(e)))
      return
    }
    setBusy(true)
    try {
      const r = await api.savePersona(persona.id, card, promptText)
      notify(r.ok ? '人设已保存' : r.error || '保存失败')
      if (r.ok) await load()
    } finally {
      setBusy(false)
    }
  }

  async function saveCore() {
    setBusy(true)
    try {
      const a = await api.setCoreMemory('profile', profile)
      const b = await api.setCoreMemory('relationship', relationship)
      notify(a.ok && b.ok ? '核心记忆已保存' : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function switchPersona(id: string) {
    if (!id || id === persona?.id) return
    setBusy(true)
    try {
      const r = await api.activatePersona(id)
      notify(r.ok ? `已切换到 ${r.persona?.name || id}` : r.error || '切换失败')
      if (r.ok) await load()
    } finally {
      setBusy(false)
    }
  }

  function openAddPersona() {
    setNewPersonaId('')
    setNewPersonaName('')
    setPersonaAddOpen(true)
  }

  function openPrompt(tab: 'memory' | 'daily') {
    setPromptTab(tab)
    setPromptOpen(true)
  }

  async function addPersona() {
    const id = newPersonaId.trim()
    const name = newPersonaName.trim()
    if (!id || !name || busy) return
    if (personaList.some((p) => p.id === id)) {
      notify('人设 id 已存在，请换一个 id')
      return
    }
    setBusy(true)
    try {
      const r = await api.savePersona(
        id,
        {
          id,
          name,
          description: '',
          personality: '',
          scenario: '',
          speechStyle: '简体中文，短句，口语化，15–40 字，不报数值。',
          boundaries: ['不自称 AI', '不编造看不到的屏幕内容']
        },
        `你是「${name}」。用第一人称短句说话，不解释设定，不报数值。`
      )
      if (!r.ok) {
        notify(r.error || '新增失败')
        return
      }
      setNewPersonaId('')
      setNewPersonaName('')
      setPersonaAddOpen(false)
      notify(`已新增人设 ${name}（未切换）`)
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function removePersona() {
    if (!persona || persona.id === 'dafeiyu' || persona.id === 'INTP' || busy) return
    setBusy(true)
    try {
      const r = await api.deletePersona(persona.id)
      notify(r.ok ? '人设已删除' : r.error || '删除失败')
      if (r.ok) await load()
    } finally {
      setBusy(false)
    }
  }

  async function add() {
    const text = newText.trim()
    const date = newDate.trim()
    if (!text || !date || busy) return false
    setBusy(true)
    try {
      const r = await api.addMemory({
        kind: newKind,
        text,
        tags: 'manual',
        importance: 0.6,
        date
      })
      notify(r.ok ? '已添加记忆' : r.error || '添加失败')
      if (r.ok) {
        setNewText('')
        setMemoryPage(1)
        await load()
        return true
      }
      return false
    } finally {
      setBusy(false)
    }
  }

  async function confirmAdd() {
    if (await add()) setAddOpen(false)
  }

  async function remove(id: number) {
    const r = await api.deleteMemory(id)
    notify(r.ok ? '已删除' : r.error || '删除失败')
    if (r.ok) await load()
  }

  async function confirmDelete() {
    const t = deleteTarget
    if (!t || busy) return
    if (t.kind === 'persona') await removePersona()
    else await remove(t.id)
    setDeleteTarget(null)
  }

  async function runDaily(date: string) {
    if (busy || daily.some((d) => d.date === date && d.status === 'running')) return
    setBusy(true)
    setDaily((old) => old.map((d) => (d.date === date ? { ...d, status: 'running' } : d)))
    try {
      const r = await api.runDaily(date, true)
      notify(r.ok ? `已生成 ${date}` : r.error || '生成失败')
      await load()
    } finally {
      setBusy(false)
    }
  }

  function openGenerate() {
    if (generating) {
      setGenerateMode('progress')
      setGenerateOpen(true)
      return
    }
    setGenProgress(null)
    setGenResults(null)
    setGenerateMode('select')
    setGenerateOpen(true)
  }

  async function startGenerate(dates: string[]) {
    if (generateBusyRef.current || !dates.length) return
    generateBusyRef.current = true
    const ordered = [...dates].sort()
    setGenerating(true)
    setGenerateMode('progress')
    setGenProgress(null)
    setGenResults(null)
    const out: MemoryGenerationResult[] = []
    try {
      for (let i = 0; i < ordered.length; i++) {
        const date = ordered[i]
        setGenProgress({ current: i + 1, total: ordered.length, date })
        try {
          const r = await api.consolidateMemory(date, true)
          out.push({ date, ...r })
        } catch (e) {
          out.push({ date, ok: false, error: e instanceof Error ? e.message : String(e) })
        }
      }
      await load()
    } catch {
      // 列表刷新失败不阻断结果展示；每天的结果已在 out 里
    } finally {
      setGenResults(out)
      setGenProgress(null)
      setGenerating(false)
      generateBusyRef.current = false
    }
  }

  function dailyStatus(status: string) {
    return (
      {
        pending: '待生成',
        running: '生成中',
        done: '已生成',
        empty: '无记录',
        failed: '失败'
      } as Record<string, string>
    )[status] || status
  }

  const typeItems = filterKind === 'all' ? items : items.filter((m) => m.kind === filterKind)
  const visibleItems = typeItems.filter((m) => filterDate === 'all' || dateOf(m.created_at) === filterDate)
  const memoryPages = Math.max(1, Math.ceil(visibleItems.length / PAGE_SIZE))
  const memoryPageSafe = Math.min(memoryPage, memoryPages)
  const pagedItems = visibleItems.slice((memoryPageSafe - 1) * PAGE_SIZE, memoryPageSafe * PAGE_SIZE)
  const dailyPages = Math.max(1, Math.ceil(daily.length / PAGE_SIZE))
  const dailyPageSafe = Math.min(dailyPage, dailyPages)
  const pagedDaily = daily.slice((dailyPageSafe - 1) * PAGE_SIZE, dailyPageSafe * PAGE_SIZE)

  useEffect(() => {
    if (memoryPage !== memoryPageSafe) setMemoryPage(memoryPageSafe)
  }, [memoryPage, memoryPageSafe])

  useEffect(() => {
    if (dailyPage !== dailyPageSafe) setDailyPage(dailyPageSafe)
  }, [dailyPage, dailyPageSafe])

  const sourceLabel = (source: string) =>
    ({ chat: '聊天摘要', daily: '每日整理', interaction: '互动', manual: '手动' } as Record<string, string>)[
      source
    ] ||
    source ||
    '手动'

  return (
    <section className="page memory-page">
      <header className="page-head">
        <h1>人设与记忆</h1>
        <div className="head-actions">
          <select
            className="select memory-persona-select"
            value={persona?.id || ''}
            onChange={(e) => switchPersona(e.target.value)}
          >
            {personaList.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button className="btn" onClick={openAddPersona} disabled={busy}>
            新增人设
          </button>
          <RefreshButton onClick={load} disabled={busy} />
        </div>
      </header>
      <p className="page-desc">人设卡、核心记忆、长期记忆和每日摘要</p>

      <div className="panel">
        <div className="memory-persona-head">
          <h2>人设卡 · {persona?.name || '未加载'}</h2>
          <div className="memory-persona-actions">
            {persona && persona.id !== 'dafeiyu' && persona.id !== 'INTP' && (
              <button
                className="btn danger-text memory-persona-del"
                disabled={busy}
                onClick={() => setDeleteTarget({ kind: 'persona', name: persona.name })}
              >
                删除人设
              </button>
            )}
            <button className="btn primary" onClick={savePersona} disabled={busy}>
              保存人设
            </button>
          </div>
        </div>
        <p className="muted">人设可编辑，保存后立即生效；id 不建议改。</p>
        <CopyableTextarea
          className="json-editor memory-textarea"
          value={cardText}
          onChange={(e) => setCardText(e.target.value)}
          lang="json"
        />
        <h3>人设提示词</h3>
        <CopyableTextarea
          className="json-editor memory-textarea"
          value={promptText}
          onChange={(e) => setPromptText(e.target.value)}
        />
      </div>

      <div className="panel">
        <div className="memory-panel-head">
          <h2>核心记忆</h2>
          <button className="btn primary" onClick={saveCore} disabled={busy}>
            保存核心记忆
          </button>
        </div>
        <p className="muted">常驻在每次对话里，别写太长；200–300 字以内最好。</p>
        <div className="memory-core-grid">
          <label className="field memory-field">
            <span>用户画像</span>
            <CopyableTextarea
              className="json-editor memory-textarea"
              value={profile}
              onChange={(e) => setProfile(e.target.value)}
            />
          </label>
          <label className="field memory-field">
            <span>关系</span>
            <CopyableTextarea
              className="json-editor memory-textarea"
              value={relationship}
              onChange={(e) => setRelationship(e.target.value)}
            />
          </label>
        </div>
      </div>

      <div className="panel">
        <div className="memory-head">
          <div className="memory-title">
            <h2>记忆列表</h2>
            <button
              className="btn memory-add-btn"
              onClick={() => openPrompt('memory')}
              title="编辑记忆生成提示词"
            >
              编辑提示词
            </button>
            <button
              className="btn memory-add-btn memory-generate-btn"
              onClick={openGenerate}
              title={generating ? '正在生成，点击查看进度' : '选择日期，按整天重新生成长期记忆'}
              aria-busy={generating}
            >
              {generating ? '生成中' : '生成记忆'}
            </button>
            <button
              className="btn primary memory-add-btn"
              onClick={() => {
                setNewKind('preference')
                setNewText('')
                setNewDate(dateOf(Date.now()))
                setAddOpen(true)
              }}
            >
              添加
            </button>
          </div>
          <div className="memory-filters">
            <DatePicker
              className="memory-date-filter"
              value={filterDate === 'all' ? '' : filterDate}
              onChange={(value) => {
                setFilterDate(value || 'all')
                setMemoryPage(1)
              }}
              placeholder="请选择日期"
              ariaLabel="按日期筛选记忆"
              title="按日期筛选；清空日期显示全部"
            />
            <select
              className="select memory-filter-select"
              value={filterKind}
              onChange={(e) => {
                setFilterKind(e.target.value)
                setMemoryPage(1)
              }}
            >
              <option value="all">全部类型</option>
              {MEMORY_KINDS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="muted">
          这里是长期记忆（偏好、个人资料、人物与关系、事件、计划、重要经历）：每天生成日摘要时从当天用户消息里整理一次，也可以点“生成记忆”选择日期重新生成；重新生成会按整天替换当天自动整理的记忆。每日摘要在下面单独一组，不会重复写进这里。
        </p>
        <div className="table-wrap memory-list-wrap">
          <table className="memory-table">
            <thead>
              <tr>
                <th>日期</th>
                <th>类型</th>
                <th>内容</th>
                <th>来源</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pagedItems.map((m) => (
                <tr key={m.id}>
                  <td className="mono">{dateOf(m.created_at)}</td>
                  <td>{memoryKindLabel(m.kind)}</td>
                  <td>{m.text}</td>
                  <td className="muted">{sourceLabel(m.source)}</td>
                  <td>
                    <button className="btn danger-text" onClick={() => setDeleteTarget({ kind: 'memory', id: m.id })}>
                      删除
                    </button>
                  </td>
                </tr>
              ))}
              {!pagedItems.length && (
                <tr>
                  <td colSpan={5} className="muted">
                    {filterKind === 'all' && filterDate === 'all' ? '还没有记忆' : '没有符合条件的记忆'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager page={memoryPageSafe} pages={memoryPages} total={visibleItems.length} onChange={setMemoryPage} />
      </div>

      <div className="panel">
        <div className="memory-title">
          <h2>每日摘要</h2>
          <button
            className="btn memory-add-btn"
            onClick={() => openPrompt('daily')}
            title="编辑每日摘要提示词"
          >
            编辑提示词
          </button>
        </div>
        <p className="muted">
          每天 0 点后自动补前一天；启动 20 秒后也会补最近 30 天，每次最多 7 天。已生成/无记录会自动跳过；手动「重新生成」会强制再生成。当天摘要要等第二天，也可以直接点今天的「生成」。日摘要生成时会顺便整理当天长期记忆。
        </p>
        <div className="table-wrap daily-list-wrap">
          <table className="memory-table daily-table">
            <thead>
              <tr>
                <th>日期</th>
                <th>状态</th>
                <th>摘要</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pagedDaily.map((d) => (
                <tr key={d.date}>
                  <td className="mono">{d.date}</td>
                  <td>{dailyStatus(d.status)}</td>
                  <td>{d.content || d.last_error || '—'}</td>
                  <td>
                    <button
                      className="btn"
                      disabled={busy || d.status === 'running'}
                      onClick={() => runDaily(d.date)}
                    >
                      {d.status === 'pending' ? '生成' : '重新生成'}
                    </button>
                  </td>
                </tr>
              ))}
              {!pagedDaily.length && (
                <tr>
                  <td colSpan={4} className="muted">
                    还没有日摘要
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager page={dailyPageSafe} pages={dailyPages} total={daily.length} onChange={setDailyPage} />
      </div>
      {personaAddOpen && (
        <div className="modal-mask" onClick={() => !busy && setPersonaAddOpen(false)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="新增人设" onClick={(e) => e.stopPropagation()}>
            <h2>新增人设</h2>
            <div className="memory-modal-form">
              <label>
                <span>人设 id</span>
                <input
                  className="text"
                  value={newPersonaId}
                  onChange={(e) => setNewPersonaId(e.target.value)}
                  placeholder="字母、数字、下划线、点、横线，如 cat"
                  autoFocus
                />
              </label>
              <label>
                <span>显示名</span>
                <input
                  className="text"
                  value={newPersonaName}
                  onChange={(e) => setNewPersonaName(e.target.value)}
                  placeholder="比如：小猫"
                />
              </label>
            </div>
            <div className="modal-actions">
              <button className="btn" disabled={busy} onClick={() => setPersonaAddOpen(false)}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={busy || !newPersonaId.trim() || !newPersonaName.trim()}
                onClick={() => void addPersona()}
              >
                新增
              </button>
            </div>
          </div>
        </div>
      )}
      {addOpen && (
        <div className="modal-mask" onClick={() => !busy && setAddOpen(false)}>
          <div className="modal memory-add-modal" onClick={(e) => e.stopPropagation()}>
            <h2>添加记忆</h2>
            <div className="memory-modal-form">
              <label>
                <span>日期 *</span>
                <DatePicker
                  value={newDate}
                  onChange={setNewDate}
                  placeholder="请选择日期"
                  ariaLabel="选择记忆日期"
                  required
                />
              </label>
              <label>
                <span>类型</span>
                <select className="select" value={newKind} onChange={(e) => setNewKind(e.target.value)}>
                  {MEMORY_KINDS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>长期记忆内容</span>
                <CopyableTextarea
                  className="json-editor memory-modal-text"
                  value={newText}
                  onChange={(e) => setNewText(e.target.value)}
                  placeholder="输入要长期记住的内容"
                />
              </label>
            </div>
            <div className="modal-actions">
              <button className="btn" disabled={busy} onClick={() => setAddOpen(false)}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={busy || !newText.trim() || !newDate.trim()}
                onClick={() => void confirmAdd()}
              >
                添加
              </button>
            </div>
          </div>
        </div>
      )}
      {deleteTarget && (
        <div className="modal-mask" onClick={() => setDeleteTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{deleteTarget.kind === 'persona' ? '删除人设' : '删除记忆'}</h2>
            <p className="muted">
              {deleteTarget.kind === 'persona'
                ? `删除人设「${deleteTarget.name}」？删除后不可恢复。`
                : '删除这条记忆？删除后不可恢复。'}
            </p>
            <div className="modal-actions">
              <button className="btn" onClick={() => setDeleteTarget(null)}>
                取消
              </button>
              <button className="btn danger" disabled={busy} onClick={() => void confirmDelete()}>
                删除
              </button>
            </div>
          </div>
        </div>
      )}
      {generateOpen && (
        <GenerateMemoryModal
          mode={generateMode}
          progress={genProgress}
          results={genResults}
          onClose={() => setGenerateOpen(false)}
          onStart={(dates) => void startGenerate(dates)}
        />
      )}
      <PromptEditorModal
        open={promptOpen}
        initialTab={promptTab}
        onClose={() => setPromptOpen(false)}
        onSaved={() => notify('提示词已保存，下一次调用生效')}
      />
      {toast && <div className="toast">{toast}</div>}
    </section>
  )
}
