import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AppEntity } from './types.js'

function walkLnk(dir: string, depth: number, out: string[]): void {
  if (depth < 0) return
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walkLnk(full, depth - 1, out)
    else if (e.isFile() && e.name.toLowerCase().endsWith('.lnk')) out.push(full)
  }
}

function shortcutDirs(): Array<{ dir: string; from: 'desktop' | 'startMenu' }> {
  const list: Array<{ dir: string; from: 'desktop' | 'startMenu' }> = [
    { dir: path.join(os.homedir(), 'Desktop'), from: 'desktop' },
    { dir: 'C:\\Users\\Public\\Desktop', from: 'desktop' }
  ]
  const programData = process.env.ProgramData || 'C:\\ProgramData'
  const appData = process.env.APPDATA || ''
  list.push({ dir: path.join(programData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), from: 'startMenu' })
  if (appData) list.push({ dir: path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), from: 'startMenu' })
  return list
}

function slug(s: string): string {
  return 'lnk-' + s.toLowerCase().replace(/[^\w\u4e00-\u9fa5]+/g, '-').replace(/^-|-$/g, '')
}

const SKIP =
  /(卸载|uninstall|帮助|help|readme|说明|网址|website|url|更新|update|手册|manual|manuals|documentation|release notes|whats new|whatsnew|最新版本|新功能|module docs|online documentation)/i

/** 扫桌面和开始菜单的快捷方式（只读，不写 C 盘）。 */
export function scanShortcuts(): AppEntity[] {
  const seen = new Set<string>()
  const apps: AppEntity[] = []
  for (const { dir, from } of shortcutDirs()) {
    const files: string[] = []
    walkLnk(dir, 3, files)
    for (const file of files) {
      const name = path.basename(file, path.extname(file)).trim()
      if (!name || SKIP.test(name)) continue
      const key = name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      apps.push({
        id: slug(name),
        name,
        aliases: [name],
        launch: from === 'desktop' ? { desktop: name } : { startMenu: name },
        source: 'scan'
      })
    }
  }
  return apps
}
