/** 阶段 2 操作知识库的公共类型。知识库与规范实体目录（src/knowledge）分开，但共用实体 id。 */

export type KnowledgeKind = 'note' | 'procedure'

export type KnowledgeSource = 'manual' | 'import' | 'oral' | 'web' | 'observation'

export type KnowledgeScope = 'general' | 'desktop' | 'web' | 'system' | 'game'

export type EntityType = 'desktop' | 'web' | 'system' | 'game'

export type IndexStatus = 'pending' | 'indexing' | 'ready' | 'failed' | 'stale'

export interface KnowledgeEntity {
  id: string
  name: string
  type: EntityType
  aliases: string[]
  hosts?: string[]
  urls?: string[]
  process?: string[]
  windows?: string[]
}

export interface SourceReference {
  title?: string
  url: string
  fetchedAt?: string
  /** 摘要/引用片段，外部资料只作参考。 */
  quote?: string
  /** 对应的 original/ 下相对路径，能保存原文时才有。 */
  originalFile?: string
}

export interface ProcedureStep {
  action: string
  observation: string
  branch?: string
  recovery?: string
  note?: string
}

export interface SearchProcedureDetail {
  goal?: string
  prerequisites?: string
  applicability?: string
  validation?: string
  pitfalls?: string
  shortcuts?: string
  uiAnchors?: string[]
  steps: ProcedureStep[]
}

/** 文档内容/元数据的统一结构；文件 frontmatter、数据库 JSON 都由它来。 */
export interface KnowledgeContent {
  title: string
  kind: KnowledgeKind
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
}

export interface OriginalFileInput {
  filename: string
  text?: string
  data?: Uint8Array
  /** 本地原件路径；给了就直接复制，不再把内容读进内存。 */
  path?: string
}

export interface CreateDocumentInput {
  title: string
  body?: string
  kind?: KnowledgeKind
  entityId?: string
  folderId?: string | null
  aliases?: string[]
  tags?: string[]
  source?: KnowledgeSource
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
  extra?: Record<string, unknown>
  originalFiles?: OriginalFileInput[]
  parseStatus?: 'ok' | 'failed'
  parseError?: string
  parseWarning?: string
}

export type UpdateDocumentInput = Partial<Omit<CreateDocumentInput, 'kind'>> & { kind?: KnowledgeKind }

export interface KnowledgeListFilters {
  query?: string
  kind?: KnowledgeKind | ''
  entityId?: string
  folderId?: string
  source?: KnowledgeSource | ''
  limit?: number
}

