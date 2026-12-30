import type { MemoryKind } from './lib/memoryKinds'

export interface Schedule {
  nightSleepStart: string
  nightSleepEnd: string
  napStart: string
  napEnd: string
  nightSleepEnabled: boolean
  napEnabled: boolean
}

export interface PermissionState {
  masterEnabled: boolean
  allowAllYellow: boolean
  sessionGrants: string[]
  creditCap: number
  creditThreshold: number
}

export interface RecordingState {
  enabled: boolean
  mode: 'screen' | 'target'
  systemAudio: boolean
  microphone: boolean
  active?: {
    taskId?: string
    startedAt?: string
    file?: string
    mode?: string
    sourceTitle?: string
  } | null
}

export interface SkinActionEntry {
  semantic: string
  id?: string
  file?: string
  src?: string
  previewSrc?: string
  seq?: SkinActionEntry[]
  label?: string
  name?: string
  holdStart?: number
  holdEnd?: number
  fallStart?: number
}

export interface SkinTriggerAuto {
  type: 'auto'
  weight: number
  minEnergy: number
  moodBias: number
  social: boolean
}

export interface SkinTriggerFestival {
  type: 'festival'
  holiday: string
  oncePerOccurrence?: boolean
}

export type SkinTrigger = SkinTriggerAuto | SkinTriggerFestival

export interface SkinCustomAction {
  id: string
  semantic: string
  name: string
  file?: string
  src?: string
  previewSrc?: string
  enabled?: boolean
  triggers?: SkinTrigger[]
  label?: string
}

export interface SkinDetail {
  ok: boolean
  error?: string
  skin?: {
    id: string
    name: string
    renderer: string
    isBuiltin: boolean
    editable: boolean
    canDelete: boolean
    thumbnailSrc?: string
  }
  core?: Record<string, SkinActionEntry[]>
  customActions?: SkinCustomAction[]
  festivals?: Array<{ id: string; name: string }>
}

export interface SkinVideoPick {
  ok: boolean
  canceled?: boolean
  path?: string
  name?: string
  size?: number
  duration?: number
  url?: string
  error?: string
}

export interface ActionLineJob {
  skinId: string
  skinName?: string
  running: boolean
  startedAt?: number
  finishedAt?: number | null
  total?: number
  generated?: number
  calls?: number
  batch?: number
  ok?: boolean | null
  error?: string
  seen?: boolean
}

export interface SkinManageResult {
  ok: boolean
  error?: string
  id?: string
  deleted?: string
  detail?: SkinDetail
}

export interface PetState {
  energy: number
  mood: number
  bond: number
  bondLevel: string
  sleeping: boolean
  sleepLabel: string
  nextScheduleAt: string
  nextSchedulePhase: 'awake' | 'nap' | 'night' | ''
  schedule: Schedule
  scale: number
  skin: string
  skins: Array<{
    id: string
    name: string
    isBuiltin?: boolean
    canEdit?: boolean
    canDelete?: boolean
    canRename?: boolean
  }>
  bubbleOpacity: number
  bubbleOffset: { x: number; y: number }
  bubbleSizeMode: 'follow' | 'manual'
  bubbleSize: number
  innerMonologueMode: 'off' | 'rules' | 'model'
  actionFrequency: number
  ttsEnabled: boolean
  ttsMuted: boolean
  ttsBusy?: boolean
  ttsRate: number
  ttsVolume: number
  ttsVoice: string
  chatSpeakReply: boolean
  interactionModelEnabled: boolean
  stickerModelEnabled: boolean
  permission?: PermissionState
  version: string
  dataDir: string
  personaName?: string
  preferCloud: boolean
  modelEnabled: boolean
  recording?: RecordingState
}

export interface PersonalDataExportOptions {
  config: boolean
  models: boolean
  apiKeys: boolean
  permissions: boolean
  persona: boolean
  memory: boolean
  knowledge: boolean
  stickers: boolean
  appCatalog: boolean
  runs: boolean
  logs: boolean
}

export interface DataTransferResult {
  ok: boolean
  canceled?: boolean
  error?: string
  code?: string
  needsPassphrase?: boolean
  filePath?: string
  sections?: string[]
  labels?: string[]
  fileCount?: number
  totalBytes?: number
  requiresPassphrase?: boolean
  providerKeyCount?: number
  warnings?: string[]
  prepared?: boolean
  restarting?: boolean
}

export interface ModelIntegrityFile {
  path: string
  expectedSize: number | null
  actualSize: number | null
  expectedSha256: string
  actualSha256: string
  status: 'ok' | 'missing' | 'mismatch' | 'invalid'
}

export interface ModelIntegrityStatus {
  state: 'checking' | 'ok' | 'failed'
  checkedAt: string
  error: string
  expected: number
  ok: number
  files: ModelIntegrityFile[]
}

export type VoiceInputPhase = 'idle' | 'recording' | 'transcribing'

export interface VoiceInputState {
  state: VoiceInputPhase
  ttsPlaying: boolean
  modelReady: boolean
  error?: string
}

