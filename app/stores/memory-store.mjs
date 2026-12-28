import { openDb } from '../core/data-store.mjs'
import { extractMemoryKeywords, escapeLikePattern } from '../core/memory-query.mjs'

function db() {
  return openDb()
}

export function getCoreBlock(key) {
  const row = db().prepare('SELECT content FROM core_memory WHERE key = ?').get(String(key))
  return row ? String(row.content || '') : ''
}

export function setCoreBlock(key, content) {
  const now = Date.now()
  db()
    .prepare(
      'INSERT INTO core_memory(key, content, updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at'
    )
    .run(String(key), String(content || ''), now)
  return { key: String(key), content: String(content || ''), updatedAt: now }
}

export function addMemory({
  kind = 'preference',
  text,
  tags = '',
  importance = 0.5,
  source = '',
  createdAt,
  dedupe = true
} = {}) {
  const t = String(text || '').trim()
  if (!t) return null
  const dbc = db()
  if (dedupe) {
    const dup = dbc.prepare('SELECT id FROM memories WHERE text = ? LIMIT 1').get(t)
    if (dup) return { id: Number(dup.id), duplicate: true, kind, text: t }
  }
  const now = Date.now()
  const when = Number(createdAt) > 0 ? Number(createdAt) : now
  const info = dbc
    .prepare(
      'INSERT INTO memories(kind, text, tags, importance, source, created_at, last_used_at) VALUES(?,?,?,?,?,?,0)'
    )
    .run(String(kind), t, String(tags || ''), Math.max(0, Math.min(1, Number(importance) || 0.5)), String(source || ''), when)
  return { id: Number(info.lastInsertRowid), kind, text: t, tags, importance, source, createdAt: when }
}

export function listMemories(limit = 50, kind) {
  const n = Math.max(1, Math.min(500, Number(limit) || 50))
  const rows = kind
    ? db().prepare('SELECT * FROM memories WHERE kind = ? ORDER BY created_at DESC LIMIT ?').all(String(kind), n)
    : db().prepare('SELECT * FROM memories ORDER BY created_at DESC LIMIT ?').all(n)
  return rows
}

export function deleteMemory(id) {
  db().prepare('DELETE FROM memories WHERE id = ?').run(Number(id))
  // FTS5 的删除是写 tombstone，段要等合并才释放；删完顺手压一下，避免被误以为“没删掉”
  try {
    db().exec("INSERT INTO memories_fts(memories_fts) VALUES('optimize')")
  } catch {}
}

function ftsQuery(terms) {
  const seen = new Set()
  const quoted = []
  for (const term of terms || []) {
    const clean = String(term || '')
      .replace(/[\u0000-\u001f]/g, ' ')
      .trim()
    if (!clean) continue
    const q = `"${clean.replace(/"/g, '""')}"`
    if (seen.has(q)) continue
    seen.add(q)
    quoted.push(q)
  }
  return quoted.slice(0, 12).join(' OR ')
}

function topMemories(dbc, n) {
  return dbc.prepare('SELECT * FROM memories ORDER BY importance DESC, created_at DESC LIMIT ?').all(n)
}

function recentMemories(dbc, n) {
  return dbc.prepare('SELECT * FROM memories ORDER BY created_at DESC, id DESC LIMIT ?').all(n)
}

function likeMemories(dbc, terms, n) {
  const escaped = (terms || []).map(escapeLikePattern).filter(Boolean)
  if (!escaped.length) return topMemories(dbc, n)
  const clauses = escaped.map(() => "(text LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')").join(' OR ')
  const params = []
  for (const term of escaped) {
    const pattern = `%${term}%`
    params.push(pattern, pattern)
  }
  return dbc
    .prepare(`SELECT * FROM memories WHERE ${clauses} ORDER BY importance DESC, created_at DESC LIMIT ?`)
    .all(...params, n)
}

