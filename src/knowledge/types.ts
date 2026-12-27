export type EntityType = 'desktop' | 'web' | 'system' | 'game'

export interface AppEntity {
  id: string
  name: string
  /** 规范类型：桌面应用 / 网页应用 / 系统应用 / 游戏。 */
  type?: EntityType
  /** 别名：中文叫法、英文名、拼音、常见简称 */
  aliases: string[]
  /** 进程名（不带 .exe），用于判断"是否已在运行" */
  process?: string[]
  /** 窗口标题里出现就算命中 */
  windows?: string[]
  /** 可执行文件路径（能直接启动时用） */
  exe?: string
  /** 离线图标库里的 PNG，相对 data/app-catalog/ 目录，例如 icons/chrome.png */
  icon?: string
  /** 桌面图标名 / 开始菜单名 */
  launch?: { desktop?: string; startMenu?: string }
  /** 单实例应用：进程在跑就只等窗口，绝不能重开 */
  singleInstance?: boolean
  /** 会最小化到托盘；找不到可见主窗口时才找托盘溢出 */
  tray?: boolean
  /** 重开会要求扫码/重新登录；运行中找不到主窗口时不要重新启动 */
  relaunchNeedsLogin?: boolean
  /** 宿主/父实体 id（浏览器、游戏启动器等）；任务目标本身不因此改变。 */
  hosts?: string[]
  /** 网页应用的 URL / 域名匹配规则。 */
  urls?: string[]
  source?: 'seed' | 'scan' | 'learned' | 'icon-library'
  stats?: { uses: number; lastUsed?: string }
}

export interface ResolveHit {
  entity: AppEntity
  score: number
  reason: string
}