export interface VoiceAudioMeta {
  id: string
  mime: string
  durationMs: number
}

export interface VoiceStartResult {
  ok: boolean
  error?: string
  code?: string
}

export interface VoiceStartOptions {
  partial?: boolean
}

export interface VoiceEndResult {
  ok: boolean
  text?: string
  error?: string
  canceled?: boolean
}

export interface PreviousRunInfo {
  unclean: boolean
  previous: null | {
    startedAt?: string
    pid?: number
    appVersion?: string
    invalid?: boolean
  }
}

export interface DiagnosticsState {
  ok: boolean
  appVersion: string
  electron: string
  node: string
  chrome: string
  platform: string
  arch: string
  dataDir: string
  appRoot: string
  mode: string
  modeLabel: string
  previousRun: PreviousRunInfo
  recoveredTasks: string[]
  modelIntegrity: ModelIntegrityStatus
}

export interface MemoryItem {
  id: number
  kind: string
  text: string
  tags: string
  importance: number
  source: string
  created_at: number
  last_used_at: number
}

export interface DailyItem {
  date: string
  status: string
  content: string
  attempts: number
  last_error: string
  updated_at: number
}

export type KbIndexStatus = 'pending' | 'indexing' | 'ready' | 'failed' | 'stale'

export interface KbFolder {
  id: string
  name: string
  parentId: string | null
  aliases: string[]
  entityId?: string | null
  entityName?: string
  isSystem: boolean
  path: string
  createdAt: string
  updatedAt: string
}

export interface KbImportConflict {
  path: string
  filename: string
  documentId: string
  title: string
  duplicateCount: number
}

export interface KbSourceRef {
  title?: string
  url: string
  fetchedAt?: string
  quote?: string
  originalFile?: string
}

export interface KbIndexJob {
  status: KbIndexStatus
  stage: string
  error?: string
  attempts: number
  updatedAt?: string
}

export interface KbVersion {
  version: number
  current: boolean
  slug: string
  title: string
  aliases: string[]
  tags: string[]
  source: string
  sourceUrl?: string
  sources?: KbSourceRef[]
  body: string
  createdAt: string
  updatedAt: string
  parseStatus: 'ok' | 'failed'
  parseError?: string
  parseWarning?: string
  index: KbIndexJob
  originalFiles: string[]
}

export interface KbDocSummary {
  id: string
  title: string
  folderId: string | null
  folderPath: string
  source: string
  sourceUrl?: string
  aliases: string[]
  tags: string[]
  createdAt: string
  updatedAt: string
  index: KbIndexJob
}

export interface KbDocDetail extends KbDocSummary {
  versions: KbVersion[]
  warnings?: string[]
}

export interface PersonaCard {
  id: string
  name: string
  description?: string
  personality?: string
  scenario?: string
  speechStyle?: string
  boundaries?: string[]
  exampleDialogue?: Array<{ user: string; assistant: string }>
  [key: string]: unknown
}

export interface PromptSet {
  intent: string
  chat: string
  task: string
  cua: string
  memory: string
  daily: string
  monologue: string
  interaction: string
  sticker: string
  research: string
}

export interface RunFile {
  name: string
  size: number
  mtime: number
  kind: 'image' | 'text' | 'video' | 'other' | 'group'
  runType?:
    | 'skill'
    | 'skill-group'
    | 'learn-summary'
    | 'learn-repair'
    | 'monologue'
    | 'action-lines'
    | 'daily-summary'
    | 'memory-consolidate'
    | 'task'
    | 'task-group'
    | 'evidence'
    | 'image'
    | 'video'
    | 'other'
  url: string
  title?: string
  ok?: boolean
  childCount?: number
  imageCount?: number
  children?: RunFile[]
}

export interface RunListResponse {
  items: RunFile[]
  total: number
  page: number
  pageSize: number
}

export interface RunningExecution {
  owner: 'skill' | 'task'
  id: string
  name?: string
  startedAt?: string
}

export interface QueuedTask {
  id: string
  text: string
  enqueuedAt: string
}

export interface TaskQueueState {
  ok: boolean
  running?: RunningExecution | null
  queued: QueuedTask[]
  pendingQuestion?: { taskId?: string; question?: string } | null
  error?: string
}

export interface RunChildrenResponse {
  ok: boolean
  children?: RunFile[]
  error?: string
}

export interface RunPreview {
  ok: boolean
  kind?: 'image' | 'text' | 'video'
  text?: string
  url?: string
  error?: string
}

export interface ReasoningLevel {
  level: string
  apiValue: string
}

export interface ModelProtocolInfo {
  id: string
  label: string
  hint?: string
  defaultReasoningLevels: ReasoningLevel[]
}

export interface ProviderDefaults {
  contextWindow?: number
  maxOutputTokens?: number
}

export interface ProviderPreset {
  id: string
  name: string
  protocol: string
  baseURL: string
  aliases?: string[]
  defaults?: ProviderDefaults
}