function searchByKeywords(dbc, keywords, n) {
  try {
    const q = ftsQuery(keywords)
    if (q) {
      const rows = dbc
        .prepare(
          `SELECT m.* FROM memories_fts f JOIN memories m ON m.id = f.rowid
           WHERE memories_fts MATCH ? ORDER BY bm25(memories_fts), m.importance DESC LIMIT ?`
        )
        .all(q, n)
      if (rows.length) return rows
    }
  } catch {}
  return likeMemories(dbc, keywords, n)
}

export function searchMemories(query, limit = 8) {
  const n = Math.max(1, Math.min(30, Number(limit) || 8))
  const keywords = extractMemoryKeywords(query)
  const dbc = db()
  if (!keywords.length) return topMemories(dbc, n)
  return searchByKeywords(dbc, keywords, n)
}

/** 提示词检索：先按消息找相关记忆；没有命中时退回最近 5 条。 */
export function retrieveMemories(query, limit = 8, fallbackLimit = 5) {
  const n = Math.max(1, Math.min(30, Number(limit) || 8))
  const fallbackN = Math.max(1, Math.min(30, Number(fallbackLimit) || 5))
  const keywords = extractMemoryKeywords(query)
  const dbc = db()
  if (!keywords.length) return recentMemories(dbc, fallbackN)
  const rows = searchByKeywords(dbc, keywords, n)
  return rows.length ? rows : recentMemories(dbc, fallbackN)
}

export function touchMemories(ids) {
  const list = (ids || []).map(Number).filter((x) => x > 0)
  if (!list.length) return
  const st = db().prepare('UPDATE memories SET last_used_at = ? WHERE id = ?')
  const now = Date.now()
  for (const id of list) st.run(now, id)
}

function clip(text, chars) {
  const t = String(text || '')
  return t.length > chars ? t.slice(0, chars) + '…' : t
}

function fitRelatedMemories(hits, lineBudget) {
  if (!hits.length || lineBudget <= 0) return { lines: [], hits: [] }
  const maxCount = Math.min(8, hits.length)
  for (let count = maxCount; count >= 1; count--) {
    const perLine = Math.floor((lineBudget - (count - 1)) / count)
    if (perLine < 30) continue
    const lines = []
    for (let i = 0; i < count; i++) {
      const hit = hits[i]
      const tags = hit.tags ? `（${hit.tags}）` : ''
      const textBudget = Math.max(8, perLine - 2 - tags.length)
      let line = `- ${clip(hit.text, textBudget)}${tags}`
      if (line.length > perLine) line = line.slice(0, perLine - 1) + '…'
      lines.push(line)
    }
    return { lines, hits: hits.slice(0, count) }
  }
  return { lines: [], hits: [] }
}

/** 常驻核心块 + 与当前消息相关的记忆；没有命中时取最近 5 条，总长度仍受 chars 限制。 */
export function buildMemoryContext(query, chars = 1200, { includeRelated = true } = {}) {
  const parts = []
  const profile = getCoreBlock('profile')
  const relationship = getCoreBlock('relationship')
  if (profile) parts.push('【用户】' + clip(profile, 300))
  if (relationship) parts.push('【关系】' + clip(relationship, 250))
  let out = ''
  for (const p of parts) {
    if ((out + '\n' + p).length > chars) break
    out += (out ? '\n' : '') + p
  }
  if (includeRelated) {
    const hits = retrieveMemories(query, 8, 5)
    if (hits.length) {
      const header = '【相关记忆】'
      const prefix = (out ? '\n' : '') + header + '\n'
      const fitted = fitRelatedMemories(hits, chars - out.length - prefix.length)
      if (fitted.lines.length) {
        out += prefix + fitted.lines.join('\n')
        touchMemories(fitted.hits.map((m) => m.id))
      }
    }
  }
  return out
}

/** 点击/拖拽桌宠不再写长期记忆；启动时清掉历史遗留的互动事件。 */
export function deleteInteractionMemories() {
  const info = db().prepare("DELETE FROM memories WHERE source = 'interaction'").run()
  return Number(info.changes) || 0
}

