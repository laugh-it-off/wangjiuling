import { useEffect, useRef, useState } from 'react'
import { api, type PromptSet } from '../api'
import { useEscapeKey } from '../hooks/useEscapeKey'
import { CopyButton } from './CopyButton'

type PromptKey = keyof PromptSet

const EMPTY: PromptSet = {
  intent: '',
  chat: '',
  task: '',
  cua: '',
  memory: '',
  daily: '',
  monologue: '',
  interaction: '',
  sticker: '',
  research: ''
}

const SECTIONS: Array<{ key: PromptKey; label: string; desc: string; note: string }> = [
  {
    key: 'chat',
    label: '聊天回复',
    desc: '判断为聊天后才使用；人设、记忆、最近聊天记录和时间由程序自动追加。',
    note: '聊天分支挂只读 knowledge_search、knowledge_read、web_search 和 web_fetch；知识库与网页来源分开标注，由模型决定是否继续查询或读取来源。'
  },
  {
    key: 'intent',
    label: '意图判断',
    desc: '只看用户当前这一句话，判断 chat 或 task；不传人设、记忆、聊天记录和工具定义。',
    note: '只让模型输出 chat 或 task；模型不可用时退回离线规则。'
  },
  {
    key: 'task',
    label: '任务编排',
    desc: '任务规划和失败修正共用的基础规则与示例。',
    note: '直接工具目录、知识库参考、原生/JSON 格式说明和失败上下文仍由程序自动追加。'
  },
  {
    key: 'cua',
    label: '电脑操作',
    desc: '电脑操作执行器的系统规则；目标应用、知识参考、预算、历史、当前观察和原生/JSON 格式由程序追加。',
    note: '每次电脑操作任务使用；保存后下一次电脑操作任务生效。'
  },
  {
    key: 'research',
    label: '联网修复',
    desc: '任务失败后联网查资料并总结原因时使用；失败步骤、错误、窗口观察和可用工具由程序追加。',
    note: '{{maxQueries}}、{{maxFetches}} 会替换为本次搜索/抓取上限；实际次数仍由程序限制。'
  },
  {
    key: 'sticker',
    label: '表情挑选',
    desc: '聊天时让模型从表情包目录挑一张最合适的；目录和用户这句话由程序追加。',
    note: '只输出 JSON id；没有合适表情包时返回空 id，模型不可用会退回关键词匹配。'
  },
  {
    key: 'monologue',
    label: '主动说话',
    desc: '主动说话由模型生成时使用；人设、记忆、最近日摘要、当前状态和刚发生的事由程序追加。',
    note: '只输出一句第一人称自言自语；主动说话设为“模型生成”时才会调用。'
  },
  {
    key: 'interaction',
    label: '互动回应',
    desc: '点击或拖动桌宠后，模型生成互动回应时使用；人设、记忆、动作和状态由程序追加。',
    note: '只输出一句台词；互动模型开关关闭或模型不可用时使用规则台词。'
  },
  {
    key: 'memory',
    label: '记忆整理',
    desc: '「生成记忆」和日摘要后自动整理长期记忆时使用；日期、当天摘要和用户消息由程序追加。',
    note: '只让模型输出 memories 数组（kind + text）；最多 6 条、每类最多 2 条，程序会过滤并替换当天旧的自动记忆。'
  },
  {
    key: 'daily',
    label: '每日摘要',
    desc: '生成每日摘要时使用；日期、当天聊天和当天记忆由程序追加。',
    note: '只让模型输出 summary JSON；摘要重点写用户主线、决定、计划和状态，摘要成功后会自动触发当天记忆整理。'
  }
]

export default function PromptEditorModal({
  open,
  onClose,
  onSaved,
  initialTab = 'chat'
}: {
  open: boolean
  onClose: () => void
  onSaved?: () => void
  initialTab?: PromptKey
}) {
  const [prompts, setPrompts] = useState<PromptSet>(EMPTY)
  const [defaults, setDefaults] = useState<PromptSet | null>(null)
  const [tab, setTab] = useState<PromptKey>(initialTab)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const tabsRef = useRef<HTMLDivElement>(null)

  useEscapeKey(open, () => {
    if (!busy) onClose()
  })

  useEffect(() => {
    if (open) setTab(initialTab)
  }, [open, initialTab])

  useEffect(() => {
    if (!open) return
    const container = tabsRef.current
    const active = container?.querySelector<HTMLElement>('.add-tab.active')
    if (!container || !active) return
    const containerRect = container.getBoundingClientRect()
    const activeRect = active.getBoundingClientRect()
    if (activeRect.left < containerRect.left) {
      container.scrollLeft -= containerRect.left - activeRect.left
    } else if (activeRect.right > containerRect.right) {
      container.scrollLeft += activeRect.right - containerRect.right
    }
  }, [open, tab])

  useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    setError('')
    void api
      .getPrompts()
      .then((r) => {
        if (!alive) return
        if (r.ok && r.prompts) {
          setPrompts(r.prompts)
          setDefaults(r.defaults || r.prompts)
        } else {
          setError(r.error || '读取提示词失败')
        }
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [open])

  if (!open) return null

  const section = SECTIONS.find((s) => s.key === tab) || SECTIONS[0]

  async function save() {
    setBusy(true)
    setError('')
    try {
      const r = await api.savePrompts(prompts)
      if (r.ok) {
        onSaved?.()
        onClose()
      } else {
        setError(r.error || '保存失败')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function restoreCurrent() {
    if (!defaults) return
    setPrompt(tab, defaults[tab])
    setError('')
  }

  function setPrompt(key: PromptKey, value: string) {
    setPrompts((prev) => ({ ...prev, [key]: value }))
  }

  return (
    <div className="modal-mask" onClick={() => !busy && onClose()}>
      <div
        className="modal prompt-modal"
        role="dialog"
        aria-modal="true"
        aria-label="编辑提示词"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="prompt-modal-head">
          <h2>编辑提示词</h2>
          <span className="muted">保存后下一次调用生效</span>
        </div>
        <div className="add-tabs prompt-tabs" ref={tabsRef}>
          {SECTIONS.map((s) => (
            <button
              key={s.key}
              className={tab === s.key ? 'add-tab active' : 'add-tab'}
              onClick={() => setTab(s.key)}
              disabled={busy}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="prompt-modal-desc">
          <span className="muted">{section.desc}</span>
        </div>
        <div className="copyable-pre prompt-code">
          <div className="copyable-pre-head">
            <span className="copyable-pre-type">text</span>
            <div className="prompt-code-actions">
              <CopyButton text={prompts[tab]} />
              <button
                className="btn prompt-restore-btn"
                onClick={restoreCurrent}
                disabled={busy || loading || !defaults}
                title="恢复到默认值；保存前不会写入"
              >
                恢复默认
              </button>
            </div>
          </div>
          <textarea
            className="json-editor prompt-textarea"
            value={prompts[tab]}
            onChange={(e) => setPrompt(tab, e.target.value)}
            spellCheck={false}
            disabled={loading || busy}
          />
        </div>
        <div className="prompt-meta">
          <span className="muted prompt-note">{section.note}</span>
          <span className="muted prompt-count">{prompts[tab].length} 字</span>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="btn primary" onClick={() => void save()} disabled={busy || loading}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  )
}