export interface ProviderInfo {
  id: string
  name: string
  protocol: string
  baseURL: string
  hasKey: boolean
  keyBroken?: boolean
  keyTail: string
}

export interface ModelInfo {
  id: string
  providerId: string
  model: string
  name: string
  reasoning: string
  reasoningLevels: ReasoningLevel[]
  contextWindow: number
  maxOutputTokens: number
  inputTypes: string[]
}

export interface ModelDraft {
  id?: string
  model: string
  name?: string
  reasoning?: string
  reasoningLevels?: ReasoningLevel[]
  contextWindow?: number
  maxOutputTokens?: number
  inputTypes?: string[]
}

export interface ProviderSaveInput {
  mode?: 'create' | 'edit'
  id?: string
  name: string
  protocol: string
  baseURL: string
  apiKey?: string
  models: ModelDraft[]
}

export interface ModelsConfig {
  providers: ProviderInfo[]
  models: ModelInfo[]
  routing: { online: string; local: string; visionOnline: string; visionLocal: string }
  routes: Record<string, string[]>
  modelEnabled: boolean
  preferCloud: boolean
  webSearch: {
    enabled: boolean
    provider: string
    providerId: string
    providers: Array<{ id: string; name: string; keyTail: string }>
    usage: { webSearch: number; webFetch: number }
  }
  limits: { inputTokens: number; outputTokens: number }
  budget: {
    inputTokens: number
    outputTokens: number
    maxPromptChars: number
    contextTokens: number
    maxOutputTokens: number
  }
  embedding?: {
    providers: Array<{ id: string; name: string; keyTail?: string; hasKey?: boolean }>
    online: {
      providerId: string
      model: string
      error?: string
    }
    local: {
      providerId: string
      model: string
      baseURL: string
      error?: string
    }
    customModels: string[]
    active: 'online' | 'local' | 'off' | string
    status?: {
      status: string
      configured: boolean
      modelKey: string
      indexVersion: number
      totalChunks: number
      embeddedChunks: number
      error?: string
      updatedAt?: string
    } | null
  }
  encryption: string
  protocols: ModelProtocolInfo[]
  presets: ProviderPreset[]
}

export interface ModelTest {
  ok: boolean
  status?: number
  latencyMs?: number
  reply?: string
  model?: string
  error?: string
}

export interface EmbeddingModelCandidates {
  ok: boolean
  error?: string
  local?: {
    baseURL: string
    models: string[]
    error?: string
  }
  online?: {
    providers: Array<{
      id: string
      name: string
      models: string[]
      error?: string
    }>
  }
}

export interface EmbeddingModelTarget {
  source: 'online' | 'local'
  providerId: string
}

export interface ModelAttempt {
  id: string
  name: string
  ok: boolean
  latencyMs?: number
  error?: string
}

export interface StickerInfo {
  id: string
  pack: string
  label: string
  file: string
  url: string
  tags: string[]
}

export interface ModelChatResult {
  ok: boolean
  offline?: boolean
  offlineReason?: 'disabled' | 'no-model' | 'all-failed' | string
  disabled?: boolean
  route?: string
  modelId?: string
  name?: string
  model?: string
  content?: string
  reasoning?: string
  sticker?: StickerInfo | null
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
  latencyMs?: number
  attempts?: ModelAttempt[]
  error?: string
  debug?: ChatDebug
  knowledgeRefs?: ChatKnowledgeRef[]
  webRefs?: ChatWebRef[]
  task?: TaskResult
}

export interface ChatKnowledgeRef {
  docId: string
  title: string
  version: number
  folderId?: string | null
  folderPath?: string
  entityId?: string
  entityName?: string
  scope?: string
  source?: string
  sourceUrl?: string
  channels?: string[]
}

export interface ChatWebRef {
  title?: string
  url: string
  snippet?: string
  summary?: string
  publishedAt?: string
}

export interface ModelDebugCall {
  stage?: string
  round?: number
  route?: string
  observationMode?: string
  fallback?: boolean
  imageCount?: number
  imageTokens?: number | null
  modelId?: string
  model?: string
  modelLabel?: string
  messages?: Array<{
    role: string
    content: string
    images?: Array<{
      path?: string
      mediaType?: string
      width?: number
      height?: number
      bytes?: number
    }>
  }>
  tools?: unknown[]
  maxTokens?: number
  promptChars?: number
  promptTokens?: number | null
  completionTokens?: number | null
  latencyMs?: number | null
  offline?: boolean
  response?: {
    content?: string
    reasoning?: string
    toolCalls?: Array<{ id?: string; name?: string; argsText?: string }>
    usage?: unknown
    attempts?: unknown[]
  } | null
  error?: string
}

export interface ChatDebug {
  calls?: ModelDebugCall[]
  task?: { ok?: boolean; mode?: string }
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  audio?: VoiceAudioMeta
}

export interface TaskPlanStep {
  skillId?: string
  tool?: string
  name: string
  args?: Record<string, string>
}

export interface TaskConfirmOption {
  id: string
  label: string
}

