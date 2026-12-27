import type { DatabaseSync } from 'node:sqlite'
import type {
  FolderInfo,
  FolderSearchHit,
  KnowledgeEntity,
  KnowledgeKind,
  KnowledgeScope,
  KnowledgeSource,
  SearchChunkHit,
  SearchHit,
  SearchOptions,
  SearchResponse
} from './types.js'
import { GENERAL_ENTITY_ID, GENERAL_ENTITY_NAME } from './types.js'
import { BASIC_KNOWLEDGE_FOLDER_NAME } from './basic-knowledge.js'
import { DEFAULT_SEARCH_SCORING, type SearchScoringConfig } from './search-scoring.js'

export interface QueryTerms {
  fts: string[]
  like: string[]
  all: string[]
}

const STOP_WORDS = [
  '应该怎么',
  '该怎么',
  '怎么办',
  '怎么样',
  '怎么',
  '如何',
  '怎样',
  '请问',
  '一下',
  '能不能',
  '能否',
  '我想',
  '我要',
  '帮我',
  '帮忙',
  '麻烦'
]

const DEFAULT_RESULT_LIMIT_MAX = 500

function charLength(text: string): number {
  return Array.from(text).length
}

function norm(text: string): string {
  return String(text || '').toLowerCase()
}

function normalizeFolderKey(value: string): string {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '')
}

function uniquePush(list: string[], seen: Set<string>, value: string): void {
  const v = value.trim()
  if (!v) return
  const key = v.toLowerCase()
  if (seen.has(key)) return
  seen.add(key)
  list.push(v)
}

/** 查询分词：没有中文分词器，用问题词切分 + trigram；两字短词走 LIKE 兜底。 */
export function extractQueryTerms(query: string, entities: KnowledgeEntity[] = []): QueryTerms {
  const original = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 500)
  const fts: string[] = []
  const like: string[] = []
  const seenFts = new Set<string>()
  const seenLike = new Set<string>()
  const segment = (input: string, allowShort = true) => {
    let text = input.normalize('NFKC')
    for (const word of STOP_WORDS) text = text.split(word).join(' ')
    const runs = text.match(/\p{Script=Han}+|\p{Script=Hiragana}+|\p{Script=Katakana}+|\p{Script=Hangul}+|[A-Za-z0-9_]+/gu) || []
    let added = false
    for (const run of runs) {
      const len = charLength(run)
      const isCjk = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u.test(run)
      if (isCjk) {
        if (len <= 2) {
          if (len >= 2 || allowShort) {
            uniquePush(like, seenLike, run)
            added = true
          }
        } else {
          for (let i = 0; i + 3 <= run.length; i++) {
            uniquePush(fts, seenFts, run.slice(i, i + 3))
            added = true
          }
        }
      } else if (len >= 3) {
        uniquePush(fts, seenFts, run)
        added = true
      } else if (len >= 2 || allowShort) {
        uniquePush(like, seenLike, run)
        added = true
      }
    }
    return added
  }
  const added = segment(original, true)
  if (!added) segment(original, true)
  // 实体名/别名也作为检索词，解决“微信怎么发消息”这类问题词切开后丢了实体名。
  const lowered = norm(original)
  for (const entity of entities) {
    const names = [entity.name, entity.id, ...(entity.aliases || [])]
    for (const name of names) {
      const n = String(name || '').trim()
      if (charLength(n) < 2) continue
      if (!lowered.includes(norm(n))) continue
      if (charLength(n) >= 3) uniquePush(fts, seenFts, n)
      else uniquePush(like, seenLike, n)
    }
  }
  return {
    fts: fts.slice(0, 32),
    like: like.slice(0, 16),
    all: [...fts, ...like]
  }
}

function ftsExpression(terms: string[]): string {
  return terms
    .filter(Boolean)
    .map((term) => `"${term.replace(/"/g, '""')}"`)
    .join(' OR ')
}

function likePattern(term: string): string {
  return '%' + term.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_') + '%'
}