function compactSticker(sticker) {
  if (!sticker || typeof sticker !== 'object') return ''
  const url = String(sticker.url || '')
  if (!url) return ''
  return JSON.stringify({
    id: String(sticker.id || ''),
    pack: String(sticker.pack || ''),
    label: String(sticker.label || ''),
    url
  })
}

function compactRefList(list, fields) {
  const out = []
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== 'object') continue
    const clean = {}
    for (const [key, max] of fields) {
      const raw = item[key]
      if (raw == null || raw === '') continue
      clean[key] = typeof raw === 'number' ? raw : String(raw).slice(0, max)
    }
    if (Object.keys(clean).length) out.push(clean)
    if (out.length >= 50) break
  }
  return JSON.stringify(out)
}

function compactAudio(audio) {
  if (!audio || typeof audio !== 'object') return ''
  const id = String(audio.id || '').slice(0, 80)
  const mime = String(audio.mime || '').slice(0, 40)
  const durationMs = Number(audio.durationMs)
  if (!id || mime !== 'audio/wav' || !Number.isFinite(durationMs) || durationMs <= 0) return ''
  return JSON.stringify({ id, mime, durationMs: Math.round(durationMs) })
}

export function addChatMessage(
  sessionId,
  role,
  content,
  sticker = null,
  refs = null,
  source = 'chat',
  audio = null
) {
  const t = String(content || '').trim()
  const stickerText = compactSticker(sticker)
  const audioText = compactAudio(audio)
  if (!t && !stickerText && !audioText) return null
  const sourceText = String(source || 'chat').trim().slice(0, 40) || 'chat'
  const knowledgeRefs = compactRefList(refs && refs.knowledgeRefs, [
    ['docId', 120],
    ['title', 300],
    ['version', 0],
    ['folderId', 120],
    ['folderPath', 500],
    ['entityId', 120],
    ['entityName', 200],
    ['scope', 40],
    ['source', 40],
    ['sourceUrl', 2000]
  ])
  const webRefs = compactRefList(refs && refs.webRefs, [
    ['title', 300],
    ['url', 2000],
    ['snippet', 600],
    ['summary', 600],
    ['publishedAt', 80]
  ])
  const info = db()
    .prepare(
      'INSERT INTO chat_messages(session_id, role, content, sticker, knowledge_refs, web_refs, source, audio, created_at) VALUES(?,?,?,?,?,?,?,?,?)'
    )
    .run(
      String(sessionId),
      String(role),
      t.slice(0, 8000),
      stickerText,
      knowledgeRefs,
      webRefs,
      sourceText,
      audioText,
      Date.now()
    )
  return Number(info.lastInsertRowid) || null
}

/** 表情包选择在回复后异步完成，补写到最后一条助手消息上。 */
export function updateChatMessageSticker(messageId, sticker) {
  const id = Number(messageId)
  if (!id) return false
  const stickerText = compactSticker(sticker)
  if (!stickerText) return false
  try {
    const info = db().prepare('UPDATE chat_messages SET sticker = ? WHERE id = ?').run(stickerText, id)
    return Number(info.changes) > 0
  } catch {
    return false
  }
}

function parseChatMessageRow(r) {
  let sticker = null
  let knowledgeRefs = []
  let webRefs = []
  let audio = null
  try {
    if (r.sticker) sticker = JSON.parse(r.sticker)
  } catch {}
  try {
    if (r.knowledge_refs) knowledgeRefs = JSON.parse(r.knowledge_refs)
  } catch {}
  try {
    if (r.web_refs) webRefs = JSON.parse(r.web_refs)
  } catch {}
  try {
    if (r.audio) audio = JSON.parse(r.audio)
  } catch {}
  return {
    id: Number(r.id),
    role: String(r.role),
    content: String(r.content || ''),
    source: String(r.source || 'chat'),
    audio: audio || null,
    createdAt: Number(r.created_at),
    sticker,
    knowledgeRefs: Array.isArray(knowledgeRefs) ? knowledgeRefs : [],
    webRefs: Array.isArray(webRefs) ? webRefs : []
  }
}