export interface TaskConfirmRequest {
  id: string
  skillId: string
  name: string
  risk: 'green' | 'yellow' | 'red'
  badge?: string
  question: string
  details: string
  options: TaskConfirmOption[]
  timeoutMs: number
}

export type TaskEvent =
  | { type: 'plan'; mode: string; steps: TaskPlanStep[]; planning?: unknown; revision?: number }
  | { type: 'progress'; index?: number; total?: number; skillId?: string; name?: string; text: string }
  | { type: 'message'; id?: number | null; text: string; meta?: string }
  | { type: 'confirm'; request: TaskConfirmRequest }
  | {
      type: 'queue'
      action?: string
      id?: string
      running?: QueuedTask | null
      queued?: QueuedTask[]
    }
  | { type: 'recording'; active: boolean; file?: string; reason?: string }

export interface TaskResult {
  ok: boolean
  mode?: string
  engine?: string
  taskId?: string
  canceled?: boolean
  queued?: boolean
  plan?: TaskPlanStep[]
  skillResults?: Array<{ skillId?: string; tool?: string; name: string; ok: boolean; error?: string; steps?: number; detail?: string }>
  error?: string
  planning?: unknown
  finalMessage?: string
  finalSpeechHandled?: boolean
}

export interface HistorySticker {
  id: string
  label: string
  url: string
  pack?: string
}

export interface ChatHistoryItem {
  id: number
  role: 'user' | 'assistant'
  content: string
  source?: string
  audio?: VoiceAudioMeta | null
  createdAt: number
  sticker?: HistorySticker | null
  debug?: ChatDebug
  knowledgeRefs?: ChatKnowledgeRef[]
  webRefs?: ChatWebRef[]
}

export interface ChatHistoryQuery {
  limit?: number
  beforeId?: number
  query?: string
}

export interface ChatHistoryResult {
  ok: boolean
  items?: ChatHistoryItem[]
  pending?: boolean
  hasMore?: boolean
  error?: string
}

export type ChatLiveMessage =
  | { type: 'user'; content: string }
  | { type: 'intent'; content: string; debug: ChatDebug }
  | { type: 'assistant'; result: ModelChatResult }