interface ActiveRow {
  chunk_id: number
  doc_id: string
  version: number
  chunk_kind: string
  heading: string
  step_no: number | null
  text: string
  entity_text: string
  title: string
  aliases_json: string
  kind: KnowledgeKind
  entity_id: string
  scope: KnowledgeScope
  source: KnowledgeSource
  source_url: string | null
  updated_at: string
  folder_id: string | null
  rank?: number
}

interface Candidate {
  row: ActiveRow
  ftsScore: number
  fts: boolean
  like: boolean
  folder: boolean
  vector: boolean
  vectorScore: number
}

export interface SearchContext {
  db: DatabaseSync
  entities: KnowledgeEntity[]
  log?: (message: string) => void
  scoring?: SearchScoringConfig
}

function scoringOf(ctx: SearchContext): SearchScoringConfig {
  return ctx.scoring || DEFAULT_SEARCH_SCORING
}

interface FolderRecord {
  id: string
  name: string
  parentId: string | null
  aliases: string[]
  entityId: string | null
  entityName?: string
  isSystem: boolean
  path: string
  createdAt: string
  updatedAt: string
}

interface FolderIndex {
  records: Map<string, FolderRecord>
  order: FolderRecord[]
  children: Map<string, string[]>
}

function parseStringList(raw: unknown): string[] {
  try {
    const value = JSON.parse(String(raw || '[]'))
    return Array.isArray(value) ? value.map((x) => String(x)) : []
  } catch {
    return []
  }
}

function loadFolderIndex(ctx: SearchContext): FolderIndex {
  const rows = ctx.db
    .prepare(
      'SELECT id, name, parent_id, aliases_json, entity_id, created_at, updated_at FROM folders'
    )
    .all() as unknown as Array<{
    id: string
    name: string
    parent_id: string | null
    aliases_json: string
    entity_id: string | null
    created_at: string
    updated_at: string
  }>
  const entityNames = new Map(ctx.entities.map((e) => [e.id, e.name]))
  const records = new Map<string, FolderRecord>()
  for (const row of rows) {
    const entityId = row.entity_id || null
    records.set(row.id, {
      id: row.id,
      name: row.name,
      parentId: row.parent_id || null,
      aliases: parseStringList(row.aliases_json),
      entityId,
      ...(entityId ? { entityName: entityId === GENERAL_ENTITY_ID ? GENERAL_ENTITY_NAME : entityNames.get(entityId) || entityId } : {}),
      isSystem:
        !row.parent_id && row.name.trim().toLowerCase() === BASIC_KNOWLEDGE_FOLDER_NAME.toLowerCase(),
      path: '',
      createdAt: row.created_at,
      updatedAt: row.updated_at
    })
  }
  const pathFor = (id: string, seen = new Set<string>()): string => {
    if (!id || seen.has(id)) return ''
    seen.add(id)
    const record = records.get(id)
    if (!record) return ''
    const parent = record.parentId ? pathFor(record.parentId, seen) : ''
    return parent ? `${parent} / ${record.name}` : record.name
  }
  for (const record of records.values()) record.path = pathFor(record.id)
  const children = new Map<string, string[]>()
  for (const record of records.values()) {
    if (!record.parentId) continue
    const list = children.get(record.parentId) || []
    list.push(record.id)
    children.set(record.parentId, list)
  }
  return { records, order: [...records.values()].sort((a, b) => a.path.localeCompare(b.path, 'zh-CN')), children }
}

export function buildScopeIds(
  entityIds: string[],
  entities: KnowledgeEntity[],
  includeHosts: boolean,
  includeGeneral: boolean
): string[] {
  const map = new Map(entities.map((e) => [e.id, e]))
  const out: string[] = []
  const seen = new Set<string>()
  const add = (id: string) => {
    const s = String(id || '').trim()
    if (!s || seen.has(s)) return
    seen.add(s)
    out.push(s)
  }
  for (const raw of entityIds) {
    const id = String(raw || '').trim()
    if (!id) continue
    add(id)
    if (id === GENERAL_ENTITY_ID || !includeHosts) continue
    const queue = [id]
    while (queue.length) {
      const cur = queue.shift()!
      const entity = map.get(cur)
      for (const host of entity?.hosts || []) {
        if (!seen.has(host)) {
          add(host)
          queue.push(host)
        }
      }
    }
  }
  if (includeGeneral) add(GENERAL_ENTITY_ID)
  if (!entityIds.length) return []
  return out
}