export interface FolderInfo {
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

export interface FolderCreateInput {
  name: string
  parentId?: string | null
  aliases?: string[]
}

export interface FolderUpdateInput {
  name?: string
  parentId?: string | null
  aliases?: string[]
  merge?: boolean
}

export interface FolderSearchHit extends FolderInfo {
  score: number
  channels: string[]
}

export interface IndexJobInfo {
  status: IndexStatus
  stage: string
  error?: string
  attempts: number
  updatedAt?: string
}

export interface VersionInfo extends KnowledgeContent {
  version: number
  current: boolean
  slug: string
  createdAt: string
  updatedAt: string
  parseStatus: 'ok' | 'failed'
  parseError?: string
  parseWarning?: string
  index: IndexJobInfo
  contentHash: string
  originalFiles: string[]
  /** 不能标为已验证的原因；仅在版本详情里返回。 */
  verificationError?: string
}

export interface DocumentSummary {
  id: string
  kind: KnowledgeKind
  title: string
  slug: string
  folderId: string | null
  folderPath: string
  entityId: string
  entityName: string
  scope: KnowledgeScope
  currentVersion: number
  source: KnowledgeSource
  sourceUrl?: string
  aliases: string[]
  tags: string[]
  createdAt: string
  updatedAt: string
  index: IndexJobInfo
}

export interface DocumentDetail extends DocumentSummary {
  versions: VersionInfo[]
  warnings?: string[]
}

export interface SearchOptions {
  query: string
  kind?: KnowledgeKind | ''
  scope?: KnowledgeScope | ''
  entityId?: string
  entityIds?: string[]
  includeHosts?: boolean
  includeGeneral?: boolean
  /** 每个作用域最多取几个文档；0/未给表示合并作用域后统一取 limit。 */
  perScopeLimit?: number
  limit?: number
  minScore?: number
  /** 是否取全部命中再按最终文档数截断；控制台文档列表使用，聊天/CUA 默认只取候选 Top-K。 */
  exhaustive?: boolean
  /** 是否按文件夹名/别名匹配并带出子树文档；默认开启。 */
  includeFolders?: boolean
  /** 是否附带命中流程文档的结构化摘要和完整步骤，供聊天/CUA 按顺序注入。 */
  includeProcedureDetail?: boolean
  /** 自动注入场景要求更强证据；只有词面/文件夹命中、多个词命中或高分向量命中才返回。 */
  requireStrongEvidence?: boolean
  /** 混合检索的查询向量；只和同一模型、同一索引版本的切片向量比较。 */
  vector?: VectorSearchOptions
  rerank?: KnowledgeReranker
}

export interface VectorSearchOptions {
  modelKey: string
  indexVersion: number
  vector: number[]
  minSimilarity?: number
  weight?: number
}

/** 独立重排先不接；留同步重排接口，后续有重排模型时在这里接。 */
export type KnowledgeReranker = (hits: SearchHit[]) => SearchHit[]

export interface SearchChunkHit {
  chunkId: number
  chunkKind: 'note' | 'procedure_summary' | 'procedure_step' | 'procedure_body'
  heading: string
  stepNo: number | null
  snippet: string
  text: string
  score: number
  channels: string[]
  matchedTerms: string[]
}

export interface SearchHit {
  docId: string
  title: string
  kind: KnowledgeKind
  entityId: string
  entityName: string
  scope: KnowledgeScope
  folderId: string | null
  folderPath: string
  version: number
  source: KnowledgeSource
  sourceUrl?: string
  updatedAt: string
  score: number
  channels: string[]
  matchedTerms: string[]
  snippet: string
  chunkKind: SearchChunkHit['chunkKind']
  heading: string
  stepNo: number | null
  chunks: SearchChunkHit[]
  /** 仅当 includeProcedureDetail 且命中流程文档时返回。 */
  procedure?: SearchProcedureDetail
}

export interface SearchResponse {
  query: string
  ftsTerms: string[]
  likeTerms: string[]
  results: SearchHit[]
  folders: FolderSearchHit[]
}

export type EmbeddingState = 'off' | 'ready' | 'stale' | 'rebuilding' | 'failed'

export interface EmbeddingStatus {
  status: EmbeddingState
  configured: boolean
  modelKey: string
  indexVersion: number
  totalChunks: number
  embeddedChunks: number
  error?: string
  updatedAt?: string
}

/** 知识库嵌入调用；联网和本地由主进程按模型页配置实现。 */
export interface EmbeddingProvider {
  modelKey: string
  /** 单次 embed 调用最多文本数；未提供时知识服务按内置批量处理。 */
  maxBatchSize?: number
  embed(texts: string[]): Promise<number[][]>
}

export interface ImportChoices {
  /** auto 表示按 frontmatter/明显信号识别；读不到时可退为普通知识。 */
  kind?: KnowledgeKind | 'auto'
  /** auto 表示用 frontmatter 或按文件名/标题唯一匹配；general 表示通用知识。 */
  entityId?: string | 'auto'
  folderId?: string | null
  source?: KnowledgeSource
  /** 覆盖导入时更新这份已有文档（由冲突预览确认后传入）。 */
  overwriteDocumentId?: string
}

export interface ImportFileConflict {
  path: string
  filename: string
  documentId: string
  title: string
  duplicateCount: number
}

export interface ImportResult {
  ok: boolean
  documentId?: string
  title?: string
  kind?: KnowledgeKind
  entityId?: string
  parseStatus?: 'ok' | 'failed'
  index?: IndexJobInfo
  error?: string
  status?: string
}

export interface IndexRebuildReport {
  documents: number
  versions: number
  chunks: number
  errors: string[]
}

export class KnowledgeError extends Error {
  code: string

  constructor(message: string, code = 'knowledge-error') {
    super(message)
    this.name = 'KnowledgeError'
    this.code = code
  }
}

export const GENERAL_ENTITY_ID = 'general'
export const GENERAL_ENTITY_NAME = '通用知识'

export const KIND_LABELS: Record<KnowledgeKind, string> = {
  note: '普通知识',
  procedure: '操作流程'
}

export const SOURCE_LABELS: Record<KnowledgeSource, string> = {
  manual: '手动',
  import: '导入',
  oral: '口述',
  web: '联网',
  observation: '看操作'
}

export const SCOPE_LABELS: Record<KnowledgeScope, string> = {
  general: '通用知识',
  desktop: '桌面应用',
  web: '网页应用',
  system: '系统应用',
  game: '游戏'
}