export interface ConsoleApi {
  getState: () => Promise<PetState>
  getPersona: () => Promise<{ ok: boolean; persona?: { id: string; name: string; card: PersonaCard; prompt: string }; list?: Array<{ id: string; name: string }>; error?: string }>
  savePersona: (id: string, card: PersonaCard, prompt: string) => Promise<{ ok: boolean; id?: string; error?: string }>
  activatePersona: (id: string) => Promise<{ ok: boolean; persona?: { id: string; name: string }; error?: string }>
  deletePersona: (id: string) => Promise<{ ok: boolean; id?: string; active?: string; error?: string }>
  getPrompts: () => Promise<{ ok: boolean; prompts?: PromptSet; defaults?: PromptSet; error?: string }>
  savePrompts: (prompts: Partial<PromptSet>) => Promise<{ ok: boolean; prompts?: PromptSet; defaults?: PromptSet; error?: string }>
  resetPrompts: (key?: keyof PromptSet | 'all') => Promise<{ ok: boolean; prompts?: PromptSet; defaults?: PromptSet; error?: string }>
  listMemories: (limit?: number, kind?: string) => Promise<{ ok: boolean; items?: MemoryItem[]; error?: string }>
  addMemory: (item: { kind?: string; text: string; tags?: string; importance?: number; date: string }) => Promise<{ ok: boolean; item?: MemoryItem; error?: string }>
  deleteMemory: (id: number) => Promise<{ ok: boolean; error?: string }>
  searchMemories: (q: string, limit?: number) => Promise<{ ok: boolean; items?: MemoryItem[]; error?: string }>
  getCoreMemory: () => Promise<{ ok: boolean; profile?: string; relationship?: string; error?: string }>
  listStickers: () => Promise<{ ok: boolean; packs?: Array<{ id: string; name: string; count: number; author: string }>; stickers?: StickerInfo[]; error?: string }>
  setCoreMemory: (key: string, content: string) => Promise<{ ok: boolean; error?: string }>
  listDaily: (limit?: number) => Promise<{ ok: boolean; items?: DailyItem[]; error?: string }>
  runDaily: (date: string, force?: boolean) => Promise<{ ok: boolean; item?: DailyItem; error?: string }>
  consolidateMemory: (date?: string, force?: boolean) => Promise<{
    ok: boolean
    date?: string
    counts?: Partial<Record<MemoryKind, number>>
    added?: number
    replaced?: number
    skipped?: boolean
    reason?: string
    error?: string
  }>
  getRuns: (params?: { page?: number; pageSize?: number; type?: string }) => Promise<RunListResponse>
  getRunChildren: (name: string) => Promise<RunChildrenResponse>
  readRun: (name: string) => Promise<RunPreview>
  getModels: () => Promise<ModelsConfig>
  testModel: (id: string) => Promise<ModelTest>
  saveProvider: (form: ProviderSaveInput) => Promise<{ ok: boolean; id?: string; error?: string }>
  deleteProvider: (id: string) => Promise<{ ok: boolean; error?: string }>
  listProviderModels: (form: Partial<ProviderInfo> & { id?: string }, apiKey?: string) => Promise<{ ok: boolean; models?: string[]; error?: string; status?: number }>
  listEmbeddingModels: (target?: EmbeddingModelTarget) => Promise<EmbeddingModelCandidates>
  setRouting: (patch: { online?: string; local?: string; visionOnline?: string; visionLocal?: string }) => Promise<{ ok: boolean; routing?: { online: string; local: string; visionOnline: string; visionLocal: string }; routes?: Record<string, string[]>; error?: string }>
  setEmbedding: (patch: {
    online?: { providerId?: string; model?: string }
    local?: { providerId?: string; model?: string }
    customModels?: string[]
  }) => Promise<{ ok: boolean; embedding?: ModelsConfig['embedding']; error?: string }>
  setModelLimits: (patch: { inputTokens?: number; outputTokens?: number }) => Promise<{
    ok: boolean
    limits?: { inputTokens: number; outputTokens: number }
    budget?: ModelsConfig['budget']
    error?: string
  }>
  contextMenu: (action: 'cut' | 'copy' | 'paste' | 'selectAll') => void
  chatModel: (message: string, route?: string) => Promise<ModelChatResult>
  chatSend: (messages: ChatMessage[], route?: string) => Promise<ModelChatResult>
  chatAnswer: (text: string) => Promise<ModelChatResult>
  taskSend: (text: string) => Promise<TaskResult>
  taskStop: () => Promise<{ ok: boolean; error?: string }>
  voiceStart: (options?: VoiceStartOptions) => Promise<VoiceStartResult>
  voiceChunk: (base64: string) => void
  voiceEnd: () => Promise<VoiceEndResult>
  voiceCancel: () => Promise<{ ok: boolean; error?: string }>
  saveVoiceMessage: (audioBase64: string) => Promise<{ ok: boolean; audio?: VoiceAudioMeta; error?: string }>
  getVoiceMessage: (id: string) => Promise<{ ok: boolean; mime?: string; data?: string; error?: string }>
  getVoiceState: () => Promise<VoiceInputState>
  onVoiceState: (cb: (state: VoiceInputState) => void) => () => void
  onVoicePartial: (cb: (text: string) => void) => () => void
  getTaskQueue: () => Promise<TaskQueueState>
  cancelQueuedTask: (id: string) => Promise<{ ok: boolean; id?: string; error?: string }>
  taskConfirm: (id: string, decision: string) => Promise<{ ok: boolean; error?: string }>
  getChatHistory: (options?: number | ChatHistoryQuery) => Promise<ChatHistoryResult>
  kbFolders: () => Promise<{ ok: boolean; folders?: KbFolder[]; error?: string }>
  kbFolderCreate: (payload: { name: string; parentId?: string | null; aliases?: string[] }) =>
    Promise<{ ok: boolean; folder?: KbFolder; error?: string }>
  kbFolderUpdate: (
    id: string,
    payload: { name?: string; parentId?: string | null; aliases?: string[]; merge?: boolean }
  ) =>
    Promise<{ ok: boolean; folder?: KbFolder; error?: string }>
  kbFolderDelete: (id: string, payload?: { recursive?: boolean }) =>
    Promise<{ ok: boolean; deletedDocuments?: number; deletedFolders?: number; warnings?: string[]; error?: string }>
  kbList: (filters?: {
    query?: string
    folderId?: string
    limit?: number
  }) => Promise<{ ok: boolean; items?: KbDocSummary[]; folders?: KbFolder[]; error?: string }>
  kbGet: (id: string) => Promise<{ ok: boolean; document?: KbDocDetail; error?: string }>
  kbCreate: (payload: Record<string, unknown>) => Promise<{ ok: boolean; document?: KbDocDetail; error?: string }>
  kbUpdate: (id: string, payload: Record<string, unknown>) => Promise<{ ok: boolean; document?: KbDocDetail; error?: string }>
  kbRenameDocument: (id: string, title: string) => Promise<{ ok: boolean; document?: KbDocDetail; error?: string }>
  kbMoveDocument: (id: string, folderId: string | null) => Promise<{ ok: boolean; document?: KbDocDetail; error?: string }>
  kbDelete: (id: string) => Promise<{ ok: boolean; warnings?: string[]; error?: string }>
  kbPickFiles: () => Promise<{ ok: boolean; canceled?: boolean; paths?: string[]; error?: string }>
  kbPathsFromFiles: (files: File[]) => string[]
  kbImportConflicts: (payload: {
    paths: string[]
    folderId?: string | null
  }) => Promise<{ ok: boolean; conflicts?: KbImportConflict[]; error?: string }>
  kbImportFiles: (payload: {
    paths: string[]
    folderId?: string | null
    overwriteIds?: Record<string, string>
  }) => Promise<{ ok: boolean; results?: Array<Record<string, unknown> & { ok?: boolean; error?: string; path?: string }>; error?: string }>
  kbImportFolder: (payload: {
    folderId?: string | null
  }) => Promise<{
    ok: boolean
    canceled?: boolean
    folderPath?: string
    skipped?: number
    imported?: number
    failed?: number
    results?: Array<Record<string, unknown> & { ok?: boolean; error?: string; path?: string }>
    error?: string
  }>
  kbImportWeb: (payload: {
    url: string
    folderId?: string | null
  }) => Promise<{ ok: boolean; documentId?: string; title?: string; parseStatus?: string; index?: KbIndexJob; error?: string }>
  kbRetryIndex: (id: string, version?: number) => Promise<{ ok: boolean; index?: KbIndexJob; error?: string }>
  setModelEnabled: (v: boolean) => Promise<{ ok: boolean; error?: string }>
  setPreferCloud: (v: boolean) => Promise<{ ok: boolean; error?: string }>
  setWebSearchEnabled: (v: boolean) => Promise<{ ok: boolean; enabled?: boolean; error?: string }>
  setWebSearchProvider: (id: string) => Promise<{ ok: boolean; providerId?: string; error?: string }>
  setScale: (v: number) => void
  setSkin: (id: string) => void
  getSkinDetail: (skinId?: string) => Promise<SkinDetail>
  pickSkinVideo: () => Promise<SkinVideoPick>
  pickSkinVideos: () => Promise<{
    ok: boolean
    canceled?: boolean
    videos?: SkinVideoPick[]
    error?: string
  }>
  generateSkinActionLines: (skinId?: string) => Promise<{
    ok: boolean
    generated?: number
    total?: number
    missing?: number
    error?: string
  }>
  getSkinActionLineJobs: () => Promise<{
    ok: boolean
    jobs?: ActionLineJob[]
    error?: string
  }>
  ackSkinActionLineJob: (skinId?: string) => Promise<{ ok: boolean; error?: string }>
  manageSkin: (payload: Record<string, unknown>) => Promise<SkinManageResult>
  setBubbleOpacity: (v: number) => void
  setBubbleOffset: (o: { x: number; y: number }) => void
  setBubbleSizeMode: (mode: 'follow' | 'manual') => void
  setBubbleSize: (v: number) => void
  resetBubble: () => void
  setMonologue: (v: 'off' | 'rules' | 'model') => void
  setSchedule: (patch: Partial<Schedule>) => Promise<{ ok: boolean; schedule?: Schedule; error?: string }>
  setPermission: (patch: { masterEnabled?: boolean; allowAllYellow?: boolean }) => Promise<{ ok: boolean; permission?: PermissionState; error?: string }>
  setRecording: (patch: Partial<RecordingState>) => Promise<{ ok: boolean; recording?: RecordingState; error?: string }>
  setActionFrequency: (v: number) => void
  testMonologue: () => Promise<{ ok: boolean; text?: string; mode?: string; fallback?: boolean; error?: string }>
  exportPersonalData: (options: PersonalDataExportOptions, passphrase: string) => Promise<DataTransferResult>
  pickPersonalDataImport: (passphrase: string) => Promise<DataTransferResult>
  applyPersonalDataImport: (filePath: string, passphrase: string) => Promise<DataTransferResult>
  getDiagnostics: () => Promise<DiagnosticsState>
  checkModelIntegrity: () => Promise<{ ok: boolean; modelIntegrity?: ModelIntegrityStatus; error?: string }>
  exportDiagnosticLogs: () => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }>
  openDiagnosticsDocs: () => Promise<{ ok: boolean; error?: string }>
  setTts: (v: { enabled?: boolean; muted?: boolean; rate?: number; volume?: number; voice?: string }) => void
  setChatSpeakReply: (v: boolean) => void
  setInteractionModel: (v: boolean) => void
  setStickerModel: (v: boolean) => void
  speak: (text: string) => void
  stopSpeak: () => void
  onTab: (cb: (tab: string) => void) => void
  onState: (cb: (state: PetState) => void) => void
  onBack: (cb: () => void) => () => void
  onTaskEvent: (cb: (event: TaskEvent) => void) => void
  onChatSticker: (cb: (update: { messageId?: number; sticker: StickerInfo }) => void) => void
  onChatMessage: (cb: (message: ChatLiveMessage) => void) => void
  minimize: () => void
  close: () => void
}