function buildFilters(
  ctx: SearchContext,
  options: SearchOptions
): { sql: string; params: Array<string | number> } {
  const where: string[] = []
  const params: Array<string | number> = []
  if (options.kind) {
    where.push('d.kind = ?')
    params.push(options.kind)
  }
  if (options.scope) {
    where.push('v.scope = ?')
    params.push(options.scope)
  }
  const scopeIds =
    options.entityIds?.length || options.entityId
      ? buildScopeIds(
          options.entityIds?.length ? options.entityIds : options.entityId ? [options.entityId] : [],
          ctx.entities,
          options.includeHosts !== false,
          options.includeGeneral !== false
        )
      : []
  if (scopeIds.length) {
    where.push(`v.entity_id IN (${scopeIds.map(() => '?').join(',')})`)
    params.push(...scopeIds)
  } else if (options.entityId === GENERAL_ENTITY_ID) {
    where.push('v.entity_id = ?')
    params.push(GENERAL_ENTITY_ID)
  }
  return { sql: where.length ? `AND ${where.join(' AND ')}` : '', params }
}

function folderPathOf(index: FolderIndex, folderId: string | null): string {
  if (!folderId) return ''
  return index.records.get(folderId)?.path || ''
}

function folderSubtreeIds(index: FolderIndex, folderIds: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const queue = [...folderIds]
  while (queue.length) {
    const id = queue.shift()!
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    for (const child of index.children.get(id) || []) queue.push(child)
  }
  return out
}

function matchFolders(query: string, index: FolderIndex): FolderSearchHit[] {
  const qKey = normalizeFolderKey(query)
  if (!qKey) return []
  const out: FolderSearchHit[] = []
  for (const record of index.order) {
    const tokens: Array<{ value: string; weight: number }> = [
      { value: record.name, weight: 12 },
      ...record.aliases.map((alias) => ({ value: alias, weight: 10 })),
      { value: record.path, weight: 6 }
    ]
    let score = 0
    for (const token of tokens) {
      const key = normalizeFolderKey(token.value)
      if (!key) continue
      if (key === qKey) {
        score = Math.max(score, token.weight + 6)
      } else if (qKey.includes(key) && key.length >= 2) {
        score = Math.max(score, token.weight + Math.min(6, key.length))
      } else if (key.includes(qKey) && qKey.length >= 2) {
        score = Math.max(score, token.weight + Math.min(4, qKey.length))
      }
    }
    if (!score) continue
    const info: FolderInfo = {
      id: record.id,
      name: record.name,
      parentId: record.parentId,
      aliases: record.aliases,
      entityId: record.entityId,
      ...(record.entityName ? { entityName: record.entityName } : {}),
      isSystem: record.isSystem,
      path: record.path,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt
    }
    out.push({ ...info, score, channels: ['folder'] })
  }
  return out.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path, 'zh-CN'))
}

function folderDocs(ctx: SearchContext, folderIds: string[]): string[] {
  if (!folderIds.length) return []
  const placeholders = folderIds.map(() => '?').join(',')
  const rows = ctx.db
    .prepare(`SELECT id FROM documents WHERE folder_id IN (${placeholders})`)
    .all(...folderIds) as unknown as Array<{ id: string }>
  return rows.map((row) => row.id)
}

