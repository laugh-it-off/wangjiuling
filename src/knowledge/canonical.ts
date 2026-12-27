import { createHash } from 'node:crypto'
import type { AppEntity, EntityType } from './types.js'

export interface CatalogCandidate {
  entity: AppEntity
  /** 0 种子、1 已有目录、2 图标库、3 快捷方式、4 当前窗口 */
  priority: number
}

const SYSTEM_IDS = new Set([
  'notepad',
  'calc',
  'mspaint',
  'explorer',
  'taskmgr',
  'control',
  'settings',
  'cmd',
  'powershell',
  'run',
  'regedit'
])

// 这些进程名可能承载很多不同应用，不能拿来做目录合并键。
const HOST_PROCESSES = new Set([
  'explorer',
  'windowsterminal',
  'applicationframehost',
  'textinputhost',
  'browser',
  'electron',
  'search',
  'shellexperiencehost',
  'runtimebroker',
  'sihost',
  'dwm'
])

// 这些进程名或别名可能对应多个真实对象（不同 Python 版本、32/64 位工具），
// 只保留在实体上用于识别，不能拿来做目录合并键。
const AMBIGUOUS_TOKENS = new Set(['python', 'pythonw', 'odbcad32', 'perfmon', 'powershellise'])

const NON_APP_NAME =
  /(?:手册|manual|manuals|documentation|release notes|whats new|whatsnew|readme|帮助|help|说明|网址|website|更新说明|最新版本|在线文档|module docs|online documentation)/i

const SYSTEM_NAME =
  /^(?:character map|component services|computer management|control panel|dfrgui|disk cleanup|event viewer|file explorer|iscsi initiator|livecaptions|magnify|memory diagnostics tool|narrator|odbc data sources|office 语言首选项|on-screen keyboard|performance monitor|print management|recoverydrive|registry editor|remote desktop connection|run|security configuration management|services|speech recognition|steps recorder|system configuration|system information|task scheduler|voiceaccess|windows defender firewall|windows powershell|windows media player legacy|windows 输入体验|wordpad|wsl settings)/i

const EXTRA_ALIASES: Record<string, string[]> = {
  taskmgr: ['task manager'],
  navicat: ['navicat premium 15'],
  fiddler: ['fiddler4'],
  chrome: ['chrome90'],
  explorer: ['file explorer'],
  control: ['control panel'],
  winrar: ['winrar', 'rar'],
  powershell: ['windows powershell'],
  cmd: ['command prompt', '命令提示符', '命令行'],
  notepad: ['notepad', '记事本']
}

function norm(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[\s._\-·]+/g, '')
    .trim()
}

function normProcess(value: string): string {
  return String(value || '').trim().toLowerCase()
}

