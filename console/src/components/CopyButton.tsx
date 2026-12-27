import { useEffect, useRef, useState, type ChangeEventHandler, type MouseEvent } from 'react'

type CopyState = 'idle' | 'copied' | 'failed'

async function writeClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // 某些窗口状态没有剪贴板权限，继续用旧办法兜底。
    }
  }
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '-9999px'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  textarea.setSelectionRange(0, textarea.value.length)
  let ok = false
  try {
    ok = document.execCommand('copy')
  } finally {
    textarea.remove()
  }
  if (!ok) throw new Error('复制失败')
}

function CopyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

function CrossIcon() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

export function CopyButton({ text, label = '复制', className = '' }: { text: string; label?: string; className?: string }) {
  const [state, setState] = useState<CopyState>('idle')
  const timer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timer.current != null) window.clearTimeout(timer.current)
    },
    []
  )

  async function handleCopy(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault()
    e.stopPropagation()
    try {
      await writeClipboard(text)
      setState('copied')
    } catch {
      setState('failed')
    }
    if (timer.current != null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState('idle'), 1800)
  }

  const title = state === 'copied' ? '已复制' : state === 'failed' ? '复制失败，请手动选中文本复制' : label
  return (
    <button
      type="button"
      className={`copy-btn${state === 'copied' ? ' copied' : state === 'failed' ? ' failed' : ''}${className ? ` ${className}` : ''}`}
      onClick={handleCopy}
      title={title}
      aria-label={title}
    >
      {state === 'copied' ? <CheckIcon /> : state === 'failed' ? <CrossIcon /> : <CopyIcon />}
      <span>{state === 'copied' ? '已复制' : state === 'failed' ? '失败' : label}</span>
    </button>
  )
}

function detectLang(text: string): string {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return 'text'
  try {
    JSON.parse(trimmed)
    return 'json'
  } catch {
    return 'text'
  }
}

/** 代码/JSON 文本块：顶部单独一条栏显示类型和复制按钮，正文不被遮挡也不被挤压。 */
export function CopyablePre({
  text,
  className = 'run-text',
  lang
}: {
  text: string
  className?: string
  lang?: string
}) {
  const compact = className === 'chat-debug-pre'
  return (
    <div className={`copyable-pre${compact ? ' copyable-pre-chat' : ''}`}>
      <div className="copyable-pre-head">
        <span className="copyable-pre-type">{lang || detectLang(text)}</span>
        <CopyButton text={text} />
      </div>
      <pre className={className}>{text}</pre>
    </div>
  )
}

/** 可编辑文本框，复用代码块的顶部栏，右侧复制当前内容。 */
export function CopyableTextarea({
  value,
  onChange,
  className = 'json-editor memory-textarea',
  lang = 'text',
  placeholder,
  disabled
}: {
  value: string
  onChange: ChangeEventHandler<HTMLTextAreaElement>
  className?: string
  lang?: string
  placeholder?: string
  disabled?: boolean
}) {
  return (
    <div className="copyable-pre copyable-textarea">
      <div className="copyable-pre-head">
        <span className="copyable-pre-type">{lang}</span>
        <CopyButton text={value} />
      </div>
      <textarea
        className={className}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        disabled={disabled}
      />
    </div>
  )
}