function addCandidate(map: Map<number, Candidate>, row: ActiveRow, init: Partial<Candidate> = {}): Candidate {
  let candidate = map.get(row.chunk_id)
  if (!candidate) {
    candidate = {
      row,
      ftsScore: 0,
      fts: false,
      like: false,
      folder: false,
      vector: false,
      vectorScore: 0,
      ...init
    }
    map.set(row.chunk_id, candidate)
  } else {
    if (init.fts) candidate.fts = true
    if (init.like) candidate.like = true
    if (init.folder) candidate.folder = true
    if (init.vector) candidate.vector = true
    if (init.ftsScore != null) candidate.ftsScore = Math.max(candidate.ftsScore, init.ftsScore)
    if (init.vectorScore != null) candidate.vectorScore = Math.max(candidate.vectorScore, init.vectorScore)
  }
  return candidate
}

function queryCandidates(
  ctx: SearchContext,
  terms: QueryTerms,
  options: SearchOptions,
  useFts: boolean
): Map<number, Candidate> {
  const scoring = scoringOf(ctx)
  const { sql: filterSql, params: filterParams } = buildFilters(ctx, options)
  const join =
    'JOIN documents d ON d.id = c.doc_id AND d.current_version = c.version ' +
    'JOIN document_versions v ON v.doc_id = c.doc_id AND v.version = c.version'
  const map = new Map<number, Candidate>()
  let ftsError: unknown = null
  const limitSql = options.exhaustive ? '' : ` LIMIT ${scoring.candidateLimit}`
  if (useFts && terms.fts.length) {
    const match = ftsExpression(terms.fts)
    const weights = scoring.bm25FieldWeights
    const sql =
      `SELECT c.id AS chunk_id, c.doc_id, c.version, c.chunk_kind, c.heading, c.step_no, c.text, c.entity_text,` +
      ` v.title, v.aliases_json, d.kind, v.entity_id, v.scope, v.source, v.source_url, v.updated_at, d.folder_id,` +
      ` bm25(chunks_fts, ?, ?, ?, ?, ?) AS rank` +
      ` FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid` +
      ` ${join}` +
      ` WHERE chunks_fts MATCH ? ${filterSql} ORDER BY rank ASC, c.id ASC${limitSql}`
    try {
      const rows = ctx.db
        .prepare(sql)
        .all(
          weights.title,
          weights.aliases,
          weights.entity,
          weights.heading,
          weights.text,
          match,
          ...filterParams
        ) as unknown as ActiveRow[]
      for (const row of rows) {
        const rank = Number(row.rank) || 0
        addCandidate(map, row, { fts: true, ftsScore: Math.max(0, -rank) })
      }
    } catch (e) {
      ftsError = e
      ctx.log?.(`kb search fts failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const likeTerms = useFts ? terms.like : [...terms.like, ...terms.fts]
  const likeFields = ['v.title', 'v.aliases_json', 'c.entity_text', 'c.heading', 'c.text']
  const likeWhere = likeFields.map((field) => `${field} LIKE ? ESCAPE '\\'`).join(' OR ')
  const likeOrder = likeFields.map((field) => `(${field} LIKE ? ESCAPE '\\') DESC`).join(', ')
  for (const term of likeTerms) {
    const sql =
      `SELECT c.id AS chunk_id, c.doc_id, c.version, c.chunk_kind, c.heading, c.step_no, c.text, c.entity_text,` +
      ` v.title, v.aliases_json, d.kind, v.entity_id, v.scope, v.source, v.source_url, v.updated_at, d.folder_id` +
      ` FROM chunks c ${join}` +
      ` WHERE (${likeWhere}) ${filterSql}` +
      ` ORDER BY ${likeOrder}, c.id ASC${limitSql}`
    const pattern = likePattern(term)
    try {
      const rows = ctx.db
        .prepare(sql)
        .all(
          pattern,
          pattern,
          pattern,
          pattern,
          pattern,
          ...filterParams,
          pattern,
          pattern,
          pattern,
          pattern,
          pattern
        ) as unknown as ActiveRow[]
      for (const row of rows) addCandidate(map, row, { like: true })
    } catch (e) {
      ctx.log?.(`kb search like failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  if (ftsError && !map.size) {
    return queryCandidates(ctx, terms, options, false)
  }
  return map
}

function queryFolderCandidates(
  ctx: SearchContext,
  folderIds: string[],
  options: SearchOptions
): Map<number, Candidate> {
  const scoring = scoringOf(ctx)
  const map = new Map<number, Candidate>()
  if (!folderIds.length) return map
  const { sql: filterSql, params: filterParams } = buildFilters(ctx, options)
  const placeholders = folderIds.map(() => '?').join(',')
  const limitSql = options.exhaustive ? '' : ` LIMIT ${scoring.candidateLimit * 2}`
  const sql =
    `SELECT c.id AS chunk_id, c.doc_id, c.version, c.chunk_kind, c.heading, c.step_no, c.text, c.entity_text,` +
    ` v.title, v.aliases_json, d.kind, v.entity_id, v.scope, v.source, v.source_url, v.updated_at, d.folder_id` +
    ` FROM chunks c JOIN documents d ON d.id = c.doc_id AND d.current_version = c.version` +
    ` JOIN document_versions v ON v.doc_id = c.doc_id AND v.version = c.version` +
    ` WHERE d.folder_id IN (${placeholders}) ${filterSql}` +
    ` ORDER BY d.updated_at DESC, c.id ASC${limitSql}`
  try {
    const rows = ctx.db
      .prepare(sql)
      .all(...folderIds, ...filterParams) as unknown as ActiveRow[]
    for (const row of rows) addCandidate(map, row, { folder: true })
  } catch (e) {
    ctx.log?.(`kb search folder failed: ${e instanceof Error ? e.message : String(e)}`)
  }
  return map
}

function vectorFromBlob(value: unknown): Float32Array | null {
  if (!value) return null
  let bytes: Uint8Array
  if (value instanceof Uint8Array) bytes = value
  else if (Buffer.isBuffer(value)) bytes = value
  else if (Array.isArray(value)) return Float32Array.from(value.map((x) => Number(x) || 0))
  else if (typeof value === 'string') return Float32Array.from(JSON.parse(value))
  else return null
  const length = Math.floor(bytes.byteLength / 4)
  if (!length) return null
  const copy = Buffer.from(bytes)
  const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength)
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) out[i] = view.getFloat32(i * 4, true)
  return out
}

function normalizedVector(values: number[] | Float32Array): Float32Array {
  const out = new Float32Array(values.length)
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    const v = Number(values[i]) || 0
    out[i] = v
    sum += v * v
  }
  if (sum <= 0) return out
  const scale = 1 / Math.sqrt(sum)
  for (let i = 0; i < out.length; i++) out[i] *= scale
  return out
}

