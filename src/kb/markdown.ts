import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import type {
  KnowledgeContent,
  KnowledgeKind,
  KnowledgeScope,
  KnowledgeSource,
  ProcedureStep,
  SourceReference
} from './types.js'

export interface KnowledgeFileMeta extends Omit<KnowledgeContent, 'scope'> {
  scope: KnowledgeScope
  id: string
  slug: string
  folderId?: string | null
  version: number
  createdAt: string
  updatedAt: string
  parseStatus: 'ok' | 'failed'
  parseError?: string
  parseWarning?: string
  extra?: Record<string, unknown>
}

export interface FrontmatterSplit {
  data: Record<string, unknown>
  body: string
}

export interface FrontmatterMeta {
  title?: string
  kind?: KnowledgeKind
  entityId?: string
  scope?: KnowledgeScope
  aliases: string[]
  tags: string[]
  source?: KnowledgeSource
  sourceUrl?: string
  sources: SourceReference[]
  applicability?: string
  goal?: string
  prerequisites?: string
  validation?: string
  pitfalls?: string
  shortcuts?: string
  uiAnchors?: string[]
  steps?: ProcedureStep[]
  extra: Record<string, unknown>
}

const KNOWN_FRONTMATTER_KEYS = new Set([
  'id',
  'slug',
  'title',
  'type',
  'entity_id',
  'folder_id',
  'scope',
  'aliases',
  'tags',
  'source',
  'source_url',
  'sources',
  'applicability',
  'goal',
  'prerequisites',
  'steps',
  'validation',
  'pitfalls',
  'shortcuts',
  'ui_anchors',
  'fetched_at',
  'version',
  'status',
  'created_at',
  'updated_at',
  'verified_at',
  'parse_status',
  'parse_error',
  'parse_warning'
])

const KINDS: KnowledgeKind[] = ['note', 'procedure']
const SCOPES: KnowledgeScope[] = ['general', 'desktop', 'web', 'system', 'game']
const SOURCES: KnowledgeSource[] = ['manual', 'import', 'oral', 'web', 'observation']

export function cleanLine(value: unknown): string {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
}

export function cleanText(value: unknown): string {
  return cleanLine(value).replace(/\u0000/g, '')
}

export function cleanStringList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value == null || value === '' ? [] : [value]
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of list) {
    const text = cleanLine(item).replace(/\s+/g, ' ')
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return out
}

export function normalizeSource(value: unknown, fallback: KnowledgeSource = 'manual'): KnowledgeSource {
  const raw = String(value ?? '').trim()
  if ((SOURCES as string[]).includes(raw)) return raw as KnowledgeSource
  if (raw === 'paste' || raw === 'file') return 'import'
  if (raw === 'web_research' || raw === 'web_import') return 'web'
  if (raw === 'look' || raw === 'watch') return 'observation'
  return fallback
}

export function normalizeSteps(value: unknown): ProcedureStep[] {
  if (!Array.isArray(value)) return []
  const out: ProcedureStep[] = []
  for (const raw of value) {
    if (typeof raw === 'string') {
      const action = cleanLine(raw)
      if (action) out.push({ action, observation: '' })
      continue
    }
    if (!raw || typeof raw !== 'object') continue
    const s = raw as Record<string, unknown>
    const action = cleanLine(s.action ?? s.op ?? s.step ?? s.text)
    const observation = cleanLine(s.observation ?? s.check ?? s.verify ?? s.see)
    const branch = cleanLine(s.branch)
    const recovery = cleanLine(s.recovery)
    const note = cleanLine(s.note)
    if (!action && !observation && !branch && !recovery && !note) continue
    out.push({
      action,
      observation,
      ...(branch ? { branch } : {}),
      ...(recovery ? { recovery } : {}),
      ...(note ? { note } : {})
    })
  }
  return out
}

