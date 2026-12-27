import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import {
  cleanLine,
  cleanStringList,
  chunkKnowledge,
  detectKind,
  extractProcedureFromBody,
  fallbackTitle,
  metaFromFrontmatter,
  normalizeSource,
  normalizeSources,
  normalizeSteps,
  renderProcedureBody,
  serializeKnowledgeFile,
  slugify,
  splitFrontmatter,
  stripFrontmatterKeys,
  titleFromFilename,
  type KnowledgeFileMeta
} from './markdown.js'
import {
  loadEntityCatalog,
  scopeForEntity,
  validateEntityId
} from './entities.js'
import { parseImportFile, MAX_IMPORT_BYTES, type ParsedImport } from './parsers.js'
import { searchKnowledge, buildScopeIds } from './search.js'
import {
  loadSearchScoringConfig,
  SEARCH_SCORING_FILE_NAME,
  type SearchScoringConfig
} from './search-scoring.js'
import {
  BASIC_KNOWLEDGE_DOCS,
  BASIC_KNOWLEDGE_FOLDER_NAME,
  BASIC_KNOWLEDGE_SEED_KEY
} from './basic-knowledge.js'
import {
  GENERAL_ENTITY_ID,
  GENERAL_ENTITY_NAME,
  KnowledgeError,
  type CreateDocumentInput,
  type DocumentDetail,
  type DocumentSummary,
  type EmbeddingProvider,
  type EmbeddingStatus,
  type FolderCreateInput,
  type FolderInfo,
  type FolderSearchHit,
  type FolderUpdateInput,
  type ImportFileConflict,
  type ImportChoices,
  type ImportResult,
  type IndexJobInfo,
  type IndexRebuildReport,
  type IndexStatus,
  type KnowledgeContent,
  type KnowledgeEntity,
  type KnowledgeKind,
  type KnowledgeListFilters,
  type KnowledgeScope,
  type KnowledgeSource,
  type OriginalFileInput,
  type ProcedureStep,
  type SearchOptions,
  type SearchProcedureDetail,
  type SearchResponse,
  type SourceReference,
  type UpdateDocumentInput,
  type VersionInfo
} from './types.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '..', '..')
const SCHEMA_VERSION = '6'
export const EMBEDDING_INDEX_VERSION = 1
export const ALLOWED_IMPORT_EXTS = new Set(['.md', '.markdown', '.txt', '.pdf', '.docx', '.xlsx', '.doc', '.xls'])
const MAX_ORIGINAL_NAME = 100

function normalizedMarkdown(value: unknown): string {
  return String(value || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

export interface KnowledgeServiceOptions {
  /** 知识库数据目录（data/knowledge），不是整个 data 目录。 */
  root: string
  projectRoot?: string
  entities?: KnowledgeEntity[]
  log?: (message: string) => void
  now?: () => Date
  /** 是否自动补建“基础知识”文件夹和初始文档；测试可关闭。 */
  seedBasicKnowledge?: boolean
}

interface DocRow {
  id: string
  kind: KnowledgeKind
  folder_id: string | null
  created_at: string
  updated_at: string
  current_version: number
}

interface FolderRow {
  id: string
  name: string
  parent_id: string | null
  aliases_json: string
  entity_id: string | null
  created_at: string
  updated_at: string
}

interface VersionRow {
  doc_id: string
  version: number
  title: string
  slug: string
  kind: KnowledgeKind
  entity_id: string
  scope: KnowledgeScope
  aliases_json: string
  tags_json: string
  source: KnowledgeSource
  source_url: string | null
  sources_json: string
  meta_json: string
  markdown: string
  content_hash: string
  created_at: string
  updated_at: string
  parse_status: 'ok' | 'failed'
  parse_error: string | null
  parse_warning: string | null
}

interface StepRow {
  doc_id: string
  version: number
  step_no: number
  action: string
  observation: string
  branch: string | null
  recovery: string | null
  note: string | null
}

interface JobRow {
  doc_id: string
  version: number
  status: IndexStatus
  stage: string
  error: string | null
  attempts: number
  updated_at: string
}

interface SummaryRow {
  id: string
  kind: KnowledgeKind
  folder_id: string | null
  current_version: number
  title: string
  slug: string
  entity_id: string
  scope: KnowledgeScope
  source: KnowledgeSource
  source_url: string | null
  aliases_json: string
  tags_json: string
  version_created_at: string
  version_updated_at: string
  doc_created_at: string
  doc_updated_at: string
  ij_status: IndexStatus | null
  ij_stage: string | null
  ij_error: string | null
  ij_attempts: number | null
  ij_updated_at: string | null
}

interface StoredMeta {
  applicability?: string
  goal?: string
  prerequisites?: string
  validation?: string
  pitfalls?: string
  shortcuts?: string
  uiAnchors?: string[]
  fetchedAt?: string
  extra?: Record<string, unknown>
}

interface PreparedContent {
  title: string
  kind: KnowledgeKind
  folderId: string | null
  entityId: string
  scope: KnowledgeScope
  aliases: string[]
  tags: string[]
  source: KnowledgeSource
  sourceUrl?: string
  sources?: SourceReference[]
  applicability?: string
  goal?: string
  prerequisites?: string
  validation?: string
  pitfalls?: string
  shortcuts?: string
  uiAnchors?: string[]
  steps?: ProcedureStep[]
  fetchedAt?: string
  body: string
  extra: Record<string, unknown>
  parseStatus: 'ok' | 'failed'
  parseError?: string
  parseWarning?: string
}

interface ExistingContent extends KnowledgeContent {
  extra: Record<string, unknown>
  parseStatus: 'ok' | 'failed'
  parseError?: string
  parseWarning?: string
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    const value = JSON.parse(String(raw || ''))
    return (value ?? fallback) as T
  } catch {
    return fallback
  }
}

function parseList(raw: string | null | undefined): string[] {
  const v = parseJson<unknown>(raw, [])
  return Array.isArray(v) ? v.map((x) => String(x)) : []
}

function parseStepsRows(rows: StepRow[]): ProcedureStep[] {
  return rows
    .slice()
    .sort((a, b) => Number(a.step_no) - Number(b.step_no))
    .map((r) => ({
      action: r.action || '',
      observation: r.observation || '',
      ...(r.branch ? { branch: r.branch } : {}),
      ...(r.recovery ? { recovery: r.recovery } : {}),
      ...(r.note ? { note: r.note } : {})
    }))
}

function hashText(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex')
}

function contentHash(content: {
  title: string
  kind: KnowledgeKind
  entityId: string
  aliases: string[]
  tags: string[]
  source: KnowledgeSource
  sourceUrl?: string
  sources?: SourceReference[]
  applicability?: string
  goal?: string
  prerequisites?: string
  validation?: string
  pitfalls?: string
  shortcuts?: string
  uiAnchors?: string[]
  steps?: ProcedureStep[]
  body: string
}): string {
  return hashText(
    JSON.stringify({
      title: content.title,
      kind: content.kind,
      entityId: content.entityId,
      aliases: content.aliases,
      tags: content.tags,
      source: content.source,
      sourceUrl: content.sourceUrl || '',
      sources: content.sources || [],
      applicability: content.applicability || '',
      goal: content.goal || '',
      prerequisites: content.prerequisites || '',
      validation: content.validation || '',
      pitfalls: content.pitfalls || '',
      shortcuts: content.shortcuts || '',
      uiAnchors: content.uiAnchors || [],
      steps: content.steps || [],
      body: content.body
    })
  )
}

function safeFilename(name: string): string {
  const base = path
    .basename(String(name || 'file'))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '')
    .trim()
  return (base || 'file').slice(0, MAX_ORIGINAL_NAME)
}

const EMBEDDING_BATCH_SIZE = 32

function normalizeEmbedding(values: number[] | Float32Array): Float32Array {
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

function embeddingToBlob(values: number[] | Float32Array): Uint8Array {
  const normalized = normalizeEmbedding(values)
  return new Uint8Array(normalized.buffer, normalized.byteOffset, normalized.byteLength)
}

function embeddingFromBlob(value: unknown): Float32Array | null {
  if (!value) return null
  let bytes: Uint8Array
  if (value instanceof Uint8Array) bytes = value
  else if (Array.isArray(value)) return normalizeEmbedding(value.map((x) => Number(x) || 0))
  else if (typeof value === 'string') return normalizeEmbedding(JSON.parse(value))
  else return null
  const length = Math.floor(bytes.byteLength / 4)
  if (!length) return null
  const copy = Buffer.from(bytes)
  const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength)
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) out[i] = view.getFloat32(i * 4, true)
  return out
}

export class KnowledgeService {
  readonly root: string
  private db: DatabaseSync
  private entities: KnowledgeEntity[]
  private projectRoot: string
  private log?: (message: string) => void
  private nowFn: () => Date
  private embeddingProvider: EmbeddingProvider | null = null
  private embeddingQueue: Promise<void> = Promise.resolve()
  private embeddingJobs = 0
  private embeddingAllQueued = false
  private embeddingPendingDocs = new Set<string>()
  private embeddingQueryError = ''
  private scoring: SearchScoringConfig
  private closed = false

  constructor(opts: KnowledgeServiceOptions) {
    this.root = path.resolve(opts.root)
    this.projectRoot = opts.projectRoot || DEFAULT_PROJECT_ROOT
    this.log = opts.log
    this.nowFn = opts.now || (() => new Date())
    fs.mkdirSync(this.root, { recursive: true })
    for (const dir of ['documents', 'original', 'assets', 'rebuild']) {
      fs.mkdirSync(path.join(this.root, dir), { recursive: true })
    }
    this.entities =
      opts.entities ||
      loadEntityCatalog(this.projectRoot).sort(
        (a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id)
      )
    this.scoring = loadSearchScoringConfig(
      path.join(this.root, SEARCH_SCORING_FILE_NAME),
      this.log
    )
    this.db = new DatabaseSync(path.join(this.root, 'knowledge.db'))
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA busy_timeout = 3000')
    this.createSchema()
    if (opts.seedBasicKnowledge !== false) this.ensureBasicKnowledge()
  }

  private now(): string {
    return this.nowFn().toISOString()
  }

