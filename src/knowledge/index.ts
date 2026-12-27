import fs from 'node:fs'
import path from 'node:path'
import type { Helper, WindowInfo } from '../hands/helper.js'
import { canonicalizeCatalog, type CatalogCandidate } from './canonical.js'
import { resolveAppCatalogDir } from './catalog-paths.js'
import { normalize, scoreApp } from './match.js'
import { scanShortcuts } from './scan.js'
import { SEED } from './seed.js'
import type { AppEntity, ResolveHit } from './types.js'

const CATALOG_DIR = resolveAppCatalogDir()
const FILE = path.join(CATALOG_DIR, 'apps.json')
const ICON_LIBRARY_FILE = path.join(CATALOG_DIR, 'icon-library.json')

/** 规范应用目录：种子 + 已有目录 + 扫描 + 当前窗口，统一清洗后按一个真实对象一个 id 保存。 */
export class Knowledge {
  private apps = new Map<string, AppEntity>()
  private loaded = false

  async init(hands?: Helper): Promise<void> {
    if (this.loaded) return
    const candidates: CatalogCandidate[] = []
    const oldApps = this.readCatalogFile()
    const oldStats = new Map<string, { uses: number; lastUsed?: string }>()
    for (const app of oldApps) {
      if (!app.stats) continue
      oldStats.set(`id:${String(app.id).toLowerCase()}`, app.stats)
      oldStats.set(`name:${normalize(app.name)}`, app.stats)
    }
    for (const app of SEED) candidates.push({ entity: app, priority: 0 })
    for (const app of this.readIconLibrary()) candidates.push({ entity: app, priority: 2 })
    for (const app of scanShortcuts()) candidates.push({ entity: app, priority: 3 })
    for (const app of await this.readVisibleWindows(hands)) candidates.push({ entity: app, priority: 4 })

    const canonical = canonicalizeCatalog(candidates)
    for (const app of canonical) {
      const old = oldStats.get(`id:${app.id.toLowerCase()}`) || oldStats.get(`name:${normalize(app.name)}`)
      const stats = {
        uses: Math.max(app.stats?.uses ?? 0, old?.uses ?? 0),
        ...(app.stats?.lastUsed || old?.lastUsed
          ? { lastUsed: String(app.stats?.lastUsed || old?.lastUsed) }
          : {})
      }
      this.apps.set(app.id, { ...app, stats })
    }
    this.loaded = true
    this.save()
  }

  list(): AppEntity[] {
    return [...this.apps.values()].sort(
      (a, b) => (b.stats?.uses ?? 0) - (a.stats?.uses ?? 0) || a.name.localeCompare(b.name)
    )
  }

  get(id: string): AppEntity | undefined {
    return this.apps.get(id)
  }

  /** 解析一句中文/拼音，返回最可能的几个实体。 */
  resolve(query: string, limit = 5): ResolveHit[] {
    const hits: ResolveHit[] = []
    for (const entity of this.apps.values()) {
      const { score, reason } = scoreApp(entity, query)
      if (score <= 0) continue
      const bonus = Math.min(5, (entity.stats?.uses ?? 0) * 0.5)
      hits.push({ entity, score: score + bonus, reason })
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit)
  }

  recordUse(id: string): void {
    const a = this.apps.get(id)
    if (!a) return
    a.stats = { uses: (a.stats?.uses ?? 0) + 1, lastUsed: new Date().toISOString() }
    this.save()
  }

  save(): void {
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true })
      const payload = JSON.stringify({ version: 2, apps: this.list() }, null, 2)
      const tmp = FILE + '.tmp'
      fs.writeFileSync(tmp, payload, 'utf8')
      try {
        fs.renameSync(tmp, FILE)
      } catch {
        fs.writeFileSync(FILE, payload, 'utf8')
        try {
          fs.rmSync(tmp, { force: true })
        } catch {}
      }
    } catch {
      /* 写不了不影响内存里的匹配 */
    }
  }

  private readCatalogFile(): AppEntity[] {
    try {
      const raw = JSON.parse(fs.readFileSync(FILE, 'utf8')) as { apps?: AppEntity[] }
      return (raw.apps || []).filter((a) => a && a.id && a.name)
    } catch {
      return []
    }
  }

  private readIconLibrary(): AppEntity[] {
    try {
      const raw = JSON.parse(fs.readFileSync(ICON_LIBRARY_FILE, 'utf8')) as {
        apps?: Array<{
          id?: string
          names?: string[]
          process?: string[]
          exe?: string
          icon?: string
          shortcuts?: Array<{ name?: string; from?: string }>
        }>
      }
      const out: AppEntity[] = []
      for (const item of raw.apps || []) {
        const names = (item.names || []).map(String).filter(Boolean)
        const procs = (item.process || []).map(String).filter(Boolean)
        const exe = String(item.exe || '')
        const shortcuts = Array.isArray(item.shortcuts) ? item.shortcuts : []
        const launch: NonNullable<AppEntity['launch']> = {}
        for (const s of shortcuts) {
          if (!s?.name) continue
          if (s.from === 'desktop' && !launch.desktop) launch.desktop = s.name
          if (s.from === 'startMenu' && !launch.startMenu) launch.startMenu = s.name
        }
        const id = String(item.id || '')
        if (!id && !names.length) continue
        out.push({
          id: id || `icon-app-${out.length + 1}`,
          name: names[0] || id,
          aliases: names,
          process: procs,
          exe: exe || undefined,
          icon: item.icon || undefined,
          launch: launch.desktop || launch.startMenu ? launch : undefined,
          source: 'icon-library',
          stats: { uses: 0 }
        })
      }
      return out
    } catch {
      return []
    }
  }

  private async readVisibleWindows(hands?: Helper): Promise<AppEntity[]> {
    if (!hands) return []
    const out: AppEntity[] = []
    let wins: WindowInfo[] = []
    try {
      wins = await hands.windows()
    } catch {
      return out
    }
    const seen = new Set<string>()
    for (const w of wins) {
      const proc = (w.process || '').trim()
      if (!proc) continue
      const title = String(w.title || '').trim()
      if (!title || title === 'Program Manager') continue
      if (/王久灵控制台|王久灵/.test(title)) continue
      const key = proc.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      const name = title.split(' - ')[0].trim() || title
      out.push({
        id: 'win-' + proc.toLowerCase(),
        name,
        aliases: [name],
        process: [proc],
        windows: [title],
        source: 'scan',
        stats: { uses: 0 }
      })
    }
    return out
  }
}

export function findEntityByName(apps: AppEntity[], name: string): AppEntity | undefined {
  const n = normalize(name)
  return apps.find((a) => normalize(a.name) === n || (a.aliases || []).some((x) => normalize(x) === n))
}