/** 控制台重新打开聊天页时恢复最近几条消息（按时间正序返回）。 */
export function recentChatMessages(limit = 20) {
  const n = Math.max(1, Math.min(50, Number(limit) || 20))
  const rows = db()
    .prepare(
      'SELECT id, role, content, sticker, knowledge_refs, web_refs, source, audio, created_at FROM chat_messages ORDER BY id DESC LIMIT ?'
    )
    .all(n)
  return rows.reverse().map(parseChatMessageRow)
}

function escapeLike(text) {
  return String(text).replace(/[\\%_]/g, (ch) => '\\' + ch)
}

/**
 * 聊天记录面板分页：按 id 倒序返回（最新在上），传 beforeId 取更早一批；
 * query 会搜索全部本地聊天内容（含语音转写），不限于当前已加载的页面。
 */
export function chatHistoryPage(options = {}) {
  const limit = Math.max(1, Math.min(100, Number(options.limit) || 30))
  const beforeId = Math.max(0, Number(options.beforeId) || 0)
  const query = String(options.query || '').trim().slice(0, 100)
  const where = []
  const params = []
  if (beforeId > 0) {
    where.push('id < ?')
    params.push(beforeId)
  }
  if (query) {
    const like = '%' + escapeLike(query) + '%'
    where.push("(content LIKE ? ESCAPE '\\' OR sticker LIKE ? ESCAPE '\\')")
    params.push(like, like)
  }
  const sql =
    'SELECT id, role, content, sticker, knowledge_refs, web_refs, source, audio, created_at FROM chat_messages' +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY id DESC LIMIT ?'
  const rows = db()
    .prepare(sql)
    .all(...params, limit + 1)
  const hasMore = rows.length > limit
  return {
    items: (hasMore ? rows.slice(0, limit) : rows).map(parseChatMessageRow),
    hasMore
  }
}

function localDate(ms) {
  const d = new Date(Number(ms) || Date.now())
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function listDaily(limit = 30) {
  const n = Math.max(1, Math.min(180, Number(limit) || 30))
  const rows = db().prepare('SELECT * FROM daily_summary ORDER BY date DESC LIMIT ?').all(n)
  const seen = new Set(rows.map((r) => r.date))
  const pending = []
  for (const date of datesWithData(Math.max(30, n)).filter((d) => !seen.has(d))) {
    pending.push({
      date,
      status: 'pending',
      content: '',
      attempts: 0,
      last_error: '',
      updated_at: 0
    })
  }
  return [...rows, ...pending].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, n)
}

export function getDaily(date) {
  return db().prepare('SELECT * FROM daily_summary WHERE date = ?').get(String(date)) || null
}

/** 最近一条已生成的日摘要，给聊天当上下文，避免模型不知道昨天聊过什么。 */
export function latestDailySummary() {
  try {
    return (
      db()
        .prepare("SELECT date, content FROM daily_summary WHERE status = 'done' AND content != '' ORDER BY date DESC LIMIT 1")
        .get() || null
    )
  } catch {
    return null
  }
}

export function saveDaily(date, status, content = '', error = '') {
  const now = Date.now()
  db()
    .prepare(
      `INSERT INTO daily_summary(date, status, content, attempts, last_error, updated_at) VALUES(?,?,?,0,?,?)
       ON CONFLICT(date) DO UPDATE SET status=excluded.status, content=excluded.content,
       attempts=daily_summary.attempts+1, last_error=excluded.last_error, updated_at=excluded.updated_at`
    )
    .run(String(date), String(status), String(content || ''), String(error || ''), now)
}

export function resetRunningDaily() {
  try {
    db().prepare("UPDATE daily_summary SET status='pending', last_error='上次生成中断' WHERE status='running'").run()
  } catch {}
}