declare global {
  interface Window {
    consoleApi?: ConsoleApi
  }
}

const MOCK_STATE: PetState = {
  energy: 60,
  mood: 50,
  bond: 30,
  bondLevel: '认识',
  sleeping: false,
  sleepLabel: '清醒',
  nextScheduleAt: '12:00',
  nextSchedulePhase: 'nap',
  schedule: {
    nightSleepStart: '22:00',
    nightSleepEnd: '08:00',
    napStart: '12:00',
    napEnd: '13:00',
    nightSleepEnabled: true,
    napEnabled: true
  },
  scale: 80,
  skin: '',
  skins: [],
  bubbleOpacity: 0.3,
  bubbleOffset: { x: 0, y: 0 },
  bubbleSizeMode: 'follow',
  bubbleSize: 100,
  innerMonologueMode: 'rules',
  actionFrequency: 1,
  ttsEnabled: false,
  ttsMuted: false,
  ttsRate: 1,
  ttsVolume: 50,
  ttsVoice: '',
  chatSpeakReply: false,
  interactionModelEnabled: true,
  stickerModelEnabled: true,
  permission: {
    masterEnabled: false,
    allowAllYellow: false,
    sessionGrants: [],
    creditCap: 5,
    creditThreshold: 5
  },
  version: 'dev',
  dataDir: '',
  preferCloud: false,
  modelEnabled: false,
  recording: {
    enabled: false,
    mode: 'screen',
    systemAudio: true,
    microphone: false,
    active: null
  }
}