function normExe(value: string): string {
  return String(value || '').replace(/\//g, '\\').trim().toLowerCase()
}

function validExecutable(value: string | undefined): string | undefined {
  const raw = String(value || '').trim()
  if (!raw) return undefined
  return /\.(?:exe|msc|cpl|bat|cmd|lnk|com)$/i.test(raw) ? raw : undefined
}

export function inferEntityType(entity: AppEntity): EntityType {
  if (entity.type === 'web' || entity.type === 'game') return entity.type
  if ((entity.urls || []).length || /^web-/.test(entity.id || '')) return 'web'
  if (entity.id === 'lol') return 'game'
  if (SYSTEM_IDS.has(String(entity.id || '').toLowerCase())) return 'system'
  if (entity.exe && /^c:\\windows\\/i.test(entity.exe)) return 'system'
  if (SYSTEM_NAME.test(String(entity.name || ''))) return 'system'
  return entity.type || 'desktop'
}

function shortenName(name: string): string {
  return String(name || '')
    .replace(/\s*[-–—]\s*.*$/, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .trim()
}

function looksLikeNonApp(entity: AppEntity): boolean {
  if (entity.source === 'seed') return false
  const name = String(entity.name || '').trim()
  if (!name) return true
  if (NON_APP_NAME.test(name)) return true
  if (/\.(?:txt|html?|url|chm)$/i.test(name)) return true
  return false
}

function baseSlug(name: string): string {
  const ascii = String(name || '')
    .normalize('NFKD')
    .replace(/[^\x00-\x7f]/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (ascii && /[a-z0-9]/.test(ascii)) return ascii.slice(0, 48)
  const hash = createHash('sha1').update(norm(name) || 'app').digest('hex').slice(0, 10)
  return `app-${hash}`
}

function addUnique(list: string[], values: string[], ignoreCase = true): string[] {
  const seen = new Set(list.map((x) => (ignoreCase ? norm(x) : String(x))))
  for (const value of values || []) {
    const raw = String(value || '').trim()
    if (!raw) continue
    const key = ignoreCase ? norm(raw) : raw
    if (!key || seen.has(key)) continue
    seen.add(key)
    list.push(raw)
  }
  return list
}

function mergeCandidates(group: CatalogCandidate[]): AppEntity {
  const ordered = [...group].sort((a, b) => a.priority - b.priority)
  const first = ordered[0].entity
  const name = first.name || ordered.find((x) => x.entity.name)?.entity.name || first.id
  const aliases: string[] = []
  const process: string[] = []
  const windows: string[] = []
  const launch: NonNullable<AppEntity['launch']> = {}
  const hosts: string[] = []
  const urls: string[] = []
  let exe = ''
  let icon = ''
  let tray = false
  let singleInstance = false
  let relaunchNeedsLogin = false
  let uses = 0
  let lastUsed: string | undefined

  for (const candidate of ordered) {
    const e = candidate.entity
    if (!exe && e.exe) exe = e.exe
    if (!icon && e.icon) icon = e.icon
    if (typeof e.tray === 'boolean') tray = tray || e.tray
    if (typeof e.singleInstance === 'boolean') singleInstance = singleInstance || e.singleInstance
    if (typeof e.relaunchNeedsLogin === 'boolean') relaunchNeedsLogin = relaunchNeedsLogin || e.relaunchNeedsLogin
    addUnique(aliases, [e.name, ...(e.aliases || [])].filter((x) => x !== name))
    addUnique(windows, e.windows || [])
    addUnique(hosts, e.hosts || [], false)
    addUnique(urls, e.urls || [], false)
    for (const p of e.process || []) {
      // 种子里的主机进程名保留用于识别；非种子来源不再把通用进程名并入规范实体。
      if (candidate.priority > 0 && HOST_PROCESSES.has(normProcess(p))) continue
      addUnique(process, [p])
    }
    if (e.launch) {
      if (!launch.desktop && e.launch.desktop) launch.desktop = e.launch.desktop
      if (!launch.startMenu && e.launch.startMenu) launch.startMenu = e.launch.startMenu
    }
    const stats = e.stats
    if (stats) {
      uses = Math.max(uses, Number(stats.uses) || 0)
      if (stats.lastUsed && (!lastUsed || String(stats.lastUsed) > String(lastUsed))) lastUsed = stats.lastUsed
    }
  }

  const type = inferEntityType(first)
  return {
    id: first.id,
    name,
    type,
    aliases,
    process: process.length ? process : undefined,
    windows: windows.length ? windows : undefined,
    exe: exe || undefined,
    icon: icon || undefined,
    launch: launch.desktop || launch.startMenu ? launch : undefined,
    singleInstance: singleInstance || undefined,
    tray: tray || undefined,
    relaunchNeedsLogin: relaunchNeedsLogin || undefined,
    hosts: hosts.length ? hosts : undefined,
    urls: urls.length ? urls : undefined,
    source: first.source || ordered.find((x) => x.entity.source)?.entity.source || 'scan',
    stats: { uses, ...(lastUsed ? { lastUsed } : {}) }
  }
}

/**
 * 把多来源应用目录清洗为规范实体：
 * 同一个真实软件只留一个 id；保留种子/已有目录的稳定 id 和启动信息。
 */
export function canonicalizeCatalog(candidates: CatalogCandidate[]): AppEntity[] {
  const list = candidates
    .map((candidate) => ({
      ...candidate,
      entity: {
        ...candidate.entity,
        aliases: [...(candidate.entity.aliases || [])],
        exe: validExecutable(candidate.entity.exe)
      }
    }))
    .filter((candidate) => candidate.entity && candidate.entity.id && !looksLikeNonApp(candidate.entity))
  const parent = list.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }
  const firstByKey = new Map<string, { index: number; seed: boolean }>()
  const link = (key: string, index: number) => {
    if (!key) return
    const prev = firstByKey.get(key)
    if (!prev) {
      firstByKey.set(key, { index, seed: list[index].priority === 0 })
      return
    }
    // 内置种子之间不互相吞并，避免两个真实应用共享泛化别名时被误合并。
    if (prev.seed && list[index].priority === 0) return
    union(prev.index, index)
  }

  for (let i = 0; i < list.length; i++) {
    const e = list[i].entity
    link(`id:${String(e.id).toLowerCase()}`, i)
    for (const token of [e.name, ...(e.aliases || []), ...(e.process || []).filter((p) => !HOST_PROCESSES.has(normProcess(p)))]) {
      const tokenKey = norm(token)
      if (AMBIGUOUS_TOKENS.has(tokenKey)) continue
      if (tokenKey) link(`token:${tokenKey}`, i)
    }
    if (e.exe) link(`exe:${normExe(e.exe)}`, i)
  }

  const groups = new Map<number, CatalogCandidate[]>()
  for (let i = 0; i < list.length; i++) {
    const root = find(i)
    const group = groups.get(root) || []
    group.push(list[i])
    groups.set(root, group)
  }

  const reservedSeedIds = new Set(
    list.filter((x) => x.priority === 0).map((x) => String(x.entity.id).toLowerCase())
  )
  const used = new Set<string>()
  const groupsList = [...groups.values()].sort((a, b) => {
    const ap = Math.min(...a.map((x) => x.priority))
    const bp = Math.min(...b.map((x) => x.priority))
    if (ap !== bp) return ap - bp
    const aName = a[0]?.entity.name || ''
    const bName = b[0]?.entity.name || ''
    return aName.localeCompare(bName)
  })
  const out: AppEntity[] = []
  for (const group of groupsList) {
    const ordered = [...group].sort((a, b) => a.priority - b.priority)
    let chosen = ''
    for (const candidate of ordered) {
      const id = String(candidate.entity.id || '')
      if (!id) continue
      if (!/^(?:lnk|win)-/i.test(id) && (candidate.priority <= 2 || !chosen)) {
        chosen = id
        if (candidate.priority <= 1) break
      }
    }
    if (!chosen) {
      const seed = ordered.find((x) => x.priority === 0)
      chosen = seed?.entity.id || baseSlug(ordered[0]?.entity.name || 'app')
    }
    let finalId = chosen
    let n = 2
    const isSeedGroup = ordered.some((x) => x.priority === 0)
    while (used.has(finalId.toLowerCase()) || (!isSeedGroup && reservedSeedIds.has(finalId.toLowerCase()))) {
      finalId = `${chosen}-${n++}`
    }
    used.add(finalId.toLowerCase())
    const merged = mergeCandidates(ordered)
    merged.id = finalId
    out.push(merged)
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** 给种子/图标条目补类型和已知别名（只做一次，避免维护几十个重复字段）。 */
export function decorateSeed(entity: AppEntity): AppEntity {
  const aliases = addUnique([...(entity.aliases || [])], EXTRA_ALIASES[entity.id] || [])
  return {
    ...entity,
    aliases,
    type: inferEntityType(entity)
  }
}

export function canonicalDisplayName(entity: AppEntity): string {
  return shortenName(entity.name || entity.id) || entity.id
}