export function datesWithData(days = 30) {
  const since = Date.now() - Math.max(1, Math.min(365, Number(days) || 30)) * 24 * 3600 * 1000
  const out = new Set()
  for (const row of db().prepare('SELECT created_at FROM chat_messages WHERE created_at >= ?').all(since)) {
    out.add(localDate(row.created_at))
  }
  for (const row of db().prepare('SELECT created_at FROM memories WHERE created_at >= ?').all(since)) {
    out.add(localDate(row.created_at))
  }
  return [...out].sort()
}

export function missingDailyDates(days = 30) {
  const today = localDate(Date.now())
  const dates = datesWithData(days).filter((d) => d < today)
  const out = []
  for (const date of dates) {
    const row = getDaily(date)
    if (!row || (row.status === 'failed' && Number(row.attempts) < 3) || row.status === 'pending') out.push(date)
  }
  return out.slice(0, 7)
}

export function getDailyMemoryMark(date) {
  return (
    db().prepare('SELECT last_message_id, updated_at FROM memory_daily WHERE date = ?').get(String(date)) || null
  )
}

export function setDailyMemoryMark(date, lastMessageId) {
  const now = Date.now()
  db()
    .prepare(
      `INSERT INTO memory_daily(date, last_message_id, updated_at) VALUES(?,?,?)
       ON CONFLICT(date) DO UPDATE SET
       last_message_id = MAX(memory_daily.last_message_id, excluded.last_message_id),
       updated_at = excluded.updated_at`
    )
    .run(String(date), Math.max(0, Number(lastMessageId) || 0), now)
}

/** 重新整理某一天时，只替换程序按天提取的记忆；手动记忆和其他日期不动。 */
export function deleteDailyMemoriesForDate(date) {
  const d = String(date || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return 0
  const start = new Date(`${d}T00:00:00`).getTime()
  const end = new Date(`${d}T23:59:59.999`).getTime()
  const info = db()
    .prepare("DELETE FROM memories WHERE source = 'daily' AND created_at >= ? AND created_at < ?")
    .run(start, end)
  return Number(info.changes) || 0
}

/** 最近还在用、日摘要也已生成的日期，给启动补整理用。 */
export function dailyMemoryBackfillDates(days = 7) {
  const today = localDate(Date.now())
  return datesWithData(days).filter((date) => {
    if (date >= today) return false
    const row = getDaily(date)
    return row && (row.status === 'done' || row.status === 'empty')
  })
}

export function todayMessages(date) {
  return db()
    .prepare(
      'SELECT id, role, content, source, created_at FROM chat_messages WHERE created_at >= ? AND created_at < ? ORDER BY id'
    )
    .all(new Date(`${date}T00:00:00`).getTime(), new Date(`${date}T23:59:59.999`).getTime())
}

/**
 * 最近一次用户回应（发消息、点击、拖动）之后，桌宠连续发出的主动消息条数。
 * 主动消息记录在 chat_messages 且 source = 'monologue'。
 */
export function countUnansweredProactiveMessages() {
  const lastUser = db()
    .prepare("SELECT COALESCE(MAX(id), 0) AS id FROM chat_messages WHERE role = 'user'")
    .get()
  const lastUserId = Number(lastUser && lastUser.id) || 0
  const row = db()
    .prepare(
      "SELECT COUNT(*) AS count FROM chat_messages WHERE role = 'assistant' AND source = 'monologue' AND id > ?"
    )
    .get(lastUserId)
  return Number(row && row.count) || 0
}

export function dateMemories(date) {
  return db()
    .prepare('SELECT kind, text, source FROM memories WHERE created_at >= ? AND created_at < ? ORDER BY id')
    .all(new Date(`${date}T00:00:00`).getTime(), new Date(`${date}T23:59:59.999`).getTime())
}

export function addProfile(text, tags = '') {
  return addMemory({ kind: 'profile', text, tags, importance: 0.8, source: 'manual' })
}

export function addEpisode(text, tags = '') {
  return addMemory({ kind: 'episode', text, tags, importance: 0.8, source: 'manual' })
}