const mock: ConsoleApi = {
  getState: async () => MOCK_STATE,
  getPersona: async () => ({ ok: false, error: 'mock' }),
  savePersona: async () => ({ ok: false, error: 'mock' }),
  activatePersona: async () => ({ ok: false, error: 'mock' }),
  deletePersona: async () => ({ ok: false, error: 'mock' }),
  getPrompts: async () => ({ ok: false, error: 'mock' }),
  savePrompts: async () => ({ ok: false, error: 'mock' }),
  resetPrompts: async () => ({ ok: false, error: 'mock' }),
  listMemories: async () => ({ ok: false, error: 'mock' }),
  addMemory: async () => ({ ok: false, error: 'mock' }),
  deleteMemory: async () => ({ ok: false, error: 'mock' }),
  searchMemories: async () => ({ ok: false, error: 'mock' }),
  getCoreMemory: async () => ({ ok: false, error: 'mock' }),
  listStickers: async () => ({ ok: false, error: 'mock' }),
  setCoreMemory: async () => ({ ok: false, error: 'mock' }),
  listDaily: async () => ({ ok: false, error: 'mock' }),
  runDaily: async () => ({ ok: false, error: 'mock' }),
  consolidateMemory: async () => ({ ok: false, error: 'mock' }),
  getRuns: async () => ({ items: [], total: 0, page: 1, pageSize: 10 }),
  getRunChildren: async () => ({ ok: true, children: [] }),
  readRun: async () => ({ ok: false, error: 'mock' }),
  getModels: async () => ({
    providers: [],
    models: [],
    routing: { online: '', local: '', visionOnline: '', visionLocal: '' },
    routes: {},
    modelEnabled: false,
    preferCloud: false,
    webSearch: {
      enabled: true,
      provider: 'deepseek',
      providerId: '',
      providers: [],
      usage: { webSearch: 0, webFetch: 0 }
    },
    limits: { inputTokens: 16384, outputTokens: 8192 },
    budget: {
      inputTokens: 16384,
      outputTokens: 8192,
      maxPromptChars: 20480,
      contextTokens: 0,
      maxOutputTokens: 0
    },
    encryption: 'none',
      protocols: [],
      presets: []
  }),
  testModel: async () => ({ ok: false, error: 'mock' }),
  saveProvider: async () => ({ ok: false, error: 'mock' }),
  deleteProvider: async () => ({ ok: false, error: 'mock' }),
  listProviderModels: async () => ({ ok: false, error: 'mock' }),
  listEmbeddingModels: async () => ({
    ok: true,
    local: { baseURL: 'http://127.0.0.1:11434', models: [] },
    online: { providers: [] }
  }),
  setRouting: async () => ({ ok: false, error: 'mock' }),
  setEmbedding: async () => ({ ok: false, error: 'mock' }),
  setModelLimits: async () => ({ ok: false, error: 'mock' }),
  contextMenu: () => {},
  chatModel: async () => ({ ok: false, error: 'mock' }),
  chatSend: async () => ({ ok: false, error: 'mock' }),
  chatAnswer: async () => ({ ok: false, error: 'mock' }),
  taskSend: async () => ({ ok: false, error: 'mock' }),
  taskStop: async () => ({ ok: false, error: 'mock' }),
  voiceStart: async () => ({ ok: false, error: 'mock' }),
  voiceChunk: () => {},
  voiceEnd: async () => ({ ok: false, error: 'mock' }),
  voiceCancel: async () => ({ ok: true }),
  saveVoiceMessage: async () => ({ ok: false, error: 'mock' }),
  getVoiceMessage: async () => ({ ok: false, error: 'mock' }),
  getVoiceState: async () => ({ state: 'idle' as const, ttsPlaying: false, modelReady: false }),
  onVoiceState: () => () => {},
  onVoicePartial: () => () => {},
  getTaskQueue: async () => ({ ok: true, running: null, queued: [] }),
  cancelQueuedTask: async () => ({ ok: false, error: 'mock' }),
  taskConfirm: async () => ({ ok: false, error: 'mock' }),
  getChatHistory: async () => ({ ok: true, items: [], pending: false }),
  kbFolders: async () => ({ ok: true, folders: [] }),
  kbFolderCreate: async () => ({ ok: false, error: 'mock' }),
  kbFolderUpdate: async () => ({ ok: false, error: 'mock' }),
  kbFolderDelete: async () => ({ ok: false, error: 'mock' }),
  kbList: async () => ({ ok: true, items: [] }),
  kbGet: async () => ({ ok: false, error: 'mock' }),
  kbCreate: async () => ({ ok: false, error: 'mock' }),
  kbUpdate: async () => ({ ok: false, error: 'mock' }),
  kbRenameDocument: async () => ({ ok: false, error: 'mock' }),
  kbMoveDocument: async () => ({ ok: false, error: 'mock' }),
  kbDelete: async () => ({ ok: false, error: 'mock' }),
  kbPickFiles: async () => ({ ok: true, canceled: true, paths: [] }),
  kbPathsFromFiles: () => [],
  kbImportConflicts: async () => ({ ok: true, conflicts: [] }),
  kbImportFiles: async () => ({ ok: false, error: 'mock' }),
  kbImportFolder: async () => ({ ok: false, error: 'mock' }),
  kbImportWeb: async () => ({ ok: false, error: 'mock' }),
  kbRetryIndex: async () => ({ ok: false, error: 'mock' }),
  setModelEnabled: async () => ({ ok: false, error: 'mock' }),
  setPreferCloud: async () => ({ ok: false, error: 'mock' }),
  setWebSearchEnabled: async () => ({ ok: false, error: 'mock' }),
  setWebSearchProvider: async () => ({ ok: false, error: 'mock' }),
  setScale: () => {},
  setSkin: () => {},
  getSkinDetail: async () => ({ ok: false, error: 'mock' }),
  pickSkinVideo: async () => ({ ok: true, canceled: true }),
  pickSkinVideos: async () => ({ ok: true, canceled: true, videos: [] }),
  generateSkinActionLines: async () => ({ ok: false, error: 'mock' }),
  getSkinActionLineJobs: async () => ({ ok: true, jobs: [] }),
  ackSkinActionLineJob: async () => ({ ok: true }),
  manageSkin: async () => ({ ok: false, error: 'mock' }),
  setBubbleOpacity: () => {},
  setBubbleOffset: () => {},
  setBubbleSizeMode: () => {},
  setBubbleSize: () => {},
  resetBubble: () => {},
  setMonologue: () => {},
  setSchedule: async () => ({ ok: true, schedule: MOCK_STATE.schedule }),
  setPermission: async () => ({ ok: true, permission: MOCK_STATE.permission }),
  setRecording: async () => ({ ok: true, recording: MOCK_STATE.recording }),
  setActionFrequency: () => {},
  testMonologue: async () => ({ ok: false, error: 'mock' }),
  exportPersonalData: async () => ({ ok: false, error: 'mock' }),
  pickPersonalDataImport: async () => ({ ok: false, error: 'mock' }),
  applyPersonalDataImport: async () => ({ ok: false, error: 'mock' }),
  getDiagnostics: async () => ({
    ok: false,
    appVersion: '',
    electron: '',
    node: '',
    chrome: '',
    platform: '',
    arch: '',
    dataDir: '',
    appRoot: '',
    mode: 'development',
    modeLabel: '开发版',
    previousRun: { unclean: false, previous: null },
    recoveredTasks: [],
    modelIntegrity: {
      state: 'failed' as const,
      checkedAt: '',
      error: 'mock',
      expected: 0,
      ok: 0,
      files: []
    }
  }),
  checkModelIntegrity: async () => ({ ok: false, error: 'mock' }),
  exportDiagnosticLogs: async () => ({ ok: false, error: 'mock' }),
  openDiagnosticsDocs: async () => ({ ok: false, error: 'mock' }),
  setTts: () => {},
  setChatSpeakReply: () => {},
  setInteractionModel: () => {},
  setStickerModel: () => {},
  speak: () => {},
  stopSpeak: () => {},
  onTab: () => {},
  onState: () => {},
  onBack: () => () => {},
  onTaskEvent: () => {},
  onChatSticker: () => {},
  onChatMessage: () => {},
  minimize: () => {},
  close: () => {}
}

const hasConsoleApi = typeof window !== 'undefined' && !!window.consoleApi
export const consoleApiMissing = typeof window !== 'undefined' && !hasConsoleApi && !import.meta.env.DEV

const unavailable: ConsoleApi = hasConsoleApi
  ? mock
  : (new Proxy(mock, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver)
        if (typeof value !== 'function') return value
        if (String(prop).startsWith('on')) return () => {}
        return async () => ({
          ok: false,
          error: '控制台接口未加载，请完全退出桌宠后重新启动（刷新页面无效）'
        })
      }
    }) as ConsoleApi)

export const api: ConsoleApi = hasConsoleApi ? window.consoleApi! : import.meta.env.DEV ? mock : unavailable