export function normalizeSources(value: unknown): SourceReference[] {
  if (!Array.isArray(value)) return []
  const out: SourceReference[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (typeof raw === 'string') {
      const url = raw.trim()
      if (!url || seen.has(url)) continue
      seen.add(url)
      out.push({ url })
      continue
    }
    if (!raw || typeof raw !== 'object') continue
    const s = raw as Record<string, unknown>
    const url = String(s.url ?? s.href ?? '').trim()
    if (!url || seen.has(url)) continue
    seen.add(url)
    const title = String(s.title ?? '').trim()
    const fetchedAt = String(s.fetchedAt ?? s.fetched_at ?? '').trim()
    const quote = String(s.quote ?? s.snippet ?? s.summary ?? '').trim()
    const originalFile = String(s.originalFile ?? s.original_file ?? s.file ?? '').trim()
    out.push({
      url,
      ...(title ? { title } : {}),
      ...(fetchedAt ? { fetchedAt } : {}),
      ...(quote ? { quote } : {}),
      ...(originalFile ? { originalFile } : {})
    })
  }
  return out
}

function normalizeUiAnchors(value: unknown): string[] | undefined {
  const list = cleanStringList(value)
  return list.length ? list : undefined
}

/** 拆 frontmatter；没有 frontmatter 返回空对象和原文。 */
export function splitFrontmatter(text: string): FrontmatterSplit {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!raw.startsWith('---\n')) return { data: {}, body: raw }
  const end = raw.indexOf('\n---\n', 4)
  const endEof = raw.endsWith('\n---') ? raw.length - 4 : -1
  const close = end >= 0 ? end : endEof
  if (close < 0) throw new Error('frontmatter 没有结束标记')
  const yamlText = raw.slice(4, close)
  const body = end >= 0 ? raw.slice(close + 5) : ''
  let data: unknown
  try {
    data = parseYaml(yamlText, { maxAliasCount: 50 }) ?? {}
  } catch (e) {
    throw new Error('frontmatter 不是合法 YAML：' + (e instanceof Error ? e.message : String(e)))
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('frontmatter 必须是键值对象')
  }
  return { data: data as Record<string, unknown>, body }
}

/** 把 frontmatter 归一成知识库认识的结构；未知键保留在 extra。 */
export function metaFromFrontmatter(data: Record<string, unknown>): FrontmatterMeta {
  const extra: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data || {})) {
    if (!KNOWN_FRONTMATTER_KEYS.has(key)) extra[key] = value
  }
  const rawKind = String(data.type ?? data.kind ?? '').trim()
  const kind = (KINDS as string[]).includes(rawKind) ? (rawKind as KnowledgeKind) : undefined
  const rawScope = String(data.scope ?? '').trim()
  const scope = (SCOPES as string[]).includes(rawScope) ? (rawScope as KnowledgeScope) : undefined
  const rawEntity = String(data.entity_id ?? data.entityId ?? '').trim()
  const title = cleanLine(data.title) || undefined
  const sourceUrl = cleanLine(data.source_url ?? data.sourceUrl) || undefined
  const sources = normalizeSources(data.sources)
  return {
    ...(title ? { title } : {}),
    ...(kind ? { kind } : {}),
    ...(rawEntity ? { entityId: rawEntity } : {}),
    ...(scope ? { scope } : {}),
    aliases: cleanStringList(data.aliases),
    tags: cleanStringList(data.tags),
    ...(data.source != null && String(data.source).trim()
      ? { source: normalizeSource(data.source, 'manual') }
      : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    sources,
    ...(cleanLine(data.applicability) ? { applicability: cleanLine(data.applicability) } : {}),
    ...(cleanLine(data.goal) ? { goal: cleanLine(data.goal) } : {}),
    ...(cleanLine(data.prerequisites) ? { prerequisites: cleanLine(data.prerequisites) } : {}),
    ...(cleanLine(data.validation) ? { validation: cleanLine(data.validation) } : {}),
    ...(cleanLine(data.pitfalls) ? { pitfalls: cleanLine(data.pitfalls) } : {}),
    ...(cleanLine(data.shortcuts) ? { shortcuts: cleanLine(data.shortcuts) } : {}),
    ...(normalizeUiAnchors(data.ui_anchors ?? data.uiAnchors)
      ? { uiAnchors: normalizeUiAnchors(data.ui_anchors ?? data.uiAnchors) }
      : {}),
    steps: normalizeSteps(data.steps),
    extra
  }
}

