import { useEffect, useRef, useState } from 'react'
import { api, type ChatHistoryItem } from '../api'

const PAGE_SIZE = 30
const SEARCH_DEBOUNCE_MS = 250

function timeLabel(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  try {
    return new Date(ms).toLocaleString('zh-CN', { hour12: false })
  } catch {
    return ''
  }
}

function voiceDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(Number(ms) / 1000))
  return seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : `${seconds}″`
}

export default function ChatHistoryModal({
  open,
  personaName,
  onClose
}: {
  open: boolean
  personaName: string
  onClose: () => void
}) {
  const [items, setItems] = useState<ChatHistoryItem[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [nextBeforeId, setNextBeforeId] = useState(0)
  const listRef = useRef<HTMLDivElement | null>(null)
  const queryRef = useRef('')
  queryRef.current = query
  const requestRef = useRef(0)
  const loadingMoreRef = useRef(false)

  // 关闭时清空搜索和列表，下次打开保持全新状态。
  useEffect(() => {
    if (open) return
    requestRef.current += 1
    setQuery('')
    setItems([])
    setError('')
    setHasMore(false)
    setNextBeforeId(0)
    setLoading(false)
    setLoadingMore(false)
    loadingMoreRef.current = false
  }, [open])

  // 打开或搜索词变化时，重新取最新一批（倒序）；搜索走全量本地历史，不局限于已加载页。
  useEffect(() => {
    if (!open) return
    let alive = true
    const request = ++requestRef.current
    const keyword = query.trim()
    loadingMoreRef.current = false
    setLoadingMore(false)
    setLoading(true)
    setError('')
    setItems([])
    setHasMore(false)
    setNextBeforeId(0)
    if (listRef.current) listRef.current.scrollTop = 0
    const timer = window.setTimeout(
      () => {
        void api
          .getChatHistory({ limit: PAGE_SIZE, query: keyword })
          .then((result) => {
            if (!alive || request !== requestRef.current) return
            if (!result.ok) {
              setError(result.error || '聊天记录读取失败')
              return
            }
            const nextItems = Array.isArray(result.items) ? result.items : []
            setItems(nextItems)
            setHasMore(result.hasMore ?? nextItems.length >= PAGE_SIZE)
            setNextBeforeId(nextItems.length ? nextItems[nextItems.length - 1].id : 0)
          })
          .catch((e) => {
            if (alive && request === requestRef.current) {
              setError(e instanceof Error ? e.message : String(e))
            }
          })
          .finally(() => {
            if (alive && request === requestRef.current) setLoading(false)
          })
      },
      keyword ? SEARCH_DEBOUNCE_MS : 0
    )
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [open, query])

  async function loadMore() {
    if (!open || loading || loadingMoreRef.current || !hasMore || !nextBeforeId) return
    const request = requestRef.current
    loadingMoreRef.current = true
    setLoadingMore(true)
    try {
      const result = await api.getChatHistory({
        limit: PAGE_SIZE,
        beforeId: nextBeforeId,
        query: queryRef.current.trim()
      })
      if (request !== requestRef.current) return
      if (!result.ok) {
        setError(result.error || '聊天记录读取失败')
        return
      }
      const nextItems = Array.isArray(result.items) ? result.items : []
      setItems((old) => [...old, ...nextItems])
      setHasMore(result.hasMore ?? nextItems.length >= PAGE_SIZE)
      setNextBeforeId(nextItems.length ? nextItems[nextItems.length - 1].id : 0)
    } catch (e) {
      if (request === requestRef.current) {
        setError(e instanceof Error ? e.message : String(e))
      }
    } finally {
      if (request === requestRef.current) {
        loadingMoreRef.current = false
        setLoadingMore(false)
      }
    }
  }

  function handleListScroll() {
    const el = listRef.current
    if (!el) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) void loadMore()
  }

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const keyword = query.trim()
  return (
    <div className="modal-mask" onClick={onClose}>
      <div
        className="modal chat-history-modal"
        role="dialog"
        aria-modal="true"
        aria-label="聊天记录"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="chat-history-head">
          <h2>与“{personaName || '桌宠'}”的聊天记录</h2>
          <button
            type="button"
            className="chat-history-close"
            aria-label="关闭"
            title="关闭"
            onClick={onClose}
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div className="chat-history-search">
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4.5 4.5" />
          </svg>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索聊天记录"
            aria-label="搜索聊天记录"
          />
          {query && (
            <button
              type="button"
              className="chat-history-search-clear"
              aria-label="清空搜索"
              onClick={() => setQuery('')}
            >
              ×
            </button>
          )}
        </div>
        <div className="chat-history-list" ref={listRef} onScroll={handleListScroll}>
          {loading ? (
            <div className="chat-history-state muted">读取中…</div>
          ) : error ? (
            <div className="chat-history-state error">{error}</div>
          ) : items.length ? (
            <>
              {items.map((item) => (
                <div key={item.id} className="chat-history-item">
                  <span className={`chat-history-avatar ${item.role === 'user' ? 'user' : 'assistant'}`}>
                    {item.role === 'user' ? '你' : '宠'}
                  </span>
                  <div className="chat-history-main">
                    <div className="chat-history-meta">
                      <b>{item.role === 'user' ? '你' : personaName || '桌宠'}</b>
                      <span>{timeLabel(item.createdAt)}</span>
                    </div>
                    <div className="chat-history-content">
                      {item.audio ? (
                        <>
                          <span className="chat-history-voice">语音消息（{voiceDuration(item.audio.durationMs)}）</span>
                          {item.content ? `：${item.content}` : ''}
                        </>
                      ) : item.sticker ? (
                        `[表情包] ${item.sticker.label || ''}`
                      ) : (
                        item.content
                      )}
                    </div>
                  </div>
                </div>
              ))}
              <div className="chat-history-foot">
                {loadingMore ? '正在加载更早的记录…' : hasMore ? '向下滚动加载更早的记录' : '已显示全部聊天记录'}
              </div>
            </>
          ) : (
            <div className="chat-history-state muted">
              {keyword ? '没有找到相关聊天记录' : '还没有聊天记录'}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