  private createSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kb_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        folder_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        current_version INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        parent_id TEXT,
        aliases_json TEXT NOT NULL DEFAULT '[]',
        entity_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS document_versions (
        doc_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        title TEXT NOT NULL,
        slug TEXT NOT NULL,
        kind TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        aliases_json TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        source TEXT NOT NULL,
        source_url TEXT,
        sources_json TEXT NOT NULL,
        meta_json TEXT NOT NULL,
        markdown TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        parse_status TEXT NOT NULL,
        parse_error TEXT,
        parse_warning TEXT,
        PRIMARY KEY (doc_id, version)
      );
      CREATE TABLE IF NOT EXISTS document_steps (
        doc_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        step_no INTEGER NOT NULL,
        action TEXT NOT NULL,
        observation TEXT NOT NULL,
        branch TEXT,
        recovery TEXT,
        note TEXT,
        PRIMARY KEY (doc_id, version, step_no)
      );
      CREATE TABLE IF NOT EXISTS chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        doc_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        chunk_kind TEXT NOT NULL,
        heading TEXT NOT NULL,
        step_no INTEGER,
        text TEXT NOT NULL,
        entity_text TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        content_hash TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
        title, aliases, entity, heading, text, tokenize='trigram'
      );
      CREATE TABLE IF NOT EXISTS index_jobs (
        doc_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        status TEXT NOT NULL,
        stage TEXT NOT NULL,
        error TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (doc_id, version)
      );
      CREATE TABLE IF NOT EXISTS chunk_vectors (
        chunk_id INTEGER PRIMARY KEY,
        doc_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        model_key TEXT NOT NULL,
        index_version INTEGER NOT NULL,
        dim INTEGER NOT NULL,
        vector BLOB NOT NULL,
        content_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chunk_vectors_doc ON chunk_vectors(doc_id, version);
      CREATE INDEX IF NOT EXISTS idx_chunks_doc_version ON chunks(doc_id, version);
    `)
    const columns = this.db.prepare('PRAGMA table_info(documents)').all() as unknown as Array<{ name: string }>
    if (!columns.some((c) => c.name === 'folder_id')) {
      this.db.exec('ALTER TABLE documents ADD COLUMN folder_id TEXT')
    }
    const row = this.db.prepare('SELECT value FROM kb_meta WHERE key = ?').get('schema_version') as
      | { value?: string }
      | undefined
    if (!row?.value) {
      this.db.prepare('INSERT OR REPLACE INTO kb_meta(key, value) VALUES (?, ?)').run('schema_version', SCHEMA_VERSION)
    } else {
      let version = String(row.value)
      if (version === '1') {
        // v1 -> v2：知识库改为文件/文件夹；旧文档直接以当前版本生效，不再保留验证门禁。
        this.db.exec(
          "UPDATE documents SET active_verified_version = current_version WHERE active_verified_version IS NULL OR active_verified_version != current_version"
        )
        this.db.exec("UPDATE document_versions SET status = 'verified'")
        version = '2'
      }
      if (version === '2') {
        // v2 -> v3：向量表和嵌入状态落在同一个 knowledge.db；新表已在上面补建。
        version = '3'
      }
      if (version === '3') {
        // v3 -> v4：历史版本保留文本和步骤，只保留当前版本的派生索引、向量和任务状态。
        this.pruneDerivedForNonCurrentVersions()
        version = '4'
      }
      if (version === '4') {
        // v4 -> v5：删除旧的验证状态列和版本文件里的 status；历史正文与步骤保留。
        const fileCleanup = this.stripVersionFileFields(['status'])
        if (fileCleanup.errors.length) {
          this.log?.(`kb migration v5 file cleanup warnings: ${fileCleanup.errors.join('；')}`)
        }
        this.dropLegacyVerificationColumns()
        version = '5'
      }
      if (version === '5') {
        // v5 -> v6：删除遗留的 verified_at 时间戳和版本文件 frontmatter 字段。
        const fileCleanup = this.stripVersionFileFields(['verified_at'])
        if (fileCleanup.errors.length) {
          this.log?.(`kb migration v6 file cleanup warnings: ${fileCleanup.errors.join('；')}`)
        }
        this.dropDocumentVersionColumn('verified_at')
        version = '6'
      }
      if (version !== SCHEMA_VERSION) {
        throw new KnowledgeError(`知识库数据库版本不兼容：${row.value}`, 'schema-version')
      }
      this.db.prepare('INSERT OR REPLACE INTO kb_meta(key, value) VALUES (?, ?)').run(
        'schema_version',
        SCHEMA_VERSION
      )
    }
  }

  close(): void {
    this.closed = true
    try {
      this.db.close()
    } catch {}
  }

  private metaGet(key: string): string {
    const row = this.db.prepare('SELECT value FROM kb_meta WHERE key = ?').get(String(key)) as
      | { value?: string }
      | undefined
    return row?.value == null ? '' : String(row.value)
  }

  private metaSet(key: string, value: string): void {
    this.db
      .prepare(
        'INSERT INTO kb_meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(String(key), String(value))
  }

  private embeddingModelKey(): string {
    return this.metaGet('embedding_model_key')
  }

  private embeddingIndexVersion(): number {
    const n = Number(this.metaGet('embedding_index_version'))
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  }

  private currentChunkCount(): number {
    const row = this.db
      .prepare(
        'SELECT count(*) AS c FROM chunks c JOIN documents d ON d.id = c.doc_id AND d.current_version = c.version'
      )
      .get() as { c?: number } | undefined
    return Number(row?.c || 0)
  }

  private embeddedChunkCount(modelKey: string, indexVersion: number): number {
    if (!modelKey) return 0
    const row = this.db
      .prepare(
        `SELECT count(*) AS c FROM chunk_vectors cv
         JOIN chunks c ON c.id = cv.chunk_id AND c.doc_id = cv.doc_id AND c.version = cv.version AND c.content_hash = cv.content_hash
         JOIN documents d ON d.id = c.doc_id AND d.current_version = c.version
         WHERE cv.model_key = ? AND cv.index_version = ?`
      )
      .get(modelKey, indexVersion) as { c?: number } | undefined
    return Number(row?.c || 0)
  }

  /**
   * 历史版本只保留正文、步骤和文件；切片、FTS、向量和索引任务属于当前版本的派生索引。
   * 这些规则与 search/missingChunkRows 的“只读当前版本”契约一致，清理后可由版本正文重建。
   */
  private pruneDerivedForNonCurrentVersions(docId?: string): void {
    const args = docId ? [String(docId)] : []
    const chunkFilter = docId ? ' AND c.doc_id = ?' : ''
    const flatFilter = docId ? ' AND chunk_vectors.doc_id = ?' : ''
    this.db
      .prepare(
        `DELETE FROM chunks_fts WHERE rowid IN (
           SELECT c.id FROM chunks c
           WHERE NOT EXISTS (
             SELECT 1 FROM documents d WHERE d.id = c.doc_id AND d.current_version = c.version
           )${chunkFilter}
         )`
      )
      .run(...args)
    this.db
      .prepare(
        `DELETE FROM chunk_vectors
         WHERE NOT EXISTS (
           SELECT 1 FROM documents d
           WHERE d.id = chunk_vectors.doc_id AND d.current_version = chunk_vectors.version
         )${flatFilter}`
      )
      .run(...args)
    const chunkFilterFlat = docId ? ' AND chunks.doc_id = ?' : ''
    this.db
      .prepare(
        `DELETE FROM chunks
         WHERE NOT EXISTS (
           SELECT 1 FROM documents d WHERE d.id = chunks.doc_id AND d.current_version = chunks.version
         )${chunkFilterFlat}`
      )
      .run(...args)
    const jobFilter = docId ? ' AND index_jobs.doc_id = ?' : ''
    this.db
      .prepare(
        `DELETE FROM index_jobs
         WHERE NOT EXISTS (
           SELECT 1 FROM documents d WHERE d.id = index_jobs.doc_id AND d.current_version = index_jobs.version
         )${jobFilter}`
      )
      .run(...args)
  }

  private dropLegacyVerificationColumns(): void {
    const documentColumns = this.db
      .prepare('PRAGMA table_info(documents)')
      .all() as unknown as Array<{ name: string }>
    if (documentColumns.some((column) => column.name === 'active_verified_version')) {
      this.db.exec('ALTER TABLE documents DROP COLUMN active_verified_version')
    }
    const versionColumns = this.db
      .prepare('PRAGMA table_info(document_versions)')
      .all() as unknown as Array<{ name: string }>
    if (versionColumns.some((column) => column.name === 'status')) {
      this.db.exec('ALTER TABLE document_versions DROP COLUMN status')
    }
  }

  private dropDocumentVersionColumn(name: string): void {
    const columns = this.db
      .prepare('PRAGMA table_info(document_versions)')
      .all() as unknown as Array<{ name: string }>
    if (columns.some((column) => column.name === name)) {
      this.db.exec(`ALTER TABLE document_versions DROP COLUMN ${name}`)
    }
  }

  private stripVersionFileFields(keys: string[]): { changed: number; errors: string[] } {
    const docsDir = path.join(this.root, 'documents')
    const result = { changed: 0, errors: [] as string[] }
    if (!fs.existsSync(docsDir)) return result
    for (const dir of fs.readdirSync(docsDir, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue
      const docDir = path.join(docsDir, dir.name)
      for (const file of fs.readdirSync(docDir, { withFileTypes: true })) {
        if (!file.isFile() || !/^v\d+\.md$/.test(file.name)) continue
        const filePath = path.join(docDir, file.name)
        try {
          const text = fs.readFileSync(filePath, 'utf8')
          const stripped = stripFrontmatterKeys(text, keys)
          if (!stripped.changed) continue
          this.writeAtomic(filePath, stripped.text)
          result.changed += 1
        } catch (e) {
          result.errors.push(`${dir.name}/${file.name}: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
    }
    return result
  }

  private providerMatchesStored(provider: EmbeddingProvider | null = this.embeddingProvider): boolean {
    return (
      !!provider &&
      provider === this.embeddingProvider &&
      this.embeddingModelKey() === provider.modelKey &&
      this.embeddingIndexVersion() === EMBEDDING_INDEX_VERSION
    )
  }

  private recordEmbeddingError(error: string): void {
    const message = String(error || '嵌入调用失败').slice(0, 1000)
    try {
      this.metaSet('embedding_error', message)
      this.metaSet('embedding_updated_at', this.now())
    } catch {}
  }

  setEmbeddingProvider(provider: EmbeddingProvider | null): void {
    const next =
      provider && typeof provider.embed === 'function' && String(provider.modelKey || '').trim()
        ? provider
        : null
    this.embeddingProvider = next
    this.embeddingQueryError = ''
    if (!next) {
      this.log?.('kb embedding: off')
      return
    }
    const storedKey = this.embeddingModelKey()
    const storedVersion = this.embeddingIndexVersion()
    if (storedKey !== next.modelKey || storedVersion !== EMBEDDING_INDEX_VERSION) {
      try {
        this.db.exec('BEGIN IMMEDIATE')
        try {
          this.db.prepare('DELETE FROM chunk_vectors').run()
          this.metaSet('embedding_model_key', next.modelKey)
          this.metaSet('embedding_index_version', String(EMBEDDING_INDEX_VERSION))
          this.metaSet('embedding_error', '')
          this.metaSet('embedding_updated_at', this.now())
          this.db.exec('COMMIT')
        } catch (e) {
          try {
            this.db.exec('ROLLBACK')
          } catch {}
          throw e
        }
      } catch (e) {
        this.log?.(
          `kb embedding model switch failed: ${e instanceof Error ? e.message : String(e)}`
        )
        this.embeddingProvider = null
        return
      }
      this.log?.(`kb embedding model switched: ${next.modelKey}（重建向量）`)
    }
    this.enqueueEmbeddingAll()
  }

  getEmbeddingStatus(): EmbeddingStatus {
    const provider = this.embeddingProvider
    const storedKey = this.embeddingModelKey()
    const storedVersion = this.embeddingIndexVersion()
    const totalChunks = this.currentChunkCount()
    const embeddedChunks = storedKey ? this.embeddedChunkCount(storedKey, storedVersion) : 0
    const error = this.embeddingQueryError || (provider ? this.metaGet('embedding_error') : '')
    let status: EmbeddingStatus['status']
    if (!provider) status = 'off'
    else if (this.embeddingJobs > 0) status = 'rebuilding'
    else if (error) status = 'failed'
    else if (storedKey !== provider.modelKey || storedVersion !== EMBEDDING_INDEX_VERSION) status = 'stale'
    else if (totalChunks > embeddedChunks) status = 'stale'
    else status = 'ready'
    const updatedAt = this.metaGet('embedding_updated_at')
    return {
      status,
      configured: !!provider,
      modelKey: provider?.modelKey || storedKey,
      indexVersion: EMBEDDING_INDEX_VERSION,
      totalChunks,
      embeddedChunks,
      ...(error ? { error } : {}),
      ...(updatedAt ? { updatedAt } : {})
    }
  }

  async waitForEmbeddings(): Promise<void> {
    while (this.embeddingJobs > 0 && !this.closed) await this.embeddingQueue
  }

  private scheduleEmbedding(job: () => Promise<void>): void {
    if (this.closed) return
    this.embeddingJobs += 1
    this.embeddingQueue = this.embeddingQueue
      .then(job)
      .catch((e) => {
        if (this.closed) return
        const message = e instanceof Error ? e.message : String(e)
        this.recordEmbeddingError(message)
        this.log?.(`kb embedding failed: ${message}`)
      })
      .finally(() => {
        this.embeddingJobs = Math.max(0, this.embeddingJobs - 1)
      })
  }

  private enqueueEmbeddingAll(): void {
    if (this.closed || this.embeddingAllQueued) return
    const provider = this.embeddingProvider
    if (!provider || !this.providerMatchesStored(provider)) return
    this.embeddingAllQueued = true
    this.scheduleEmbedding(async () => {
      this.embeddingAllQueued = false
      await this.embedMissingRows()
    })
  }

  private enqueueEmbeddingDoc(docId: string, version: number): void {
    if (this.closed) return
    const provider = this.embeddingProvider
    if (!provider || !this.providerMatchesStored(provider)) return
    const doc = this.getDocRow(docId)
    if (!doc || Number(doc.current_version) !== Number(version)) return
    const key = `${docId}:${Number(version)}`
    if (this.embeddingPendingDocs.has(key)) return
    this.embeddingPendingDocs.add(key)
    this.scheduleEmbedding(async () => {
      try {
        await this.embedMissingRows(docId, Number(version))
      } finally {
        this.embeddingPendingDocs.delete(key)
      }
    })
  }

  private missingChunkRows(docId?: string, version?: number): Array<{
    id: number
    doc_id: string
    version: number
    text: string
    content_hash: string
  }> {
    const modelKey = this.embeddingModelKey()
    const indexVersion = this.embeddingIndexVersion()
    if (!modelKey || indexVersion !== EMBEDDING_INDEX_VERSION) return []
    const params: Array<string | number> = [modelKey, indexVersion]
    let sql =
      `SELECT c.id AS id, c.doc_id AS doc_id, c.version AS version, c.text AS text, c.content_hash AS content_hash` +
      ` FROM chunks c JOIN documents d ON d.id = c.doc_id AND d.current_version = c.version` +
      ` LEFT JOIN chunk_vectors cv ON cv.chunk_id = c.id AND cv.doc_id = c.doc_id AND cv.version = c.version` +
      ` AND cv.model_key = ? AND cv.index_version = ? AND cv.content_hash = c.content_hash` +
      ` WHERE cv.chunk_id IS NULL`
    if (docId) {
      sql += ' AND c.doc_id = ? AND c.version = ?'
      params.push(String(docId), Number(version))
    }
    sql += ' ORDER BY c.id LIMIT ?'
    params.push(EMBEDDING_BATCH_SIZE)
    try {
      return this.db.prepare(sql).all(...params) as unknown as Array<{
        id: number
        doc_id: string
        version: number
        text: string
        content_hash: string
      }>
    } catch {
      return []
    }
  }

  private async embedChunkRows(
    rows: Array<{ id: number; doc_id: string; version: number; text: string; content_hash: string }>,
    provider: EmbeddingProvider
  ): Promise<number> {
    if (!rows.length || this.closed || !this.providerMatchesStored(provider)) return 0
    const requestedBatchSize = Math.floor(Number(provider.maxBatchSize) || 0)
    const batchSize =
      requestedBatchSize > 0 ? Math.min(rows.length, requestedBatchSize) : rows.length
    const vectors: number[][] = []
    for (let offset = 0; offset < rows.length; offset += batchSize) {
      const part = await this.embedProviderRows(provider, rows.slice(offset, offset + batchSize))
      vectors.push(...part)
    }
    if (!Array.isArray(vectors) || vectors.length !== rows.length) {
      throw new Error(`嵌入服务返回数量不符合预期（${Array.isArray(vectors) ? vectors.length : 0}/${rows.length}）`)
    }
    if (this.closed || !this.providerMatchesStored(provider)) return 0
    const modelKey = this.embeddingModelKey()
    const now = this.now()
    let written = 0
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const check = this.db.prepare('SELECT content_hash FROM chunks WHERE id = ?')
      const upsert = this.db.prepare(
        `INSERT INTO chunk_vectors(chunk_id, doc_id, version, model_key, index_version, dim, vector, content_hash, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(chunk_id) DO UPDATE SET
           doc_id = excluded.doc_id, version = excluded.version, model_key = excluded.model_key,
           index_version = excluded.index_version, dim = excluded.dim, vector = excluded.vector,
           content_hash = excluded.content_hash, updated_at = excluded.updated_at`
      )
      for (let i = 0; i < rows.length; i++) {
        const values = vectors[i]
        if (!Array.isArray(values) || !values.length) {
          throw new Error('嵌入服务返回了空向量')
        }
        const row = rows[i]
        const current = check.get(row.id) as { content_hash?: string } | undefined
        if (!current || current.content_hash !== row.content_hash) continue
        const blob = embeddingToBlob(values)
        upsert.run(
          row.id,
          row.doc_id,
          row.version,
          modelKey,
          EMBEDDING_INDEX_VERSION,
          values.length,
          blob,
          row.content_hash,
          now
        )
        written += 1
      }
      this.metaSet('embedding_error', '')
      this.metaSet('embedding_updated_at', now)
      this.db.exec('COMMIT')
    } catch (e) {
      try {
        this.db.exec('ROLLBACK')
      } catch {}
      throw e
    }
    if (written) this.embeddingQueryError = ''
    return written
  }

  private shouldSplitEmbeddingBatch(count: number, error: unknown): boolean {
    if (count <= 1) return false
    const status = Number((error as { status?: number } | null)?.status) || 0
    if (status && ![400, 413, 422].includes(status)) return false
    const message = error instanceof Error ? error.message : String(error || '')
    return /batch|too many|too large|max(?:imum)?\s*(?:input|batch|size|items)|range of input|limit|数量|超过|上限|批量|大小/i.test(
      message
    )
  }

  private async embedProviderRows(
    provider: EmbeddingProvider,
    rows: Array<{ id: number; doc_id: string; version: number; text: string; content_hash: string }>
  ): Promise<number[][]> {
    const texts = rows.map((row) => String(row.text || ''))
    try {
      const vectors = await provider.embed(texts)
      if (!Array.isArray(vectors) || vectors.length !== texts.length) {
        throw new Error(
          `嵌入服务返回数量不符合预期（${Array.isArray(vectors) ? vectors.length : 0}/${texts.length}）`
        )
      }
      return vectors
    } catch (e) {
      if (!this.shouldSplitEmbeddingBatch(rows.length, e)) throw e
      const mid = Math.max(1, Math.floor(rows.length / 2))
      this.log?.(`kb embedding batch split: ${rows.length} -> ${mid}+${rows.length - mid}`)
      const left = await this.embedProviderRows(provider, rows.slice(0, mid))
      const right = await this.embedProviderRows(provider, rows.slice(mid))
      return [...left, ...right]
    }
  }

  private async embedMissingRows(docId?: string, version?: number): Promise<void> {
    while (!this.closed) {
      const provider = this.embeddingProvider
      if (!provider || !this.providerMatchesStored(provider)) return
      const rows = this.missingChunkRows(docId, version)
      if (!rows.length) return
      const written = await this.embedChunkRows(rows, provider)
      if (!written) return
    }
  }

  async rebuildEmbeddings(): Promise<EmbeddingStatus> {
    const provider = this.embeddingProvider
    if (!provider || this.closed) return this.getEmbeddingStatus()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('DELETE FROM chunk_vectors').run()
      this.metaSet('embedding_model_key', provider.modelKey)
      this.metaSet('embedding_index_version', String(EMBEDDING_INDEX_VERSION))
      this.metaSet('embedding_error', '')
      this.metaSet('embedding_updated_at', this.now())
      this.db.exec('COMMIT')
    } catch (e) {
      try {
        this.db.exec('ROLLBACK')
      } catch {}
      throw e
    }
    this.embeddingQueryError = ''
    this.enqueueEmbeddingAll()
    await this.waitForEmbeddings()
    return this.getEmbeddingStatus()
  }

  async searchHybrid(options: SearchOptions): Promise<SearchResponse> {
    let vector = options.vector
    const provider = this.embeddingProvider
    const query = String(options.query || '').trim()
    if (
      !vector &&
      provider &&
      query &&
      this.providerMatchesStored(provider) &&
      this.embeddedChunkCount(provider.modelKey, EMBEDDING_INDEX_VERSION) > 0
    ) {
      try {
        const vectors = await provider.embed([query])
        const first = Array.isArray(vectors) ? vectors[0] : null
        if (Array.isArray(first) && first.length) {
          vector = { modelKey: provider.modelKey, indexVersion: EMBEDDING_INDEX_VERSION, vector: first }
          this.embeddingQueryError = ''
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        this.embeddingQueryError = message.slice(0, 1000)
        this.log?.(`kb embedding query failed: ${message}`)
      }
    }
    const response = searchKnowledge(
      { db: this.db, entities: this.entities, log: this.log, scoring: this.scoring },
      vector ? { ...options, vector } : options
    )
    return this.attachProcedureDetails(response, options)
  }

  async searchDocuments(
    options: SearchOptions
  ): Promise<{ results: DocumentSummary[]; folders: FolderSearchHit[] }> {
    // 文档列表要求最多 500 篇时不能在候选切片上限处提前少返回文档。
    const response = await this.searchHybrid({
      ...options,
      limit: Number(options.limit) || 500,
      exhaustive: true
    })
    const results: DocumentSummary[] = []
    for (const hit of response.results) {
      const summary = this.getSummary(hit.docId)
      if (summary) results.push(summary)
    }
    return { results, folders: response.folders || [] }
  }

  private entityMap(): Map<string, KnowledgeEntity> {
    return new Map(this.entities.map((e) => [e.id, e]))
  }

  private folderCache: FolderRow[] | null = null

  private allFolderRows(force = false): FolderRow[] {
    if (!this.folderCache || force) {
      this.folderCache = this.db.prepare('SELECT * FROM folders ORDER BY name COLLATE NOCASE').all() as unknown as FolderRow[]
    }
    return this.folderCache
  }

  private invalidateFolderCache(): void {
    this.folderCache = null
  }

  private getFolderRow(id: string | null | undefined): FolderRow | undefined {
    const key = String(id || '').trim()
    if (!key) return undefined
    return this.allFolderRows().find((f) => f.id === key)
  }

  private folderPath(folderId: string | null | undefined): string {
    const rows = this.allFolderRows()
    const map = new Map(rows.map((f) => [f.id, f]))
    const names: string[] = []
    const seen = new Set<string>()
    let cur = String(folderId || '').trim()
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const row = map.get(cur)
      if (!row) break
      names.push(row.name)
      cur = String(row.parent_id || '').trim()
    }
    return names.reverse().join(' / ')
  }

  private folderInfo(row: FolderRow): FolderInfo {
    const aliases = parseList(row.aliases_json)
    return {
      id: row.id,
      name: row.name,
      parentId: row.parent_id || null,
      aliases,
      entityId: row.entity_id || null,
      ...(row.entity_id ? { entityName: this.entityName(row.entity_id) } : {}),
      isSystem: this.isSystemFolderRow(row),
      path: this.folderPath(row.id),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  private entityIdForFolder(folderId: string | null | undefined): string | null {
    const map = new Map(this.allFolderRows().map((f) => [f.id, f]))
    const seen = new Set<string>()
    let cur = String(folderId || '').trim()
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const row = map.get(cur)
      if (!row) break
      if (row.entity_id) return row.entity_id
      cur = String(row.parent_id || '').trim()
    }
    return null
  }

  private entityName(id: string): string {
    if (id === GENERAL_ENTITY_ID) return GENERAL_ENTITY_NAME
    return this.entities.find((e) => e.id === id)?.name || id
  }

  private docDir(docId: string): string {
    return path.join(this.root, 'documents', docId)
  }

  private versionFilePath(docId: string, version: number): string {
    return path.join(this.docDir(docId), `v${version}.md`)
  }

  private originalDir(docId: string, version: number): string {
    return path.join(this.root, 'original', docId, `v${version}`)
  }

  private writeAtomic(file: string, content: string | Uint8Array): void {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
    if (typeof content === 'string') fs.writeFileSync(tmp, content, 'utf8')
    else fs.writeFileSync(tmp, content)
    try {
      fs.renameSync(tmp, file)
    } catch {
      fs.writeFileSync(file, content)
      try {
        fs.rmSync(tmp, { force: true })
      } catch {}
    }
  }

  private autoAliasesForEntity(entityId: string | null | undefined): string[] {
    if (!entityId) return []
    const entity = this.entities.find((e) => e.id === entityId)
    if (!entity) return []
    return cleanStringList([entity.name, ...(entity.aliases || [])])
  }

  private mergeAliases(...lists: string[][]): string[] {
    return cleanStringList(lists.flat())
  }

  private folderNameKey(value: string): string {
    return String(value || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\p{P}\p{S}]/gu, '')
  }

  private isSystemFolderRow(row: FolderRow | undefined): boolean {
    return (
      !!row &&
      !row.parent_id &&
      row.name.trim().toLowerCase() === BASIC_KNOWLEDGE_FOLDER_NAME.toLowerCase()
    )
  }

  /** 文件夹自动关联只认根目录里的应用/系统/游戏名或别名，且必须唯一、完全匹配。 */
  private matchFolderEntity(name: string): string | null {
    const key = this.folderNameKey(name)
    if (!key) return null
    const matches = this.entities.filter((entity) =>
      [entity.id, entity.name, ...(entity.aliases || [])].some((x) => this.folderNameKey(x) === key)
    )
    return matches.length === 1 ? matches[0].id : null
  }

  private newFolderId(): string {
    for (let i = 0; i < 20; i++) {
      const id = `kbf-${crypto.randomBytes(6).toString('hex')}`
      if (!this.getFolderRow(id)) return id
    }
    throw new KnowledgeError('无法生成知识库文件夹 id')
  }

  listFolders(): FolderInfo[] {
    return this.allFolderRows(true)
      .map((row) => this.folderInfo(row))
      .sort(
        (a, b) =>
          Number(b.isSystem) - Number(a.isSystem) || a.path.localeCompare(b.path, 'zh-CN')
      )
  }

  createFolder(input: FolderCreateInput): FolderInfo {
    const name = cleanLine(input?.name)
    if (!name) throw new KnowledgeError('文件夹名称不能为空', 'folder-name-required')
    if (name.length > 100) throw new KnowledgeError('文件夹名称不能超过 100 字', 'folder-name-too-long')
    const parentId = String(input?.parentId || '').trim() || null
    if (parentId && !this.getFolderRow(parentId)) throw new KnowledgeError('上级文件夹不存在', 'folder-not-found')
    const same = this.allFolderRows().find(
      (f) => (f.parent_id || null) === parentId && f.name.trim().toLowerCase() === name.toLowerCase()
    )
    if (same) throw new KnowledgeError('同一位置已有同名文件夹', 'folder-duplicate')
    const entityId = parentId ? null : this.matchFolderEntity(name)
    const manual = cleanStringList(input?.aliases)
    const aliases = this.mergeAliases(manual, this.autoAliasesForEntity(entityId))
    const id = this.newFolderId()
    const now = this.now()
    this.db
      .prepare(
        'INSERT INTO folders(id, name, parent_id, aliases_json, entity_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, name, parentId, JSON.stringify(aliases), entityId, now, now)
    this.invalidateFolderCache()
    const row = this.getFolderRow(id)
    if (!row) throw new KnowledgeError('文件夹创建失败', 'folder-create-failed')
    return this.folderInfo(row)
  }

  private ensureBasicKnowledge(): void {
    try {
      let row = this.allFolderRows(true).find((item) => this.isSystemFolderRow(item))
      if (!row) {
        this.createFolder({ name: BASIC_KNOWLEDGE_FOLDER_NAME })
        row = this.allFolderRows(true).find((item) => this.isSystemFolderRow(item))
      }
      if (!row) throw new KnowledgeError('基础知识文件夹创建失败', 'basic-folder-create-failed')
      const seeded = this.db
        .prepare('SELECT value FROM kb_meta WHERE key = ?')
        .get(BASIC_KNOWLEDGE_SEED_KEY) as { value?: string } | undefined
      if (seeded?.value === '1') return
      let failed = false
      for (const seed of BASIC_KNOWLEDGE_DOCS) {
        if (this.getDocRow(seed.id)) continue
        try {
          const prepared = this.prepare({
            title: seed.title,
            folderId: row.id,
            body: seed.body,
            source: 'manual'
          })
          this.createWithPrepared(prepared, { docId: seed.id })
        } catch (e) {
          failed = true
          this.log?.(
            `basic knowledge seed failed: ${seed.title}: ${e instanceof Error ? e.message : String(e)}`
          )
        }
      }
      if (!failed) {
        this.db
          .prepare('INSERT OR REPLACE INTO kb_meta(key, value) VALUES (?, ?)')
          .run(BASIC_KNOWLEDGE_SEED_KEY, '1')
        this.log?.(`basic knowledge seed ready: ${BASIC_KNOWLEDGE_DOCS.length} docs`)
      }
    } catch (e) {
      this.log?.(`basic knowledge init failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  private descendantFolderIds(id: string): string[] {
    const rows = this.allFolderRows()
    const out = [id]
    for (let i = 0; i < out.length; i++) {
      const cur = out[i]
      for (const row of rows) {
        if (row.parent_id === cur && !out.includes(row.id)) out.push(row.id)
      }
    }
    return out
  }

  updateFolder(id: string, input: FolderUpdateInput): FolderInfo {
    const key = String(id || '').trim()
    const old = this.getFolderRow(key)
    if (!old) throw new KnowledgeError('文件夹不存在', 'folder-not-found')
    if (
      this.isSystemFolderRow(old) &&
      (input?.name !== undefined || input?.parentId !== undefined)
    ) {
      throw new KnowledgeError('内置文件夹不能重命名或移动', 'folder-system')
    }
    const name = input?.name !== undefined ? cleanLine(input.name) : old.name
    if (!name) throw new KnowledgeError('文件夹名称不能为空', 'folder-name-required')
    if (name.length > 100) throw new KnowledgeError('文件夹名称不能超过 100 字', 'folder-name-too-long')
    const parentId =
      input?.parentId !== undefined
        ? String(input.parentId || '').trim() || null
        : old.parent_id || null
    if (parentId) {
      if (!this.getFolderRow(parentId)) throw new KnowledgeError('上级文件夹不存在', 'folder-not-found')
      if (this.descendantFolderIds(key).includes(parentId)) {
        throw new KnowledgeError('不能把文件夹移动到自己的子文件夹里', 'folder-cycle')
      }
    }
    const same = this.allFolderRows().find(
      (f) =>
        f.id !== key &&
        (f.parent_id || null) === parentId &&
        f.name.trim().toLowerCase() === name.toLowerCase()
    )
    if (same) {
      if (!input?.merge) throw new KnowledgeError('同一位置已有同名文件夹', 'folder-duplicate')
      const now = this.now()
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.mergeFolderInto(key, same.id, now)
        this.db.exec('COMMIT')
      } catch (e) {
        try {
          this.db.exec('ROLLBACK')
        } catch {}
        this.invalidateFolderCache()
        throw e
      }
      this.invalidateFolderCache()
      this.refreshSubtreeScopes(this.descendantFolderIds(same.id), true)
      const merged = this.getFolderRow(same.id)
      if (!merged) throw new KnowledgeError('文件夹合并失败', 'folder-merge-failed')
      return this.folderInfo(merged)
    }
    const oldAuto = this.autoAliasesForEntity(old.entity_id)
    const oldAliases = parseList(old.aliases_json)
    const manual = oldAliases.filter((x) => !oldAuto.includes(x))
    const entityId =
      input?.name === undefined && input?.parentId === undefined
        ? old.entity_id
        : parentId
          ? null
          : this.matchFolderEntity(name)
    const manualInput = input?.aliases !== undefined ? cleanStringList(input.aliases) : manual
    const aliases = this.mergeAliases(manualInput, this.autoAliasesForEntity(entityId))
    const now = this.now()
    this.db
      .prepare(
        'UPDATE folders SET name = ?, parent_id = ?, aliases_json = ?, entity_id = ?, updated_at = ? WHERE id = ?'
      )
      .run(name, parentId, JSON.stringify(aliases), entityId, now, key)
    this.invalidateFolderCache()
    this.refreshSubtreeScopes(this.descendantFolderIds(key))
    const row = this.getFolderRow(key)
    if (!row) throw new KnowledgeError('文件夹更新失败', 'folder-update-failed')
    return this.folderInfo(row)
  }

  /** 把来源文件夹合并进目标文件夹；同名子文件夹递归合并，文档全部保留。 */
  private mergeFolderInto(sourceId: string, targetId: string, now: string): void {
    this.db
      .prepare('UPDATE documents SET folder_id = ?, updated_at = ? WHERE folder_id = ?')
      .run(targetId, now, sourceId)
    const children = this.allFolderRows(true).filter((row) => row.parent_id === sourceId)
    for (const child of children) {
      const conflict = this.allFolderRows(true).find(
        (row) =>
          row.parent_id === targetId &&
          row.name.trim().toLowerCase() === child.name.trim().toLowerCase()
      )
      if (conflict) {
        this.mergeFolderInto(child.id, conflict.id, now)
      } else {
        this.db
          .prepare('UPDATE folders SET parent_id = ?, updated_at = ? WHERE id = ?')
          .run(targetId, now, child.id)
        this.invalidateFolderCache()
      }
    }
    this.db.prepare('DELETE FROM folders WHERE id = ?').run(sourceId)
    this.db.prepare('UPDATE folders SET updated_at = ? WHERE id = ?').run(now, targetId)
    this.invalidateFolderCache()
  }

  /** 文件夹改名/移动后，刷新子树里文档当前版本的实体作用域、frontmatter 和索引实体信息。 */
  private refreshSubtreeScopes(folderIds: string[], force = false): void {
    if (!folderIds.length) return
    const placeholders = folderIds.map(() => '?').join(',')
    const docs = this.db
      .prepare(`SELECT id, folder_id, current_version FROM documents WHERE folder_id IN (${placeholders})`)
      .all(...folderIds) as unknown as Array<{ id: string; folder_id: string | null; current_version: number }>
    for (const doc of docs) {
      const version = Number(doc.current_version)
      const row = this.getVersionRow(doc.id, version)
      if (!row) continue
      const entityId = doc.folder_id
        ? this.entityIdForFolder(doc.folder_id) || GENERAL_ENTITY_ID
        : GENERAL_ENTITY_ID
      const scope = scopeForEntity(this.entities.find((e) => e.id === entityId))
      if (!force && row.entity_id === entityId && row.scope === scope) continue
      const existing = this.rowToExisting(row)
      const prepared: PreparedContent = {
        ...existing,
        folderId: doc.folder_id || null,
        entityId,
        scope
      }
      this.db
        .prepare('UPDATE document_versions SET entity_id = ?, scope = ? WHERE doc_id = ? AND version = ?')
        .run(entityId, scope, doc.id, version)
      this.writeVersionFile(doc.id, version, prepared, {
        slug: row.slug,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        parseStatus: row.parse_status,
        ...(row.parse_error ? { parseError: row.parse_error } : {}),
        ...(row.parse_warning ? { parseWarning: row.parse_warning } : {})
      })
      this.indexVersionSafe(doc.id, version)
    }
  }

  async deleteFolder(
    id: string,
    opts: { recursive?: boolean } = {}
  ): Promise<{ deletedDocuments: number; deletedFolders: number; warnings: string[] }> {
    const key = String(id || '').trim()
    const folder = this.getFolderRow(key)
    if (!folder) throw new KnowledgeError('文件夹不存在', 'folder-not-found')
    if (this.isSystemFolderRow(folder)) {
      throw new KnowledgeError('内置文件夹不能删除', 'folder-system')
    }
    const folderIds = this.descendantFolderIds(key)
    const placeholders = folderIds.map(() => '?').join(',')
    const docs = this.db
      .prepare(`SELECT id FROM documents WHERE folder_id IN (${placeholders})`)
      .all(...folderIds) as unknown as Array<{ id: string }>
    if (!opts.recursive && (folderIds.length > 1 || docs.length)) {
      throw new KnowledgeError('文件夹里还有内容；需要确认后连同内容一起删除', 'folder-not-empty')
    }
    const warnings: string[] = []
    for (const doc of docs) {
      try {
        const r = await this.deleteDocument(doc.id)
        warnings.push(...(r.warnings || []))
      } catch (e) {
        throw new KnowledgeError(
          `删除文件夹内容失败：${e instanceof Error ? e.message : String(e)}`,
          'folder-delete-failed'
        )
      }
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const stmt = this.db.prepare('DELETE FROM folders WHERE id = ?')
      for (const folderId of folderIds.slice().reverse()) stmt.run(folderId)
      this.db.exec('COMMIT')
    } catch (e) {
      try {
        this.db.exec('ROLLBACK')
      } catch {}
      throw e
    }
    this.invalidateFolderCache()
    return { deletedDocuments: docs.length, deletedFolders: folderIds.length, warnings }
  }

  private prepare(
    input: CreateDocumentInput | UpdateDocumentInput,
    existing?: ExistingContent,
    existingFolderId: string | null = null
  ): PreparedContent {
    const title = cleanLine(input.title ?? existing?.title ?? '')
    if (!title) throw new KnowledgeError('标题不能为空', 'title-required')
    if (title.length > 200) throw new KnowledgeError('标题不能超过 200 字', 'title-too-long')
    const bodyInput = input.body ?? existing?.body ?? ''
    const kind: KnowledgeKind =
      input.kind === 'note' || input.kind === 'procedure'
        ? input.kind
        : existing?.kind || detectKind(cleanLine(bodyInput))
    if (kind !== 'note' && kind !== 'procedure') throw new KnowledgeError('文档类型只能是普通知识或操作流程', 'bad-kind')
    const folderId =
      input.folderId !== undefined
        ? String(input.folderId || '').trim() || null
        : existingFolderId || null
    if (folderId && !this.getFolderRow(folderId)) {
      throw new KnowledgeError('文件夹不存在', 'folder-not-found')
    }
    const previousFolderId = existingFolderId || null
    const folderChanged = input.folderId !== undefined && folderId !== previousFolderId
    const folderEntity = folderId ? this.entityIdForFolder(folderId) : null
    const rawEntity =
      input.entityId ??
      (folderChanged ? folderEntity ?? GENERAL_ENTITY_ID : folderEntity ?? existing?.entityId ?? GENERAL_ENTITY_ID)
    const entityId = validateEntityId(rawEntity, this.entities)
    const scope = scopeForEntity(this.entities.find((e) => e.id === entityId))
    const source = normalizeSource(input.source ?? existing?.source ?? 'manual', existing?.source || 'manual')
    const aliases = cleanStringList(input.aliases ?? existing?.aliases ?? [])
    const tags = cleanStringList(input.tags ?? existing?.tags ?? [])
    const sourceUrl = input.sourceUrl ?? existing?.sourceUrl
    const sources = normalizeSources(input.sources ?? existing?.sources ?? [])
    let body = cleanLine(bodyInput)
    let applicability = cleanLine(input.applicability ?? existing?.applicability)
    let goal = cleanLine(input.goal ?? existing?.goal)
    let prerequisites = cleanLine(input.prerequisites ?? existing?.prerequisites)
    let validation = cleanLine(input.validation ?? existing?.validation)
    let pitfalls = cleanLine(input.pitfalls ?? existing?.pitfalls)
    let shortcuts = cleanLine(input.shortcuts ?? existing?.shortcuts)
    let uiAnchors = cleanStringList(input.uiAnchors ?? existing?.uiAnchors ?? [])
    let steps = normalizeSteps(input.steps ?? existing?.steps ?? [])
    const extra: Record<string, unknown> = {
      ...(existing?.extra || {}),
      ...(input.extra && typeof input.extra === 'object' ? input.extra : {})
    }
    const parseStatus = input.parseStatus ?? (existing ? 'ok' : 'ok')
    const parseError = cleanLine(input.parseError) || undefined
    const parseWarning = cleanLine(input.parseWarning) || undefined
    const fetchedAt = cleanLine(input.fetchedAt ?? existing?.fetchedAt) || undefined

    // 新界面只编辑 Markdown 正文；如果正文里的步骤/目标等变了，同步刷新内部步骤结构。
    const explicitProcedureInput =
      input.steps !== undefined ||
      input.goal !== undefined ||
      input.prerequisites !== undefined ||
      input.applicability !== undefined ||
      input.validation !== undefined ||
      input.pitfalls !== undefined ||
      input.shortcuts !== undefined ||
      input.uiAnchors !== undefined
    if (
      kind === 'procedure' &&
      existing?.kind === 'procedure' &&
      input.body !== undefined &&
      cleanLine(input.body) !== cleanLine(existing.body) &&
      !explicitProcedureInput
    ) {
      const refreshed = extractProcedureFromBody(body)
      if (refreshed.steps.length) steps = refreshed.steps
      if (refreshed.goal) goal = refreshed.goal
      if (refreshed.prerequisites) prerequisites = refreshed.prerequisites
      if (refreshed.applicability) applicability = refreshed.applicability
      if (refreshed.validation) validation = refreshed.validation
      if (refreshed.pitfalls) pitfalls = refreshed.pitfalls
      if (refreshed.shortcuts) shortcuts = refreshed.shortcuts
    }

    if (kind === 'procedure' && parseStatus !== 'failed') {
      const needExtract =
        !steps.length ||
        !goal ||
        !prerequisites ||
        !applicability ||
        !validation ||
        !pitfalls ||
        !shortcuts
      if (needExtract && body) {
        const extracted = extractProcedureFromBody(body)
        if (!steps.length && extracted.steps.length) steps = extracted.steps
        if (!goal) goal = extracted.goal || ''
        if (!prerequisites) prerequisites = extracted.prerequisites || ''
        if (!applicability) applicability = extracted.applicability || ''
        if (!validation) validation = extracted.validation || ''
        if (!pitfalls) pitfalls = extracted.pitfalls || ''
        if (!shortcuts) shortcuts = extracted.shortcuts || ''
      }
      if (!body) {
        body = renderProcedureBody({
          title,
          goal: goal || undefined,
          prerequisites: prerequisites || undefined,
          applicability: applicability || undefined,
          validation: validation || undefined,
          pitfalls: pitfalls || undefined,
          shortcuts: shortcuts || undefined,
          steps
        }).trim()
      }
    }
    return {
      title,
      kind,
      folderId,
      entityId,
      scope,
      aliases,
      tags,
      source,
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(sources.length ? { sources } : {}),
      ...(applicability ? { applicability } : {}),
      ...(goal ? { goal } : {}),
      ...(prerequisites ? { prerequisites } : {}),
      ...(validation ? { validation } : {}),
      ...(pitfalls ? { pitfalls } : {}),
      ...(shortcuts ? { shortcuts } : {}),
      ...(uiAnchors.length ? { uiAnchors } : {}),
      ...(kind === 'procedure' ? { steps } : {}),
      ...(fetchedAt ? { fetchedAt } : {}),
      body,
      extra,
      parseStatus,
      ...(parseError ? { parseError } : {}),
      ...(parseWarning ? { parseWarning } : {})
    }
  }

  private storedMeta(content: PreparedContent | ExistingContent): StoredMeta {
    return {
      ...(content.applicability ? { applicability: content.applicability } : {}),
      ...(content.goal ? { goal: content.goal } : {}),
      ...(content.prerequisites ? { prerequisites: content.prerequisites } : {}),
      ...(content.validation ? { validation: content.validation } : {}),
      ...(content.pitfalls ? { pitfalls: content.pitfalls } : {}),
      ...(content.shortcuts ? { shortcuts: content.shortcuts } : {}),
      ...(content.uiAnchors?.length ? { uiAnchors: content.uiAnchors } : {}),
      ...(content.fetchedAt ? { fetchedAt: content.fetchedAt } : {}),
      ...(Object.keys(content.extra || {}).length ? { extra: content.extra } : {})
    }
  }

  private fileMeta(
    docId: string,
    version: number,
    content: PreparedContent,
    opts: {
      slug: string
      createdAt: string
      updatedAt: string
      parseStatus?: 'ok' | 'failed'
      parseError?: string
      parseWarning?: string
    }
  ): KnowledgeFileMeta {
    return {
      id: docId,
      slug: opts.slug,
      ...(content.folderId ? { folderId: content.folderId } : {}),
      version,
      createdAt: opts.createdAt,
      updatedAt: opts.updatedAt,
      title: content.title,
      kind: content.kind,
      entityId: content.entityId,
      scope: content.scope,
      aliases: content.aliases,
      tags: content.tags,
      source: content.source,
      ...(content.sourceUrl ? { sourceUrl: content.sourceUrl } : {}),
      ...(content.sources?.length ? { sources: content.sources } : {}),
      ...(content.applicability ? { applicability: content.applicability } : {}),
      ...(content.goal ? { goal: content.goal } : {}),
      ...(content.prerequisites ? { prerequisites: content.prerequisites } : {}),
      ...(content.validation ? { validation: content.validation } : {}),
      ...(content.pitfalls ? { pitfalls: content.pitfalls } : {}),
      ...(content.shortcuts ? { shortcuts: content.shortcuts } : {}),
      ...(content.uiAnchors?.length ? { uiAnchors: content.uiAnchors } : {}),
      ...(content.kind === 'procedure' ? { steps: content.steps || [] } : {}),
      ...(content.fetchedAt ? { fetchedAt: content.fetchedAt } : {}),
      body: content.body,
      extra: content.extra,
      parseStatus: opts.parseStatus ?? content.parseStatus,
      ...(opts.parseError ?? content.parseError
        ? { parseError: opts.parseError ?? content.parseError }
        : {}),
      ...(opts.parseWarning ?? content.parseWarning
        ? { parseWarning: opts.parseWarning ?? content.parseWarning }
        : {})
    }
  }

  private writeVersionFile(
    docId: string,
    version: number,
    content: PreparedContent,
    opts: {
      slug: string
      createdAt: string
      updatedAt: string
      parseStatus?: 'ok' | 'failed'
      parseError?: string
      parseWarning?: string
    }
  ): void {
    const fm = this.fileMeta(docId, version, content, opts)
    this.writeAtomic(this.versionFilePath(docId, version), serializeKnowledgeFile(fm, content.body))
  }

  private writeOriginalFiles(docId: string, version: number, files?: OriginalFileInput[]): string[] {
    if (!files?.length) return []
    const dir = this.originalDir(docId, version)
    fs.mkdirSync(dir, { recursive: true })
    const out: string[] = []
    const used = new Set<string>()
    for (const file of files) {
      if (!file) continue
      let name = safeFilename(file.filename || (file.path ? path.basename(file.path) : 'file'))
      if (used.has(name)) {
        const ext = path.extname(name)
        const stem = name.slice(0, name.length - ext.length)
        let i = 2
        while (used.has(`${stem}-${i}${ext}`)) i++
        name = `${stem}-${i}${ext}`
      }
      used.add(name)
      const dest = path.join(dir, name)
      if (file.path) fs.copyFileSync(file.path, dest)
      else if (file.data != null) fs.writeFileSync(dest, file.data)
      else fs.writeFileSync(dest, String(file.text ?? ''), 'utf8')
      out.push(path.relative(this.root, dest).split(path.sep).join('/'))
    }
    return out
  }

  private listOriginals(docId: string, version: number): string[] {
    const dir = this.originalDir(docId, version)
    if (!fs.existsSync(dir)) return []
    const out: string[] = []
    const walk = (cur: string) => {
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.isFile()) out.push(path.relative(this.root, full).split(path.sep).join('/'))
      }
    }
    walk(dir)
    return out.sort()
  }

  /** 该文档所有历史版本里保留过的原件文件名。 */
  private allOriginalFileNames(docId: string): string[] {
    const dir = path.join(this.root, 'original', String(docId || ''))
    if (!fs.existsSync(dir)) return []
    const out: string[] = []
    const walk = (cur: string) => {
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.isFile()) out.push(entry.name)
      }
    }
    walk(dir)
    return out
  }

  private getDocRow(id: string): DocRow | undefined {
    return this.db.prepare('SELECT * FROM documents WHERE id = ?').get(String(id)) as DocRow | undefined
  }

  private getVersionRows(docId: string): VersionRow[] {
    return this.db
      .prepare('SELECT * FROM document_versions WHERE doc_id = ? ORDER BY version DESC')
      .all(String(docId)) as unknown as VersionRow[]
  }

  private getVersionRow(docId: string, version: number): VersionRow | undefined {
    return this.db
      .prepare('SELECT * FROM document_versions WHERE doc_id = ? AND version = ?')
      .get(String(docId), Number(version)) as VersionRow | undefined
  }

  private getStepRows(docId: string, version: number): StepRow[] {
    return this.db
      .prepare('SELECT * FROM document_steps WHERE doc_id = ? AND version = ? ORDER BY step_no')
      .all(String(docId), Number(version)) as unknown as StepRow[]
  }

  private getJobRow(docId: string, version: number): JobRow | undefined {
    return this.db
      .prepare('SELECT * FROM index_jobs WHERE doc_id = ? AND version = ?')
      .get(String(docId), Number(version)) as JobRow | undefined
  }

  private jobInfo(row: JobRow | undefined): IndexJobInfo {
    return {
      status: row?.status || 'pending',
      stage: row?.stage || '',
      ...(row?.error ? { error: row.error } : {}),
      attempts: Number(row?.attempts || 0),
      ...(row?.updated_at ? { updatedAt: row.updated_at } : {})
    }
  }

  private rowToExisting(row: VersionRow): ExistingContent {
    const meta = parseJson<StoredMeta>(row.meta_json, {})
    const steps = this.getStepRows(row.doc_id, row.version)
    return {
      title: row.title,
      kind: row.kind,
      entityId: row.entity_id,
      scope: row.scope,
      aliases: parseList(row.aliases_json),
      tags: parseList(row.tags_json),
      source: row.source,
      ...(row.source_url ? { sourceUrl: row.source_url } : {}),
      ...(parseJson<SourceReference[]>(row.sources_json, []).length
        ? { sources: parseJson<SourceReference[]>(row.sources_json, []) }
        : {}),
      ...(meta.applicability ? { applicability: meta.applicability } : {}),
      ...(meta.goal ? { goal: meta.goal } : {}),
      ...(meta.prerequisites ? { prerequisites: meta.prerequisites } : {}),
      ...(meta.validation ? { validation: meta.validation } : {}),
      ...(meta.pitfalls ? { pitfalls: meta.pitfalls } : {}),
      ...(meta.shortcuts ? { shortcuts: meta.shortcuts } : {}),
      ...(meta.uiAnchors?.length ? { uiAnchors: meta.uiAnchors } : {}),
      ...(row.kind === 'procedure' ? { steps: parseStepsRows(steps) } : {}),
      ...(meta.fetchedAt ? { fetchedAt: meta.fetchedAt } : {}),
      body: row.markdown,
      extra: meta.extra || {},
      parseStatus: row.parse_status,
      ...(row.parse_error ? { parseError: row.parse_error } : {}),
      ...(row.parse_warning ? { parseWarning: row.parse_warning } : {})
    }
  }

  private attachProcedureDetails(
    response: SearchResponse,
    options: SearchOptions
  ): SearchResponse {
    if (!options.includeProcedureDetail) return response
    for (const hit of response.results) {
      if (hit.kind !== 'procedure') continue
      const row = this.getVersionRow(hit.docId, hit.version)
      if (!row) continue
      const content = this.rowToExisting(row)
      const procedure: SearchProcedureDetail = {
        steps: content.steps || []
      }
      if (content.goal) procedure.goal = content.goal
      if (content.prerequisites) procedure.prerequisites = content.prerequisites
      if (content.applicability) procedure.applicability = content.applicability
      if (content.validation) procedure.validation = content.validation
      if (content.pitfalls) procedure.pitfalls = content.pitfalls
      if (content.shortcuts) procedure.shortcuts = content.shortcuts
      if (content.uiAnchors?.length) procedure.uiAnchors = content.uiAnchors
      hit.procedure = procedure
    }
    return response
  }

  private insertSteps(docId: string, version: number, steps: ProcedureStep[]): void {
    this.db.prepare('DELETE FROM document_steps WHERE doc_id = ? AND version = ?').run(docId, version)
    const stmt = this.db.prepare(
      'INSERT INTO document_steps(doc_id, version, step_no, action, observation, branch, recovery, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    steps.forEach((step, i) => {
      stmt.run(
        docId,
        version,
        i + 1,
        step.action || '',
        step.observation || '',
        step.branch || null,
        step.recovery || null,
        step.note || null
      )
    })
  }

  private insertVersionRow(
    docId: string,
    version: number,
    content: PreparedContent,
    opts: { slug: string; now: string }
  ): void {
    const steps = content.kind === 'procedure' ? content.steps || [] : []
    this.db
      .prepare(
        `INSERT INTO document_versions(doc_id, version, title, slug, kind, entity_id, scope, aliases_json, tags_json, source, source_url, sources_json, meta_json, markdown, content_hash, created_at, updated_at, parse_status, parse_error, parse_warning)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        docId,
        version,
        content.title,
        opts.slug,
        content.kind,
        content.entityId,
        content.scope,
        JSON.stringify(content.aliases),
        JSON.stringify(content.tags),
        content.source,
        content.sourceUrl || null,
        JSON.stringify(content.sources || []),
        JSON.stringify(this.storedMeta(content)),
        content.body,
        contentHash(content),
        opts.now,
        opts.now,
        content.parseStatus,
        content.parseError || null,
        content.parseWarning || null
      )
    this.insertSteps(docId, version, steps)
  }

  private newDocId(): string {
    for (let i = 0; i < 20; i++) {
      const id = `kb-${crypto.randomBytes(6).toString('hex')}`
      if (!this.getDocRow(id)) return id
    }
    throw new KnowledgeError('无法生成知识库文档 id')
  }

  private upsertJob(docId: string, version: number, status: IndexStatus, stage: string, error?: string): IndexJobInfo {
    const prev = this.getJobRow(docId, version)
    const attempts = Number(prev?.attempts || 0) + (status === 'failed' ? 1 : 0)
    const now = this.now()
    this.db
      .prepare(
        `INSERT INTO index_jobs(doc_id, version, status, stage, error, attempts, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(doc_id, version) DO UPDATE SET
           status = excluded.status, stage = excluded.stage, error = excluded.error,
           attempts = excluded.attempts, updated_at = excluded.updated_at`
      )
      .run(docId, version, status, stage, error || null, attempts, now)
    return this.jobInfo(this.getJobRow(docId, version))
  }

  private entityText(id: string): string {
    if (id === GENERAL_ENTITY_ID) return `${GENERAL_ENTITY_NAME} ${GENERAL_ENTITY_ID}`
    const entity = this.entities.find((e) => e.id === id)
    if (!entity) return id
    return [entity.name, entity.id, ...(entity.aliases || [])].join(' ')
  }

  private indexVersionSafe(docId: string, version: number): IndexJobInfo {
    const row = this.getVersionRow(docId, version)
    if (!row) return this.jobInfo(undefined)
    const doc = this.getDocRow(docId)
    if (!doc || Number(doc.current_version) !== Number(version)) {
      throw new KnowledgeError('只能索引知识文档的当前版本', 'not-current-version')
    }
    if (row.parse_status === 'failed') {
      return this.upsertJob(docId, version, 'failed', 'parse', row.parse_error || '解析失败')
    }
    this.upsertJob(docId, version, 'indexing', 'fts')
    try {
      const existing = this.rowToExisting(row)
      let chunks = chunkKnowledge({
        title: row.title,
        kind: row.kind,
        goal: existing.goal,
        prerequisites: existing.prerequisites,
        applicability: existing.applicability,
        validation: existing.validation,
        pitfalls: existing.pitfalls,
        shortcuts: existing.shortcuts,
        uiAnchors: existing.uiAnchors,
        steps: existing.steps,
        body: existing.body
      })
      if (row.kind === 'procedure') {
        const generatedBody = renderProcedureBody({
          title: row.title,
          goal: existing.goal,
          prerequisites: existing.prerequisites,
          applicability: existing.applicability,
          validation: existing.validation,
          pitfalls: existing.pitfalls,
          shortcuts: existing.shortcuts,
          steps: existing.steps
        })
        if (normalizedMarkdown(existing.body) === normalizedMarkdown(generatedBody)) {
          chunks = chunks.filter((chunk) => chunk.kind !== 'procedure_body')
        }
      }
      const entityText = this.entityText(row.entity_id)
      const aliasesText = parseList(row.aliases_json).join(' ')
      const now = this.now()
      const storedVectorKey = this.embeddingModelKey()
      const storedVectorVersion = this.embeddingIndexVersion()
      const copiedVectors = new Map<
        string,
        { dim: number; vector: Uint8Array; updated_at: string }
      >()
      if (storedVectorKey && storedVectorVersion === EMBEDDING_INDEX_VERSION) {
        const oldRows = this.db
          .prepare(
            `SELECT c.content_hash AS content_hash, cv.dim AS dim, cv.vector AS vector, cv.updated_at AS updated_at
             FROM chunks c
             JOIN chunk_vectors cv ON cv.chunk_id = c.id AND cv.doc_id = c.doc_id AND cv.version = c.version
             WHERE c.doc_id = ? AND c.version = ? AND cv.model_key = ? AND cv.index_version = ?`
          )
          .all(docId, version, storedVectorKey, storedVectorVersion) as unknown as Array<{
          content_hash: string
          dim: number
          vector: Uint8Array
          updated_at: string
        }>
        for (const old of oldRows) {
          if (!copiedVectors.has(old.content_hash)) {
            copiedVectors.set(old.content_hash, {
              dim: Number(old.dim) || 0,
              vector: old.vector,
              updated_at: old.updated_at
            })
          }
        }
      }
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db
          .prepare('DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE doc_id = ? AND version = ?)')
          .run(docId, version)
        this.db.prepare('DELETE FROM chunk_vectors WHERE doc_id = ? AND version = ?').run(docId, version)
        this.db.prepare('DELETE FROM chunks WHERE doc_id = ? AND version = ?').run(docId, version)
        const insertChunk = this.db.prepare(
          'INSERT INTO chunks(doc_id, version, chunk_kind, heading, step_no, text, entity_text, metadata_json, content_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        const insertFts = this.db.prepare(
          'INSERT INTO chunks_fts(rowid, title, aliases, entity, heading, text) VALUES (?, ?, ?, ?, ?, ?)'
        )
        const insertVector = this.db.prepare(
          `INSERT INTO chunk_vectors(chunk_id, doc_id, version, model_key, index_version, dim, vector, content_hash, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        const insertedChunks: Array<{ id: number; hash: string }> = []
        for (const chunk of chunks) {
          const chunkHash = hashText(chunk.text)
          const res = insertChunk.run(
            docId,
            version,
            chunk.kind,
            chunk.heading,
            chunk.stepNo == null ? null : chunk.stepNo,
            chunk.text,
            entityText,
            JSON.stringify({ heading: chunk.heading, stepNo: chunk.stepNo }),
            chunkHash
          )
          const chunkId = Number(res.lastInsertRowid)
          insertFts.run(
            chunkId,
            row.title,
            aliasesText,
            entityText,
            chunk.heading,
            chunk.text
          )
          insertedChunks.push({ id: chunkId, hash: chunkHash })
        }
        if (storedVectorKey && storedVectorVersion === EMBEDDING_INDEX_VERSION) {
          for (const chunk of insertedChunks) {
            const old = copiedVectors.get(chunk.hash)
            if (!old) continue
            insertVector.run(
              chunk.id,
              docId,
              version,
              storedVectorKey,
              storedVectorVersion,
              old.dim,
              old.vector,
              chunk.hash,
              old.updated_at
            )
          }
        }
        this.pruneDerivedForNonCurrentVersions(docId)
        this.db.exec('COMMIT')
      } catch (e) {
        try {
          this.db.exec('ROLLBACK')
        } catch {}
        throw e
      }
      const job = this.upsertJob(docId, version, 'ready', 'fts')
      this.enqueueEmbeddingDoc(docId, version)
      return job
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      this.log?.(`kb index failed doc=${docId} v=${version}: ${message}`)
      return this.upsertJob(docId, version, 'failed', 'index', message)
    }
  }

  private summarySql(where = '', order = '', limit = ''): string {
    return (
      `SELECT d.id, d.kind, d.folder_id, d.current_version,` +
      ` cv.title, cv.slug, cv.entity_id, cv.scope, cv.source, cv.source_url, cv.aliases_json, cv.tags_json,` +
      ` cv.created_at AS version_created_at, cv.updated_at AS version_updated_at,` +
      ` d.created_at AS doc_created_at, d.updated_at AS doc_updated_at,` +
      ` ij.status AS ij_status, ij.stage AS ij_stage, ij.error AS ij_error, ij.attempts AS ij_attempts, ij.updated_at AS ij_updated_at` +
      ` FROM documents d` +
      ` JOIN document_versions cv ON cv.doc_id = d.id AND cv.version = d.current_version` +
      ` LEFT JOIN index_jobs ij ON ij.doc_id = d.id AND ij.version = d.current_version` +
      (where ? ` WHERE ${where}` : '') +
      (order ? ` ORDER BY ${order}` : '') +
      (limit ? ` LIMIT ${limit}` : '')
    )
  }

  private toSummary(row: SummaryRow): DocumentSummary {
    const aliases = parseList(row.aliases_json)
    const tags = parseList(row.tags_json)
    const current = Number(row.current_version)
    const currentJob: IndexJobInfo = {
      status: row.ij_status || 'pending',
      stage: row.ij_stage || '',
      ...(row.ij_error ? { error: row.ij_error } : {}),
      attempts: Number(row.ij_attempts || 0),
      ...(row.ij_updated_at ? { updatedAt: row.ij_updated_at } : {})
    }
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      slug: row.slug,
      folderId: row.folder_id || null,
      folderPath: this.folderPath(row.folder_id),
      entityId: row.entity_id,
      entityName: this.entityName(row.entity_id),
      scope: row.scope,
      currentVersion: current,
      source: row.source,
      ...(row.source_url ? { sourceUrl: row.source_url } : {}),
      aliases,
      tags,
      createdAt: row.doc_created_at,
      updatedAt: row.doc_updated_at,
      index: currentJob
    }
  }

  private versionInfo(row: VersionRow, doc: DocRow): VersionInfo {
    const content = this.rowToExisting(row)
    return {
      ...content,
      version: Number(row.version),
      current: Number(row.version) === Number(doc.current_version),
      slug: row.slug,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      parseStatus: row.parse_status,
      ...(row.parse_error ? { parseError: row.parse_error } : {}),
      ...(row.parse_warning ? { parseWarning: row.parse_warning } : {}),
      index: this.jobInfo(this.getJobRow(row.doc_id, row.version)),
      contentHash: row.content_hash,
      originalFiles: this.listOriginals(row.doc_id, row.version)
    }
  }

  private getSummary(id: string): DocumentSummary | null {
    const rows = this.db
      .prepare(this.summarySql('d.id = ?', '', '1'))
      .all(String(id)) as unknown as SummaryRow[]
    return rows[0] ? this.toSummary(rows[0]) : null
  }

  listDocuments(filters: KnowledgeListFilters = {}): DocumentSummary[] {
    const where: string[] = []
    const params: Array<string | number> = []
    if (filters.kind) {
      where.push('cv.kind = ?')
      params.push(filters.kind)
    }
    if (filters.entityId) {
      where.push('cv.entity_id = ?')
      params.push(filters.entityId)
    }
    if (filters.folderId) {
      where.push('d.folder_id = ?')
      params.push(filters.folderId)
    }
    if (filters.source) {
      where.push('cv.source = ?')
      params.push(filters.source)
    }
    const q = String(filters.query || '').trim()
    if (q) {
      const pattern =
        '%' + q.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_') + '%'
      where.push("(cv.title LIKE ? ESCAPE '\\' OR cv.aliases_json LIKE ? ESCAPE '\\' OR cv.markdown LIKE ? ESCAPE '\\')")
      params.push(pattern, pattern, pattern)
    }
    const limit = Math.max(1, Math.min(500, Math.floor(Number(filters.limit) || 500)))
    const order = 'd.updated_at DESC'
    const sql = this.summarySql(where.length ? where.join(' AND ') : '', order, String(limit))
    const rows = this.db.prepare(sql).all(...params) as unknown as SummaryRow[]
    return rows.map((r) => this.toSummary(r))
  }

  getDocument(id: string): DocumentDetail {
    const doc = this.getDocRow(id)
    if (!doc) throw new KnowledgeError('知识文档不存在', 'not-found')
    const summary = this.getSummary(id)
    if (!summary) throw new KnowledgeError('知识文档不存在', 'not-found')
    const versions = this.getVersionRows(id).map((row) => this.versionInfo(row, doc))
    const duplicates = this.db
      .prepare(
        this.summarySql(
          'd.id != ? AND cv.entity_id = ? AND cv.title = ?',
          'd.updated_at DESC',
          '10'
        )
      )
      .all(id, summary.entityId, summary.title) as unknown as SummaryRow[]
    return {
      ...summary,
      versions,
      ...(duplicates.length
        ? { warnings: [`同一实体下还有 ${duplicates.length} 篇同名文档；当前保存为另一篇，没有覆盖。`] }
        : {})
    }
  }

  /** 查找同一文件夹内、同一来源网址的网页文档；用于阻止重复添加链接。 */
  findWebDocumentByUrl(sourceUrl: string, folderId: string | null = null): DocumentDetail | null {
    const url = String(sourceUrl || '').trim()
    if (!url) return null
    const row = this.db
      .prepare(
        `SELECT d.id AS id
         FROM documents d
         JOIN document_versions v ON v.doc_id = d.id AND v.version = d.current_version
         WHERE v.source = 'web' AND v.source_url = ? AND COALESCE(d.folder_id, '') = ?
         ORDER BY d.updated_at DESC
         LIMIT 1`
      )
      .get(url, folderId || '') as { id?: string } | undefined
    return row && row.id ? this.getDocument(row.id) : null
  }

  private createWithPrepared(
    prepared: PreparedContent,
    opts: {
      docId?: string
      originalFiles?: OriginalFileInput[]
      version?: number
      createdAt?: string
      updatedAt?: string
    } = {}
  ): DocumentDetail {
    const docId = opts.docId || this.newDocId()
    const version = opts.version || 1
    if (this.getDocRow(docId)) throw new KnowledgeError('文档 id 已存在', 'duplicate-id')
    if (version !== 1) throw new KnowledgeError('新文档版本必须从 1 开始')
    const now = opts.createdAt || this.now()
    const slug = slugify(prepared.title)
    this.writeOriginalFiles(docId, version, opts.originalFiles)
    this.writeVersionFile(docId, version, prepared, {
      slug,
      createdAt: now,
      updatedAt: opts.updatedAt || now
    })
    try {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db
          .prepare('INSERT INTO documents(id, kind, folder_id, created_at, updated_at, current_version) VALUES (?, ?, ?, ?, ?, ?)')
          .run(docId, prepared.kind, prepared.folderId, now, now, version)
        this.insertVersionRow(docId, version, prepared, {
          slug,
          now
        })
        this.db.exec('COMMIT')
      } catch (e) {
        try {
          this.db.exec('ROLLBACK')
        } catch {}
        throw e
      }
    } catch (e) {
      try {
        fs.rmSync(this.versionFilePath(docId, version), { force: true })
        fs.rmSync(this.originalDir(docId, version), { recursive: true, force: true })
      } catch {}
      throw e
    }
    this.indexVersionSafe(docId, version)
    return this.getDocument(docId)
  }

  async createDocument(input: CreateDocumentInput): Promise<DocumentDetail> {
    const prepared = this.prepare(input)
    return this.createWithPrepared(prepared, {
      originalFiles: input.originalFiles
    })
  }

  async updateDocument(id: string, input: UpdateDocumentInput): Promise<DocumentDetail> {
    const doc = this.getDocRow(id)
    if (!doc) throw new KnowledgeError('知识文档不存在', 'not-found')
    const current = this.getVersionRow(id, doc.current_version)
    if (!current) throw new KnowledgeError('当前版本不存在', 'not-found')
    const existing = this.rowToExisting(current)
    const prepared = this.prepare(input, existing, doc.folder_id)
    const version = Number(doc.current_version) + 1
    const now = this.now()
    const slug = slugify(prepared.title)
    this.writeOriginalFiles(id, version, input.originalFiles)
    this.writeVersionFile(id, version, prepared, {
      slug,
      createdAt: now,
      updatedAt: now
    })
    try {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.insertVersionRow(id, version, prepared, { slug, now })
        this.db
          .prepare(
            'UPDATE documents SET current_version = ?, kind = ?, folder_id = ?, updated_at = ? WHERE id = ?'
          )
          .run(version, prepared.kind, prepared.folderId, now, id)
        this.db.exec('COMMIT')
      } catch (e) {
        try {
          this.db.exec('ROLLBACK')
        } catch {}
        throw e
      }
    } catch (e) {
      try {
        fs.rmSync(this.versionFilePath(id, version), { force: true })
        fs.rmSync(this.originalDir(id, version), { recursive: true, force: true })
      } catch {}
      throw e
    }
    this.indexVersionSafe(id, version)
    return this.getDocument(id)
  }

  /** 文件移动到另一个文件夹：元数据变更，不生成内容版本；刷新实体/作用域与规范 Markdown。 */
  moveDocument(id: string, folderId: string | null): DocumentDetail {
    const key = String(id || '').trim()
    const doc = this.getDocRow(key)
    if (!doc) throw new KnowledgeError('知识文档不存在', 'not-found')
    const target = folderId ? String(folderId).trim() || null : null
    if (target && !this.getFolderRow(target)) throw new KnowledgeError('文件夹不存在', 'folder-not-found')
    const currentFolder = doc.folder_id || null
    if (target === currentFolder) return this.getDocument(key)
    const version = Number(doc.current_version)
    const row = this.getVersionRow(key, version)
    if (!row) throw new KnowledgeError('当前版本不存在', 'not-found')
    const entityId = target ? this.entityIdForFolder(target) || GENERAL_ENTITY_ID : GENERAL_ENTITY_ID
    const scope = scopeForEntity(this.entities.find((e) => e.id === entityId))
    const existing = this.rowToExisting(row)
    const prepared: PreparedContent = {
      ...existing,
      folderId: target,
      entityId,
      scope
    }
    const now = this.now()
    this.writeVersionFile(key, version, prepared, {
      slug: row.slug,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      parseStatus: row.parse_status,
      ...(row.parse_error ? { parseError: row.parse_error } : {}),
      ...(row.parse_warning ? { parseWarning: row.parse_warning } : {})
    })
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('UPDATE documents SET folder_id = ?, updated_at = ? WHERE id = ?').run(target, now, key)
      if (row.entity_id !== entityId || row.scope !== scope) {
        this.db
          .prepare('UPDATE document_versions SET entity_id = ?, scope = ? WHERE doc_id = ? AND version = ?')
          .run(entityId, scope, key, version)
      }
      this.db.exec('COMMIT')
    } catch (e) {
      try {
        this.db.exec('ROLLBACK')
      } catch {}
      throw e
    }
    if (row.entity_id !== entityId || row.scope !== scope) this.indexVersionSafe(key, version)
    return this.getDocument(key)
  }

  async deleteDocument(id: string): Promise<{ warnings: string[] }> {
    const doc = this.getDocRow(id)
    if (!doc) throw new KnowledgeError('知识文档不存在', 'not-found')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare('DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE doc_id = ?)')
        .run(id)
      this.db.prepare('DELETE FROM chunk_vectors WHERE doc_id = ?').run(id)
      this.db.prepare('DELETE FROM chunks WHERE doc_id = ?').run(id)
      this.db.prepare('DELETE FROM document_steps WHERE doc_id = ?').run(id)
      this.db.prepare('DELETE FROM index_jobs WHERE doc_id = ?').run(id)
      this.db.prepare('DELETE FROM document_versions WHERE doc_id = ?').run(id)
      this.db.prepare('DELETE FROM documents WHERE id = ?').run(id)
      this.db.exec('COMMIT')
    } catch (e) {
      try {
        this.db.exec('ROLLBACK')
      } catch {}
      throw e
    }
    const warnings: string[] = []
    for (const dir of [this.docDir(id), path.join(this.root, 'original', id), path.join(this.root, 'assets', id)]) {
      try {
        if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true })
      } catch (e) {
        warnings.push(`文件删除失败：${e instanceof Error ? e.message : String(e)}`)
      }
    }
    return { warnings }
  }

  search(options: SearchOptions): SearchResponse {
    const response = searchKnowledge(
      { db: this.db, entities: this.entities, log: this.log, scoring: this.scoring },
      options
    )
    return this.attachProcedureDetails(response, options)
  }

  getSearchScoringConfig(): SearchScoringConfig {
    return this.scoring
  }

  buildScopeStack(entityId: string | undefined, includeHosts = true, includeGeneral = true): string[] {
    if (!entityId) return []
    return buildScopeIds([entityId], this.entities, includeHosts, includeGeneral)
  }

  retryIndex(id: string, version?: number): IndexJobInfo {
    const doc = this.getDocRow(id)
    if (!doc) throw new KnowledgeError('知识文档不存在', 'not-found')
    const v = version == null ? Number(doc.current_version) : Number(version)
    const row = this.getVersionRow(id, v)
    if (!row) throw new KnowledgeError('版本不存在', 'not-found')
    if (v !== Number(doc.current_version)) {
      throw new KnowledgeError('只能重建当前版本的索引', 'not-current-version')
    }
    return this.indexVersionSafe(id, v)
  }

  private inputFromParsed(
    parsed: ParsedImport,
    kind: KnowledgeKind,
    folderId: string | null,
    source: KnowledgeSource,
    originalFiles: OriginalFileInput[]
  ): CreateDocumentInput {
    const m = parsed.metadata
    return {
      title: parsed.title || fallbackTitle(parsed.body, parsed.filename),
      kind,
      folderId,
      source,
      body: parsed.body,
      aliases: m.aliases,
      tags: m.tags,
      ...(m.sourceUrl ? { sourceUrl: m.sourceUrl } : {}),
      ...(m.sources.length ? { sources: m.sources } : {}),
      ...(m.applicability ? { applicability: m.applicability } : {}),
      ...(m.goal ? { goal: m.goal } : {}),
      ...(m.prerequisites ? { prerequisites: m.prerequisites } : {}),
      ...(m.validation ? { validation: m.validation } : {}),
      ...(m.pitfalls ? { pitfalls: m.pitfalls } : {}),
      ...(m.shortcuts ? { shortcuts: m.shortcuts } : {}),
      ...(m.uiAnchors?.length ? { uiAnchors: m.uiAnchors } : {}),
      ...(kind === 'procedure' && m.steps?.length ? { steps: m.steps } : {}),
      ...(parsed.parseWarning ? { parseWarning: parsed.parseWarning } : {}),
      extra: m.extra,
      originalFiles
    }
  }

  private resultFromDetail(
    detail: DocumentDetail,
    originalFiles: OriginalFileInput[],
    note?: string
  ): ImportResult {
    const version = detail.versions.find((v) => v.current) || detail.versions[0]
    return {
      ok: true,
      documentId: detail.id,
      title: detail.title,
      kind: detail.kind,
      entityId: detail.entityId,
      parseStatus: version?.parseStatus || 'ok',
      index: detail.index,
      ...(note ? { status: note } : {})
    }
  }

  findImportFileConflicts(
    paths: string[],
    choices: { folderId?: string | null } = {}
  ): ImportFileConflict[] {
    const folderId = String(choices.folderId || '').trim() || null
    const files: Array<{ path: string; filename: string; key: string }> = []
    const keys = new Set<string>()
    for (const raw of paths) {
      const abs = path.resolve(String(raw || ''))
      const ext = path.extname(abs).toLowerCase()
      if (!ALLOWED_IMPORT_EXTS.has(ext)) continue
      const filename = path.basename(abs)
      const key = filename.toLowerCase()
      files.push({ path: raw, filename, key })
      keys.add(key)
    }
    if (!files.length) return []
    const rows = this.db
      .prepare(
        `SELECT d.id, d.folder_id, d.updated_at, cv.title
         FROM documents d
         JOIN document_versions cv ON cv.doc_id = d.id AND cv.version = d.current_version`
      )
      .all() as unknown as Array<{
      id: string
      folder_id: string | null
      updated_at: string
      title: string
    }>
    const byKey = new Map<string, Array<{ documentId: string; title: string; updatedAt: string }>>()
    for (const row of rows) {
      if ((row.folder_id || null) !== folderId) continue
      for (const name of this.allOriginalFileNames(row.id)) {
        const key = path.basename(name).toLowerCase()
        if (!keys.has(key)) continue
        const list = byKey.get(key) || []
        if (!list.some((item) => item.documentId === row.id)) {
          list.push({ documentId: row.id, title: row.title, updatedAt: row.updated_at })
        }
        byKey.set(key, list)
      }
    }
    const out: ImportFileConflict[] = []
    for (const file of files) {
      const matches = byKey.get(file.key)
      if (!matches?.length) continue
      const newest = matches.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
      out.push({
        path: file.path,
        filename: file.filename,
        documentId: newest.documentId,
        title: newest.title,
        duplicateCount: matches.length
      })
    }
    return out
  }

  async importFile(filePath: string, choices: ImportChoices = {}): Promise<ImportResult> {
    const abs = path.resolve(String(filePath || ''))
    let stat: fs.Stats
    try {
      stat = fs.statSync(abs)
    } catch {
      return { ok: false, error: '找不到文件' }
    }
    if (!stat.isFile()) return { ok: false, error: '不是文件' }
    const ext = path.extname(abs).toLowerCase()
    if (!ALLOWED_IMPORT_EXTS.has(ext)) return { ok: false, error: `不支持的文件格式：${ext || '无扩展名'}` }
    if (stat.size > MAX_IMPORT_BYTES) {
      return { ok: false, error: `文件超过 ${Math.round(MAX_IMPORT_BYTES / 1024 / 1024)}MB 上限；未复制，原件仍在原位置` }
    }
    const filename = path.basename(abs)
    const kindChoice = choices.kind || 'auto'
    const folderId = choices.folderId || null
    const overwriteId = String(choices.overwriteDocumentId || '').trim()
    let overwrite: DocumentDetail | null = null
    if (overwriteId) {
      const row = this.getDocRow(overwriteId)
      if (!row) return { ok: false, error: '要覆盖的文档不存在' }
      if ((row.folder_id || null) !== folderId) {
        return { ok: false, error: '目标文件夹与要覆盖的文档不一致' }
      }
      overwrite = this.getDocument(overwriteId)
    }
    let parsed: ParsedImport | null = null
    let parseError = ''
    try {
      parsed = await parseImportFile(abs, { ocrTempDir: path.join(this.root, 'rebuild', 'ocr-tmp') })
    } catch (e) {
      parseError = e instanceof Error ? e.message : String(e)
    }
    try {
      if (!parsed) {
        if (overwrite) {
          const kind: KnowledgeKind = kindChoice === 'auto' ? overwrite.kind : kindChoice
          const detail = await this.updateDocument(overwrite.id, {
            title: overwrite.title,
            kind,
            folderId: overwrite.folderId,
            source: overwrite.source,
            body: '',
            aliases: overwrite.aliases,
            tags: overwrite.tags,
            steps: [],
            parseStatus: 'failed',
            parseError,
            originalFiles: [{ filename, path: abs }]
          })
          return this.resultFromDetail(detail, [{ filename, path: abs }])
        }
        const kind: KnowledgeKind = kindChoice === 'auto' ? 'note' : kindChoice
        const prepared = this.prepare(
          {
            title: titleFromFilename(filename),
            kind,
            folderId,
            source: choices.source || 'import',
            body: '',
            aliases: [],
            tags: [],
            parseStatus: 'failed',
            parseError,
            originalFiles: [{ filename, path: abs }]
          },
          undefined
        )
        if (prepared.kind === 'procedure') {
          // 解析失败的流程草稿不生成假步骤；保留原件，等待用户修正/重新导入。
          prepared.steps = []
        }
        const detail = this.createWithPrepared(prepared, {
          originalFiles: [{ filename, path: abs }]
        })
        return this.resultFromDetail(detail, [{ filename, path: abs }])
      }
      const kind: KnowledgeKind =
        kindChoice !== 'auto' ? kindChoice : parsed.kindHint || detectKind(parsed.body)
      const originals = [{ filename, path: abs }]
      if (overwrite) {
        const input = this.inputFromParsed(parsed, kind, overwrite.folderId, overwrite.source, originals)
        const detail = await this.updateDocument(overwrite.id, {
          ...input,
          title: overwrite.title,
          folderId: overwrite.folderId,
          aliases: overwrite.aliases,
          tags: overwrite.tags,
          source: overwrite.source
        })
        return this.resultFromDetail(detail, originals)
      }
      const input = this.inputFromParsed(parsed, kind, folderId, choices.source || 'import', [
        { filename, path: abs }
      ])
      let detail: DocumentDetail
      try {
        detail = await this.createDocument(input)
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
      return this.resultFromDetail(detail, input.originalFiles || [])
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  async importWebContent(
    input: {
      url: string
      finalUrl?: string
      title: string
      markdown: string
      fetchedAt?: string
    },
    choices: ImportChoices = {}
  ): Promise<ImportResult> {
    const url = String(input.url || '').trim()
    const finalUrl = String(input.finalUrl || url).trim()
    const markdown = String(input.markdown || '').trim()
    if (!markdown) return { ok: false, error: '网页没有正文' }
    const fetchedAt = input.fetchedAt || this.now()
    let parsed: ParsedImport
    try {
      const rawTitle = cleanLine(input.title) || fallbackTitle(markdown, url)
      parsed = {
        title: /\.(?:md|markdown)$/i.test(rawTitle) ? rawTitle : `${rawTitle}.md`,
        body: markdown,
        metadata: { aliases: [], tags: [], sources: [], extra: {} },
        filename: 'web.md'
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
    const kind: KnowledgeKind =
      !choices.kind || choices.kind === 'auto' ? detectKind(parsed.body) : choices.kind
    const originalFiles: OriginalFileInput[] = [
      { filename: `web-${Date.now()}.md`, text: markdown }
    ]
    try {
      const detail = await this.createDocument({
        title: parsed.title,
        kind,
        folderId: choices.folderId || null,
        source: choices.source || 'web',
        body: parsed.body,
        aliases: [],
        tags: [],
        sourceUrl: finalUrl,
        sources: [
          {
            url: finalUrl,
            title: parsed.title,
            fetchedAt,
            quote: markdown.slice(0, 300).replace(/\s+/g, ' ').trim()
          }
        ],
        originalFiles
      })
      return this.resultFromDetail(detail, originalFiles)
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  rebuildIndex(opts: { fromFiles?: boolean } = {}): IndexRebuildReport {
    const fromFiles = opts.fromFiles !== false
    return fromFiles ? this.rebuildFromFiles() : this.rebuildFromDatabase()
  }

  private rebuildFromDatabase(): IndexRebuildReport {
    const errors: string[] = []
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('DELETE FROM chunks_fts').run()
      this.db.prepare('DELETE FROM chunk_vectors').run()
      this.db.prepare('DELETE FROM chunks').run()
      this.db.prepare('DELETE FROM index_jobs').run()
      this.db.exec('COMMIT')
    } catch (e) {
      try {
        this.db.exec('ROLLBACK')
      } catch {}
      throw e
    }
    const versions = this.db
      .prepare('SELECT id AS doc_id, current_version AS version FROM documents ORDER BY id')
      .all() as unknown as Array<{ doc_id: string; version: number }>
    let chunks = 0
    for (const v of versions) {
      const job = this.indexVersionSafe(v.doc_id, Number(v.version))
      if (job.status !== 'ready') errors.push(`${v.doc_id} v${v.version}: ${job.error || job.status}`)
    }
    chunks = Number((this.db.prepare('SELECT count(*) AS c FROM chunks').get() as { c?: number })?.c || 0)
    return { documents: versions.length, versions: versions.length, chunks, errors }
  }

  private rebuildFromFiles(): IndexRebuildReport {
    const docsDir = path.join(this.root, 'documents')
    const errors: string[] = []
    const scanned: Array<{
      docId: string
      version: number
      prepared: PreparedContent
      slug: string
      createdAt: string
      updatedAt: string
    }> = []
    const dirs = fs.existsSync(docsDir)
      ? fs.readdirSync(docsDir, { withFileTypes: true }).filter((d) => d.isDirectory())
      : []
    for (const dir of dirs) {
      const docId = dir.name
      const files = fs
        .readdirSync(path.join(docsDir, docId), { withFileTypes: true })
        .filter((f) => f.isFile() && /^v(\d+)\.md$/.test(f.name))
      if (!files.length) {
        errors.push(`${docId}: 没有 v<版本>.md 文件`)
        continue
      }
      for (const file of files) {
        const fileVersion = Number(file.name.match(/^v(\d+)\.md$/)![1])
        try {
          const text = fs.readFileSync(path.join(docsDir, docId, file.name), 'utf8')
          const split = splitFrontmatter(text)
          const meta = metaFromFrontmatter(split.data)
          const rawVersion = split.data.version == null ? fileVersion : Number(split.data.version)
          if (Number(rawVersion) !== fileVersion) throw new Error(`frontmatter 版本 ${rawVersion} 与文件名 v${fileVersion} 不一致`)
          const fileId = String(split.data.id ?? docId).trim()
          if (fileId !== docId) throw new Error(`frontmatter id ${fileId} 与目录 ${docId} 不一致`)
          const createdAt = String(split.data.created_at ?? new Date().toISOString())
          const updatedAt = String(split.data.updated_at ?? createdAt)
          const parseStatus: 'ok' | 'failed' = split.data.parse_status === 'failed' ? 'failed' : 'ok'
          const parseError = split.data.parse_error ? String(split.data.parse_error) : undefined
          const parseWarning = split.data.parse_warning ? String(split.data.parse_warning) : undefined
          const kind: KnowledgeKind = meta.kind || detectKind(split.body)
          const rawFolderId = split.data.folder_id ? String(split.data.folder_id).trim() : ''
          const folderId = rawFolderId && this.getFolderRow(rawFolderId) ? rawFolderId : null
          let entityId = (folderId && this.entityIdForFolder(folderId)) || meta.entityId || GENERAL_ENTITY_ID
          entityId = validateEntityId(entityId, this.entities)
          const bodyRaw = split.body.trim()
          const title = meta.title || fallbackTitle(bodyRaw, file.name)
          let steps = normalizeSteps(meta.steps)
          let goal = meta.goal || ''
          let prerequisites = meta.prerequisites || ''
          let applicability = meta.applicability || ''
          let validation = meta.validation || ''
          let pitfalls = meta.pitfalls || ''
          let shortcuts = meta.shortcuts || ''
          if (kind === 'procedure') {
            const extracted = !steps.length && bodyRaw ? extractProcedureFromBody(bodyRaw) : null
            if (extracted) {
              steps = extracted.steps
              goal = goal || extracted.goal || ''
              prerequisites = prerequisites || extracted.prerequisites || ''
              applicability = applicability || extracted.applicability || ''
              validation = validation || extracted.validation || ''
              pitfalls = pitfalls || extracted.pitfalls || ''
              shortcuts = shortcuts || extracted.shortcuts || ''
            }
          }
          const body = bodyRaw
          const prepared: PreparedContent = {
            title,
            kind,
            folderId,
            entityId,
            scope: scopeForEntity(this.entities.find((e) => e.id === entityId)),
            aliases: meta.aliases,
            tags: meta.tags,
            source: meta.source || 'manual',
            ...(meta.sourceUrl ? { sourceUrl: meta.sourceUrl } : {}),
            ...(meta.sources.length ? { sources: meta.sources } : {}),
            ...(applicability ? { applicability } : {}),
            ...(goal ? { goal } : {}),
            ...(prerequisites ? { prerequisites } : {}),
            ...(validation ? { validation } : {}),
            ...(pitfalls ? { pitfalls } : {}),
            ...(shortcuts ? { shortcuts } : {}),
            ...(meta.uiAnchors?.length ? { uiAnchors: meta.uiAnchors } : {}),
            ...(kind === 'procedure' ? { steps } : {}),
            ...(split.data.fetched_at ? { fetchedAt: String(split.data.fetched_at) } : {}),
            body,
            extra: meta.extra,
            parseStatus,
            ...(parseError ? { parseError } : {}),
            ...(parseWarning ? { parseWarning } : {})
          }
          scanned.push({
            docId,
            version: fileVersion,
            prepared,
            slug: String(split.data.slug || slugify(title)),
            createdAt,
            updatedAt
          })
        } catch (e) {
          errors.push(`${docId}/${file.name}: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
    }
    if (errors.length) {
      throw new KnowledgeError(`从 Markdown 重建失败，数据库未改动：${errors.slice(0, 5).join('；')}`, 'rebuild-failed')
    }
    if (!scanned.length) {
      throw new KnowledgeError('documents 目录里没有可重建的 v<版本>.md 文件', 'rebuild-empty')
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('DELETE FROM chunks_fts').run()
      this.db.prepare('DELETE FROM chunk_vectors').run()
      this.db.prepare('DELETE FROM chunks').run()
      this.db.prepare('DELETE FROM document_steps').run()
      this.db.prepare('DELETE FROM index_jobs').run()
      this.db.prepare('DELETE FROM document_versions').run()
      this.db.prepare('DELETE FROM documents').run()
      const byDoc = new Map<string, typeof scanned>()
      for (const item of scanned) {
        const list = byDoc.get(item.docId) || []
        list.push(item)
        byDoc.set(item.docId, list)
      }
      for (const [docId, versions] of byDoc) {
        versions.sort((a, b) => a.version - b.version)
        const current = versions[versions.length - 1]
        const created = versions.map((v) => v.createdAt).sort()[0]
        const updated = versions.map((v) => v.updatedAt).sort().slice(-1)[0]
        this.db
          .prepare(
            'INSERT INTO documents(id, kind, folder_id, created_at, updated_at, current_version) VALUES (?, ?, ?, ?, ?, ?)'
          )
          .run(
            docId,
            current.prepared.kind,
            current.prepared.folderId,
            created,
            updated,
            current.version
          )
        for (const v of versions) {
          this.insertVersionRow(docId, v.version, v.prepared, {
            slug: v.slug,
            now: v.createdAt
          })
          this.db.prepare('UPDATE document_versions SET updated_at = ? WHERE doc_id = ? AND version = ?').run(
            v.updatedAt,
            docId,
            v.version
          )
        }
        this.db.prepare('UPDATE documents SET updated_at = ? WHERE id = ?').run(updated, docId)
      }
      this.db.exec('COMMIT')
    } catch (e) {
      try {
        this.db.exec('ROLLBACK')
      } catch {}
      throw e
    }
    const currentVersions = this.db
      .prepare('SELECT id AS doc_id, current_version AS version FROM documents ORDER BY id')
      .all() as unknown as Array<{ doc_id: string; version: number }>
    for (const item of currentVersions) {
      const job = this.indexVersionSafe(item.doc_id, Number(item.version))
      if (job.status !== 'ready') errors.push(`${item.doc_id} v${item.version}: ${job.error || job.status}`)
    }
    const chunks = Number((this.db.prepare('SELECT count(*) AS c FROM chunks').get() as { c?: number })?.c || 0)
    return {
      documents: currentVersions.length,
      versions: currentVersions.length,
      chunks,
      errors
    }
  }
}