function serializeSteps(steps: ProcedureStep[]): Array<Record<string, string>> {
  return steps.map((step) => ({
    action: step.action,
    observation: step.observation,
    ...(step.branch ? { branch: step.branch } : {}),
    ...(step.recovery ? { recovery: step.recovery } : {}),
    ...(step.note ? { note: step.note } : {})
  }))
}

export function fileMetaToFrontmatterData(meta: KnowledgeFileMeta): Record<string, unknown> {
  const data: Record<string, unknown> = {
    id: meta.id,
    slug: meta.slug,
    title: meta.title,
    type: meta.kind,
    entity_id: meta.entityId,
    scope: meta.scope,
    aliases: meta.aliases,
    tags: meta.tags,
    source: meta.source
  }
  if (meta.folderId) data.folder_id = meta.folderId
  if (meta.sourceUrl) data.source_url = meta.sourceUrl
  if (meta.sources?.length) {
    data.sources = meta.sources.map((s) => ({
      url: s.url,
      ...(s.title ? { title: s.title } : {}),
      ...(s.fetchedAt ? { fetched_at: s.fetchedAt } : {}),
      ...(s.quote ? { quote: s.quote } : {}),
      ...(s.originalFile ? { original_file: s.originalFile } : {})
    }))
  }
  if (meta.applicability) data.applicability = meta.applicability
  if (meta.goal) data.goal = meta.goal
  if (meta.prerequisites) data.prerequisites = meta.prerequisites
  if (meta.kind === 'procedure') {
    data.steps = serializeSteps(meta.steps || [])
    if (meta.validation) data.validation = meta.validation
    if (meta.pitfalls) data.pitfalls = meta.pitfalls
    if (meta.shortcuts) data.shortcuts = meta.shortcuts
    if (meta.uiAnchors?.length) data.ui_anchors = meta.uiAnchors
  }
  if (meta.fetchedAt) data.fetched_at = meta.fetchedAt
  data.version = meta.version
  data.created_at = meta.createdAt
  data.updated_at = meta.updatedAt
  if (meta.parseStatus === 'failed') {
    data.parse_status = 'failed'
    if (meta.parseError) data.parse_error = meta.parseError
  }
  if (meta.parseWarning) data.parse_warning = meta.parseWarning
  for (const [key, value] of Object.entries(meta.extra || {})) {
    if (!KNOWN_FRONTMATTER_KEYS.has(key) && !(key in data)) data[key] = value
  }
  return data
}

/** 文件是规范源：frontmatter（含版本/状态）+ 正文。 */
export function serializeKnowledgeFile(meta: KnowledgeFileMeta, body: string): string {
  const data = fileMetaToFrontmatterData(meta)
  const yamlText = stringifyYaml(data, { lineWidth: 0 }).trimEnd()
  const content = String(body ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim()
  return `---\n${yamlText}\n---\n${content ? content + '\n' : ''}`
}

/** 迁移旧版本文件时只摘掉指定键，保留正文和其他 frontmatter 键。 */
export function stripFrontmatterKeys(
  text: string,
  keys: string[]
): { text: string; changed: boolean } {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const split = splitFrontmatter(raw)
  let changed = false
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(split.data, key)) continue
    delete split.data[key]
    changed = true
  }
  if (!changed) return { text: raw, changed: false }
  const yamlText = stringifyYaml(split.data, { lineWidth: 0 }).trimEnd()
  return { text: `---\n${yamlText}\n---\n${split.body}`, changed: true }
}