function dotProduct(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i]
  return sum
}

function queryVectorCandidates(
  ctx: SearchContext,
  options: SearchOptions
): Map<number, Candidate> {
  const scoring = scoringOf(ctx)
  const map = new Map<number, Candidate>()
  const vector = options.vector
  if (!vector || !Array.isArray(vector.vector) || !vector.vector.length) return map
  const queryVector = normalizedVector(vector.vector)
  const minSimilarity = Number.isFinite(Number(vector.minSimilarity))
    ? Number(vector.minSimilarity)
    : scoring.vectorMinSimilarity
  const { sql: filterSql, params: filterParams } = buildFilters(ctx, options)
  const sql =
    `SELECT c.id AS chunk_id, c.doc_id, c.version, c.chunk_kind, c.heading, c.step_no, c.text, c.entity_text,` +
    ` v.title, v.aliases_json, d.kind, v.entity_id, v.scope, v.source, v.source_url, v.updated_at, d.folder_id,` +
    ` cv.vector, cv.dim` +
    ` FROM chunk_vectors cv` +
    ` JOIN chunks c ON c.id = cv.chunk_id AND c.doc_id = cv.doc_id AND c.version = cv.version` +
    ` JOIN documents d ON d.id = c.doc_id AND d.current_version = c.version` +
    ` JOIN document_versions v ON v.doc_id = c.doc_id AND v.version = c.version` +
    ` WHERE cv.model_key = ? AND cv.index_version = ? ${filterSql}`
  try {
    const rows = ctx.db.prepare(sql).iterate(
      vector.modelKey,
      vector.indexVersion,
      ...filterParams
    ) as unknown as Iterable<ActiveRow & { vector: unknown; dim: number }>
    const ranked: Array<{ row: ActiveRow; similarity: number }> = []
    for (const fullRow of rows) {
      const row = fullRow as unknown as ActiveRow & { vector: unknown; dim: number }
      const stored = vectorFromBlob(row.vector)
      if (!stored || stored.length !== queryVector.length) continue
      const similarity = dotProduct(queryVector, stored)
      if (similarity < minSimilarity) continue
      const { vector: _vector, dim: _dim, ...metadata } = row
      ranked.push({ row: metadata as ActiveRow, similarity })
    }
    ranked.sort(
      (a, b) => b.similarity - a.similarity || a.row.chunk_id - b.row.chunk_id
    )
    const vectorLimit = options.exhaustive ? ranked.length : scoring.vectorCandidateLimit
    for (const item of ranked.slice(0, vectorLimit)) {
      addCandidate(map, item.row, { vector: true, vectorScore: item.similarity })
    }
  } catch (e) {
    ctx.log?.(`kb search vector failed: ${e instanceof Error ? e.message : String(e)}`)
  }
  return map
}

