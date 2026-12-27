import fs from 'node:fs'
import path from 'node:path'
import { resolveAppCatalogDir } from '../knowledge/catalog-paths.js'
import type { EntityType, KnowledgeEntity, KnowledgeScope } from './types.js'
import { GENERAL_ENTITY_ID, KnowledgeError } from './types.js'

export function loadEntityCatalog(projectRoot: string): KnowledgeEntity[] {
  const file = path.join(resolveAppCatalogDir(projectRoot), 'apps.json')
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return []
  }
  const apps = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { apps?: unknown }).apps)
      ? (raw as { apps: unknown[] }).apps
      : []
  const out: KnowledgeEntity[] = []
  const seen = new Set<string>()
  for (const item of apps) {
    if (!item || typeof item !== 'object') continue
    const a = item as Record<string, unknown>
    const id = String(a.id ?? '').trim()
    const name = String(a.name ?? '').trim()
    if (!id || !name || seen.has(id)) continue
    const rawType = String(a.type ?? 'desktop')
    const type: EntityType = ['desktop', 'web', 'system', 'game'].includes(rawType)
      ? (rawType as EntityType)
      : 'desktop'
    seen.add(id)
    out.push({
      id,
      name,
      type,
      aliases: Array.isArray(a.aliases) ? a.aliases.map(String).filter(Boolean) : [],
      hosts: Array.isArray(a.hosts) ? a.hosts.map(String).filter(Boolean) : [],
      urls: Array.isArray(a.urls) ? a.urls.map(String).filter(Boolean) : [],
      process: Array.isArray(a.process) ? a.process.map(String).filter(Boolean) : [],
      windows: Array.isArray(a.windows) ? a.windows.map(String).filter(Boolean) : []
    })
  }
  return out
}

export function scopeForEntity(entity: KnowledgeEntity | undefined): KnowledgeScope {
  if (!entity) return 'general'
  return entity.type
}

export function cleanEntityId(value: string): string {
  const id = String(value ?? '').trim()
  if (!id || id === GENERAL_ENTITY_ID) return GENERAL_ENTITY_ID
  return id
}

export function validateEntityId(value: string, catalog: KnowledgeEntity[]): string {
  const id = cleanEntityId(value)
  if (id === GENERAL_ENTITY_ID) return id
  if (!catalog.some((e) => e.id === id)) {
    throw new KnowledgeError(`实体 id「${id}」不在规范实体目录里`, 'unknown-entity')
  }
  return id
}

function normMatch(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[\p{P}\p{S}]/gu, '')
}

/** 标题/文件名里如果能唯一命中一个实体的名称或别名，才自动挂靠；不唯一就不猜。 */
export function matchEntityByText(
  text: string,
  catalog: KnowledgeEntity[]
): { entityId: string | null; candidates: string[] } {
  const haystack = normMatch(text)
  if (!haystack) return { entityId: null, candidates: [] }
  const matches: Array<{ id: string; score: number }> = []
  for (const entity of catalog) {
    let best = 0
    for (const raw of [entity.name, entity.id, ...(entity.aliases || [])]) {
      const needle = normMatch(raw)
      if (needle.length < 2 || !haystack.includes(needle)) continue
      best = Math.max(best, needle.length)
    }
    if (best) matches.push({ id: entity.id, score: best })
  }
  if (!matches.length) return { entityId: null, candidates: [] }
  matches.sort((a, b) => b.score - a.score)
  const top = matches[0]
  const tied = matches.filter((m) => m.score === top.score)
  if (tied.length > 1) {
    return {
      entityId: null,
      candidates: tied.slice(0, 5).map((m) => catalog.find((e) => e.id === m.id)?.name || m.id)
    }
  }
  return { entityId: top.id, candidates: [] }
}

/** 从查询词里找实体名（供检索查询构造使用，不用于自动挂靠）。 */
export function findMentionedEntities(query: string, catalog: KnowledgeEntity[]): KnowledgeEntity[] {
  const haystack = normMatch(query)
  if (!haystack) return []
  const out: KnowledgeEntity[] = []
  for (const entity of catalog) {
    const names = [entity.name, entity.id, ...(entity.aliases || [])]
    if (names.some((n) => normMatch(n).length >= 2 && haystack.includes(normMatch(n)))) {
      out.push(entity)
    }
  }
  return out
}