export function extractH1(body: string): string {
  const m = String(body || '').match(/^\s*#\s+(.+?)\s*#*\s*$/m)
  return m ? m[1].trim() : ''
}

export function titleFromFilename(filename: string): string {
  const base = String(filename || '')
    .split(/[\\/]/)
    .pop()!
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim()
  return base || '未命名文档'
}

export function fallbackTitle(body: string, filename?: string): string {
  const h1 = extractH1(body)
  if (h1) return h1.slice(0, 120)
  const first = String(body || '')
    .split('\n')
    .map((line) => line.replace(/^[#>*\-\s]+/, '').trim())
    .find(Boolean)
  if (first) return first.slice(0, 60)
  return titleFromFilename(filename || '未命名文档')
}

export function slugify(title: string): string {
  const base = String(title || '')
    .toLowerCase()
    .replace(/[`~!@#$%^&*()_=+[\]{}|\\;:'",.<>/?，。！？、；：（）【】《》“”‘’·\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return (base || 'doc').slice(0, 60)
}

/** 从 Markdown 标题里识别操作流程；只做明显信号判断，不确定时留给用户选。 */
export function detectKind(body: string, frontmatterKind?: KnowledgeKind): KnowledgeKind {
  if (frontmatterKind) return frontmatterKind
  const text = String(body || '')
  const heads = [...text.matchAll(/^#{1,4}\s*(.+?)\s*#*\s*$/gm)].map((m) => m[1].trim())
  const hasSteps = heads.some((h) => /^(操作步骤|步骤|流程|操作流程)$/.test(h.replace(/[：:].*$/, '').trim()))
  const markers = heads.filter((h) =>
    /^(目标|前置条件|前提条件|验证|完成验证|验证方法|注意点|注意事项|适用版本|适用|分支|恢复)$/.test(
      h.replace(/[：:].*$/, '').trim()
    )
  ).length
  return hasSteps && markers >= 1 ? 'procedure' : 'note'
}

interface Section {
  level: number
  title: string
  content: string
}

function splitSections(body: string): Section[] {
  const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n')
  const out: Section[] = []
  let current: Section | null = null
  for (const line of lines) {
    const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (m) {
      if (current) out.push(current)
      current = { level: m[1].length, title: m[2].trim(), content: '' }
    } else if (current) {
      current.content += line + '\n'
    } else if (line.trim()) {
      current = { level: 0, title: '', content: line + '\n' }
    }
  }
  if (current) out.push(current)
  return out
}

function sectionByNames(body: string, names: RegExp): Section | null {
  const sections = splitSections(body)
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i]
    if (!names.test(s.title.replace(/[：:].*$/, '').trim())) continue
    let content = s.content
    // splitSections 已经把标题内容分开；嵌套标题会作为新 section 出现，这里把同节后续低层级内容拼回。
    for (let j = i + 1; j < sections.length; j++) {
      const next = sections[j]
      if (next.level && next.level <= s.level) break
      if (next.level) content += `\n${'#'.repeat(next.level)} ${next.title}\n${next.content}`
      else content += next.content
    }
    return { ...s, content }
  }
  return null
}

function fieldFromBody(body: string, names: RegExp, max = 4000): string | undefined {
  const s = sectionByNames(body, names)
  if (!s) return undefined
  const text = cleanText(s.content)
  return text ? text.slice(0, max) : undefined
}

function parseStepLines(lines: string[]): ProcedureStep[] {
  const steps: ProcedureStep[] = []
  let current: { action: string; observation: string; branch: string; recovery: string; note: string } | null = null
  const flush = () => {
    if (!current) return
    const action = cleanLine(current.action)
    const observation = cleanLine(current.observation)
    if (action || observation || current.branch || current.recovery || current.note) {
      steps.push({
        action,
        observation,
        ...(current.branch.trim() ? { branch: cleanLine(current.branch) } : {}),
        ...(current.recovery.trim() ? { recovery: cleanLine(current.recovery) } : {}),
        ...(current.note.trim() ? { note: cleanLine(current.note) } : {})
      })
    }
    current = null
  }
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')
    const numbered = line.match(/^\s*\d+\\?[.、)）]\s+(.+)$/)
    if (numbered) {
      flush()
      current = { action: numbered[1].trim(), observation: '', branch: '', recovery: '', note: '' }
      continue
    }
    if (!current) continue
    const bullet = line.match(/^\s*[-*+]\s*(.+)$/)
    if (bullet) {
      const text = bullet[1].trim()
      const field = text.match(/^(观察|验证|执行后|看到|分支|如果|恢复|补救|注意|备注|说明)[：:]\s*(.*)$/)
      if (field) {
        const label = field[1]
        const value = field[2].trim()
        if (/^(观察|验证|执行后|看到)$/.test(label)) current.observation += (current.observation ? '\n' : '') + value
        else if (label === '分支' || label === '如果') current.branch += (current.branch ? '\n' : '') + value
        else if (label === '恢复' || label === '补救') current.recovery += (current.recovery ? '\n' : '') + value
        else current.note += (current.note ? '\n' : '') + value
      } else {
        current.action += (current.action ? '\n' : '') + text
      }
      continue
    }
    if (line.trim()) current.action += (current.action ? '\n' : '') + line.trim()
  }
  flush()
  return steps
}

function parseHeadingSteps(body: string): ProcedureStep[] {
  const steps: ProcedureStep[] = []
  const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n')
  let current: { action: string; observation: string; branch: string; recovery: string; note: string } | null = null
  const flush = () => {
    if (!current) return
    if (current.action.trim()) {
      steps.push({
        action: cleanLine(current.action),
        observation: cleanLine(current.observation),
        ...(current.branch.trim() ? { branch: cleanLine(current.branch) } : {}),
        ...(current.recovery.trim() ? { recovery: cleanLine(current.recovery) } : {}),
        ...(current.note.trim() ? { note: cleanLine(current.note) } : {})
      })
    }
    current = null
  }
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')
    const h = line.match(/^#{3,6}\s+(?:步骤\s*\d+\s*[:：.]?\s*)?(.+?)\s*#*\s*$/)
    if (h) {
      flush()
      current = { action: h[1].trim(), observation: '', branch: '', recovery: '', note: '' }
      continue
    }
    if (!current) continue
    if (!line.trim()) continue
    const bullet = line.match(/^\s*[-*+]\s*(.+)$/)
    if (bullet) {
      const text = bullet[1].trim()
      const field = text.match(/^(观察|验证|执行后|看到|分支|如果|恢复|补救|注意|备注|说明)[：:]\s*(.*)$/)
      if (field) {
        const label = field[1]
        const value = field[2].trim()
        if (/^(观察|验证|执行后|看到)$/.test(label)) current.observation += (current.observation ? '\n' : '') + value
        else if (label === '分支' || label === '如果') current.branch += (current.branch ? '\n' : '') + value
        else if (label === '恢复' || label === '补救') current.recovery += (current.recovery ? '\n' : '') + value
        else current.note += (current.note ? '\n' : '') + value
      } else {
        current.action += (current.action ? '\n' : '') + text
      }
      continue
    }
    current.action += (current.action ? '\n' : '') + line.trim()
  }
  flush()
  return steps
}

/** 从正文补充流程结构；只用于导入时 frontmatter 缺字段的情况。 */
export function extractProcedureFromBody(body: string): {
  goal?: string
  prerequisites?: string
  applicability?: string
  validation?: string
  pitfalls?: string
  shortcuts?: string
  steps: ProcedureStep[]
} {
  const stepsSection = sectionByNames(body, /^(操作步骤|步骤|流程|操作流程)$/)
  let steps: ProcedureStep[] = []
  if (stepsSection) {
    const numbered = parseStepLines(stepsSection.content.split('\n'))
    steps = numbered.length ? numbered : parseHeadingSteps(stepsSection.content)
    if (!steps.length) {
      const paragraphs = stepsSection.content
        .split(/\n\s*\n/)
        .map((x) => cleanText(x))
        .filter(Boolean)
      if (paragraphs.length) steps = paragraphs.map((action) => ({ action, observation: '' }))
    }
  }
  if (!steps.length) {
    const allNumbered = parseStepLines(
      String(body || '')
        .split('\n')
        .filter((l) => /^\s*\d+\\?[.、)）]\s+/.test(l))
    )
    if (allNumbered.length) steps = allNumbered
  }
  return {
    ...(fieldFromBody(body, /^(目标)$/) ? { goal: fieldFromBody(body, /^(目标)$/) } : {}),
    ...(fieldFromBody(body, /^(前置条件|前提条件)$/)
      ? { prerequisites: fieldFromBody(body, /^(前置条件|前提条件)$/) }
      : {}),
    ...(fieldFromBody(body, /^(适用版本|适用范围|适用)$/)
      ? { applicability: fieldFromBody(body, /^(适用版本|适用范围|适用)$/) }
      : {}),
    ...(fieldFromBody(body, /^(完成验证|验证方法|验证)$/)
      ? { validation: fieldFromBody(body, /^(完成验证|验证方法|验证)$/) }
      : {}),
    ...(fieldFromBody(body, /^(注意点|注意事项|常见坑)$/)
      ? { pitfalls: fieldFromBody(body, /^(注意点|注意事项|常见坑)$/) }
      : {}),
    ...(fieldFromBody(body, /^(快捷键)$/) ? { shortcuts: fieldFromBody(body, /^(快捷键)$/) } : {}),
    steps
  }
}

export function renderProcedureBody(input: {
  title: string
  goal?: string
  prerequisites?: string
  applicability?: string
  validation?: string
  pitfalls?: string
  shortcuts?: string
  steps?: ProcedureStep[]
}): string {
  const parts: string[] = []
  if (input.title) parts.push(`# ${input.title}`)
  if (input.goal) parts.push(`## 目标\n${input.goal}`)
  if (input.prerequisites) parts.push(`## 前置条件\n${input.prerequisites}`)
  if (input.applicability) parts.push(`## 适用\n${input.applicability}`)
  if (input.steps?.length) {
    parts.push(
      '## 步骤\n' +
        input.steps
          .map((step, i) => {
            const lines = [`${i + 1}. ${step.action}`]
            if (step.observation) lines.push(`   - 观察：${step.observation}`)
            if (step.branch) lines.push(`   - 分支：${step.branch}`)
            if (step.recovery) lines.push(`   - 恢复：${step.recovery}`)
            if (step.note) lines.push(`   - 备注：${step.note}`)
            return lines.join('\n')
          })
          .join('\n')
    )
  }
  if (input.validation) parts.push(`## 验证\n${input.validation}`)
  if (input.pitfalls) parts.push(`## 注意点\n${input.pitfalls}`)
  if (input.shortcuts) parts.push(`## 快捷键\n${input.shortcuts}`)
  return parts.join('\n\n') + '\n'
}

export interface MarkdownChunk {
  heading: string
  text: string
  kind: 'note' | 'procedure_summary' | 'procedure_step' | 'procedure_body'
  stepNo: number | null
}

function splitLongLine(line: string, max: number): string[] {
  const out: string[] = []
  let rest = line
  while (rest.length > max) {
    let cut = max
    const candidates = [rest.lastIndexOf('。', max), rest.lastIndexOf('！', max), rest.lastIndexOf('？', max), rest.lastIndexOf('；', max), rest.lastIndexOf('，', max), rest.lastIndexOf(' ', max)]
    for (const c of candidates) {
      if (c >= Math.floor(max * 0.5)) {
        cut = c + 1
        break
      }
    }
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

function splitBlocks(text: string, max: number): string[] {
  const paragraphs = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
  const blocks: string[] = []
  for (const p of paragraphs) {
    if (p.length <= max) blocks.push(p)
    else {
      const lines = p.split('\n')
      let cur = ''
      for (const line of lines) {
        const pieces = line.length > max ? splitLongLine(line, max) : [line]
        for (const piece of pieces) {
          if (!cur) cur = piece
          else if ((cur + '\n' + piece).length <= max) cur += '\n' + piece
          else {
            blocks.push(cur)
            cur = piece
          }
        }
      }
      if (cur) blocks.push(cur)
    }
  }
  return blocks
}

function overlapTail(text: string, size: number): string {
  if (size <= 0 || !text) return ''
  const tail = text.slice(-size)
  const firstBreak = tail.search(/[。！？；，\n]/)
  if (firstBreak >= 0 && firstBreak < tail.length - 1) return tail.slice(firstBreak + 1).trim()
  return tail.trim()
}

/** 普通知识按标题/段落切块，带少量重叠；流程正文也走同一套。 */
export function chunkMarkdown(body: string, opts: { maxChars?: number; overlapChars?: number } = {}): MarkdownChunk[] {
  const max = Math.max(120, Math.min(2000, opts.maxChars || 700))
  const overlap = Math.max(0, Math.min(Math.floor(max / 3), opts.overlapChars ?? 80))
  const sections = splitSections(body)
  const chunks: MarkdownChunk[] = []
  for (const section of sections) {
    if (!section.title && !section.content.trim()) continue
    const blocks = splitBlocks(section.content, max)
    if (!blocks.length) {
      continue
    }
    let cur = ''
    for (const block of blocks) {
      if (!cur) cur = block
      else if ((cur + '\n\n' + block).length <= max) cur += '\n\n' + block
      else {
        chunks.push({ heading: section.title, text: cur, kind: 'note', stepNo: null })
        const tail = overlapTail(cur, overlap)
        cur = (tail ? tail + '\n\n' : '') + block
      }
    }
    if (cur.trim()) chunks.push({ heading: section.title, text: cur, kind: 'note', stepNo: null })
  }
  if (!chunks.length) chunks.push({ heading: '', text: '', kind: 'note', stepNo: null })
  return chunks
}

function stepText(step: ProcedureStep): string {
  const lines = [`操作：${step.action}`]
  if (step.observation) lines.push(`观察：${step.observation}`)
  if (step.branch) lines.push(`分支：${step.branch}`)
  if (step.recovery) lines.push(`恢复：${step.recovery}`)
  if (step.note) lines.push(`备注：${step.note}`)
  return lines.join('\n')
}

/** 按文档类型生成切片：note 正文、procedure 流程卡/步骤/补充正文。 */
export function chunkKnowledge(content: {
  title: string
  kind: KnowledgeKind
  goal?: string
  prerequisites?: string
  applicability?: string
  validation?: string
  pitfalls?: string
  shortcuts?: string
  uiAnchors?: string[]
  steps?: ProcedureStep[]
  body: string
}): MarkdownChunk[] {
  if (content.kind === 'note') {
    const chunks = chunkMarkdown(content.body)
    return chunks.map((c) => ({ ...c, kind: 'note', stepNo: null }))
  }
  const summaryParts: string[] = []
  if (content.goal) summaryParts.push(`目标：${content.goal}`)
  if (content.prerequisites) summaryParts.push(`前置条件：${content.prerequisites}`)
  if (content.applicability) summaryParts.push(`适用：${content.applicability}`)
  if (content.validation) summaryParts.push(`完成验证：${content.validation}`)
  if (content.pitfalls) summaryParts.push(`注意点：${content.pitfalls}`)
  if (content.shortcuts) summaryParts.push(`快捷键：${content.shortcuts}`)
  if (content.uiAnchors?.length) summaryParts.push(`界面锚点：${content.uiAnchors.join('；')}`)
  const out: MarkdownChunk[] = [
    {
      heading: '流程卡',
      text: summaryParts.join('\n'),
      kind: 'procedure_summary',
      stepNo: null
    }
  ]
  const steps = content.steps || []
  steps.forEach((step, i) => {
    out.push({
      heading: `步骤 ${i + 1}${step.action ? '：' + step.action.slice(0, 60) : ''}`,
      text: stepText(step),
      kind: 'procedure_step',
      stepNo: i + 1
    })
  })
  if (String(content.body || '').trim()) {
    for (const c of chunkMarkdown(content.body)) {
      out.push({ ...c, kind: 'procedure_body', stepNo: null })
    }
  }
  return out
}