function mergeCandidates(target: Map<number, Candidate>, source: Map<number, Candidate>): void {
  for (const [id, candidate] of source) {
    const current = target.get(id)
    if (!current) {
      target.set(id, candidate)
      continue
    }
    if (candidate.fts) current.fts = true
    if (candidate.like) current.like = true
    if (candidate.folder) current.folder = true
    if (candidate.vector) current.vector = true
    current.ftsScore = Math.max(current.ftsScore, candidate.ftsScore)
    current.vectorScore = Math.max(current.vectorScore, candidate.vectorScore)
  }
}

function includesTerm(fields: string, term: string): boolean {
  return fields.includes(norm(term))
}

function scoreCandidate(
  candidate: Candidate,
  terms: QueryTerms,
  query: string,
  options: SearchOptions,
  folderBoostDocIds: Set<string>,
  scoring: SearchScoringConfig
): { score: number; matchedTerms: string[]; folder: boolean } {
  const { row } = candidate
  const title = norm(row.title)
  const aliases = norm(row.aliases_json)
  const entity = norm(row.entity_text)
  const heading = norm(row.heading)
  const text = norm(row.text)
  const all = [title, aliases, entity, heading, text].join('\n')
  let score = candidate.ftsScore * scoring.ftsScoreWeight
  let likeScore = 0
  const matched: string[] = []
  for (const term of terms.fts) {
    if (includesTerm(all, term)) matched.push(term)
  }
  for (const term of terms.like) {
    const t = norm(term)
    let termScore = 0
    if (title.includes(t)) termScore += scoring.likeFieldWeights.title
    if (aliases.includes(t)) termScore += scoring.likeFieldWeights.aliases
    if (entity.includes(t)) termScore += scoring.likeFieldWeights.entity
    if (heading.includes(t)) termScore += scoring.likeFieldWeights.heading
    if (text.includes(t)) termScore += scoring.likeFieldWeights.text
    if (termScore) {
      likeScore += termScore
      matched.push(term)
    }
  }
  score += likeScore
  const total = terms.all.length || 1
  score += (new Set(matched).size / total) * scoring.queryCoverageWeight
  const q = norm(query)
  if (q && title.includes(q)) score += scoring.exactTitleMatchBonus
  const folder = candidate.folder || folderBoostDocIds.has(row.doc_id)
  if (folder) score += scoring.folderBoost
  if (candidate.vector) {
    score +=
      candidate.vectorScore * (Number(options.vector?.weight) || scoring.vectorWeight)
  }
  return { score, matchedTerms: [...new Set(matched)], folder }
}

function clipSnippet(text: string, terms: string[], max = 240): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  const lower = clean.toLowerCase()
  let pos = -1
  for (const term of [...terms].sort((a, b) => b.length - a.length)) {
    if (!term) continue
    const i = lower.indexOf(term.toLowerCase())
    if (i >= 0 && (pos < 0 || i < pos)) pos = i
  }
  if (pos < 0) return clean.length > max ? clean.slice(0, max) + '…' : clean
  const start = Math.max(0, pos - 70)
  const end = Math.min(clean.length, start + max)
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`
}

function entityNameOf(id: string, map: Map<string, KnowledgeEntity>): string {
  if (id === GENERAL_ENTITY_ID) return GENERAL_ENTITY_NAME
  return map.get(id)?.name || id
}

function candidateChannels(candidate: Candidate, folder: boolean): string[] {
  return [candidate.fts ? 'fts' : '', candidate.like ? 'like' : '', folder ? 'folder' : '', candidate.vector ? 'vector' : ''].filter(Boolean)
}

/** 自动注入前判断是否有足够证据：词面/文件夹命中，或高分向量命中。 */
export function hasStrongRetrievalEvidence(
  hit: Pick<SearchHit, 'channels' | 'matchedTerms' | 'score'>,
  strongEvidenceScore = DEFAULT_SEARCH_SCORING.strongEvidenceScore
): boolean {
  const channels = Array.isArray(hit.channels) ? hit.channels : []
  if (channels.includes('fts') || channels.includes('folder')) return true
  const matched = new Set(Array.isArray(hit.matchedTerms) ? hit.matchedTerms : []).size
  if (matched >= 2) return true
  return Number(hit.score) >= strongEvidenceScore
}

/** 只检索当前版本；按文档去重。FTS5/LIKE、文件夹名/别名子树和可选向量在同一入口融合。 */
export function searchKnowledge(ctx: SearchContext, options: SearchOptions): SearchResponse {
  const query = String(options.query || '').trim()
  const terms = extractQueryTerms(query, ctx.entities)
  const scoring = scoringOf(ctx)
  const response: SearchResponse = {
    query,
    ftsTerms: terms.fts,
    likeTerms: terms.like,
    results: [],
    folders: []
  }
  const folderIndex = loadFolderIndex(ctx)
  const matchedFolders = options.includeFolders === false ? [] : matchFolders(query, folderIndex)
  response.folders = matchedFolders
  const folderIds = folderSubtreeIds(folderIndex, matchedFolders.map((folder) => folder.id))
  const folderBoostDocIds = new Set(folderDocs(ctx, folderIds))
  if (!query || (!terms.fts.length && !terms.like.length && !matchedFolders.length && !options.vector?.vector?.length)) {
    return response
  }
  const limit = Math.max(
    1,
    Math.min(DEFAULT_RESULT_LIMIT_MAX, Math.floor(Number(options.limit) || 5))
  )
  const scopeIds =
    options.entityIds?.length || options.entityId
      ? buildScopeIds(
          options.entityIds?.length ? options.entityIds : options.entityId ? [options.entityId] : [],
          ctx.entities,
          options.includeHosts !== false,
          options.includeGeneral !== false
        )
      : []
  const perScopeLimit = Math.max(0, Math.min(10, Math.floor(Number(options.perScopeLimit) || 0)))
  if (perScopeLimit > 0 && scopeIds.length) {
    const seen = new Set<string>()
    const ordered: SearchHit[] = []
    for (const scopeId of scopeIds) {
      const sub = searchKnowledge(ctx, {
        ...options,
        entityId: undefined,
        entityIds: [scopeId],
        includeHosts: false,
        includeGeneral: false,
        perScopeLimit: 0,
        limit: perScopeLimit
      })
      for (const hit of sub.results) {
        if (seen.has(hit.docId)) continue
        seen.add(hit.docId)
        ordered.push(hit)
      }
    }
    response.results = ordered.slice(0, limit)
    return response
  }
  const map = terms.fts.length || terms.like.length
    ? queryCandidates(ctx, terms, options, true)
    : new Map<number, Candidate>()
  if (options.includeFolders !== false && folderIds.length) {
    mergeCandidates(map, queryFolderCandidates(ctx, folderIds, options))
  }
  if (options.vector?.vector?.length) {
    mergeCandidates(map, queryVectorCandidates(ctx, options))
  }
  const candidates = [...map.values()]
  for (const candidate of candidates) {
    if (folderBoostDocIds.has(candidate.row.doc_id)) candidate.folder = true
  }
  const entityMap = new Map(ctx.entities.map((e) => [e.id, e]))
  const scored = candidates
    .map((candidate) => ({
      candidate,
      ...scoreCandidate(candidate, terms, query, options, folderBoostDocIds, scoring)
    }))
    .filter((x) => x.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        String(b.candidate.row.updated_at).localeCompare(String(a.candidate.row.updated_at)) ||
        a.candidate.row.chunk_id - b.candidate.row.chunk_id
    )
  const docs = new Map<
    string,
    {
      best: (typeof scored)[number] | null
      chunks: Array<{ candidate: Candidate; score: number; matchedTerms: string[]; folder: boolean }>
    }
  >()
  for (const item of scored) {
    const id = item.candidate.row.doc_id
    let entry = docs.get(id)
    if (!entry) {
      entry = { best: null, chunks: [] }
      docs.set(id, entry)
    }
    if (!entry.best || item.score > entry.best.score) entry.best = item
    if (entry.chunks.length < 5) entry.chunks.push(item)
  }
  const minScore = Number(options.minScore) || 0
  const results: SearchHit[] = [...docs.values()]
    .filter((entry) => entry.best)
    .map(({ best, chunks }) => {
      if (!best) throw new Error('search result missing')
      const r = best.candidate.row
      const channels = new Set<string>()
      for (const c of chunks) {
        for (const channel of candidateChannels(c.candidate, c.folder)) channels.add(channel)
      }
      const chunkHits: SearchChunkHit[] = chunks.map(({ candidate, score, matchedTerms, folder }) => ({
        chunkId: candidate.row.chunk_id,
        chunkKind: candidate.row.chunk_kind as SearchChunkHit['chunkKind'],
        heading: candidate.row.heading || '',
        stepNo: candidate.row.step_no == null ? null : Number(candidate.row.step_no),
        snippet: clipSnippet(candidate.row.text, terms.all),
        text: String(candidate.row.text || '').slice(0, 4000),
        score: Number(score.toFixed(3)),
        channels: candidateChannels(candidate, folder),
        matchedTerms
      }))
      const bestChunk = chunkHits[0]
      const snippet = bestChunk?.snippet || chunkHits.find((c) => c.snippet)?.snippet || ''
      return {
        docId: r.doc_id,
        title: r.title,
        kind: r.kind,
        entityId: r.entity_id,
        entityName: entityNameOf(r.entity_id, entityMap),
        scope: r.scope,
        folderId: r.folder_id || null,
        folderPath: folderPathOf(folderIndex, r.folder_id),
        version: Number(r.version),
        source: r.source,
        ...(r.source_url ? { sourceUrl: r.source_url } : {}),
        updatedAt: r.updated_at,
        score: Number(best.score.toFixed(3)),
        channels: [...channels],
        matchedTerms: best.matchedTerms,
        snippet,
        chunkKind: (r.chunk_kind as SearchChunkHit['chunkKind']) || 'note',
        heading: r.heading || '',
        stepNo: r.step_no == null ? null : Number(r.step_no),
        chunks: chunkHits
      }
    })
    .filter((hit) => hit.score >= minScore)
    .filter(
      (hit) =>
        !options.requireStrongEvidence ||
        hasStrongRetrievalEvidence(hit, scoring.strongEvidenceScore)
    )
    .sort(
      (a, b) =>
        b.score - a.score ||
        String(a.docId).localeCompare(String(b.docId)) ||
        String(a.title).localeCompare(String(b.title))
    )
    .slice(0, limit)
  response.results =
    typeof options.rerank === 'function' ? options.rerank(results.slice()).slice(0, limit) : results
  return response
}
