import type { Helper, WindowInfo } from '../hands/helper.js'
import { sleep } from './util.js'

export function normAppName(value: string): string {
  return String(value || '').replace(/\s+/g, '').toLowerCase()
}

export function isSearchPageTitle(title: string): boolean {
  const t = String(title || '')
  return /(?:^|\s)(?:-\s*搜索|-\s*search)|必应|bing\s*搜索|google\s*搜索|百度搜索|搜索\s*-\s*个人|search\s*-\s*personal/i.test(t)
}

/** 打开应用后的严格校验：有进程名必须进程匹配；没有进程名才退回标题匹配，并排除浏览器搜索页。 */
export function windowMatchesApp(w: WindowInfo | null | undefined, processes: string[], names: string[]): boolean {
  if (!w) return false
  const proc = String(w.process || '').toLowerCase()
  if (processes.length) {
    if (processes.includes(proc)) return true
    // UWP 应用的窗口可能挂在 ApplicationFrameHost 下，进程名不是应用自身；此时只能靠标题认。
    if (proc === 'applicationframehost') {
      const frameTitle = normAppName(w.title || '')
      return names.some((n) => {
        const k = normAppName(n)
        return k.length >= 2 && frameTitle.includes(k)
      })
    }
    return false
  }
  const title = normAppName(w.title || '')
  if (!title || isSearchPageTitle(w.title || '')) return false
  return names.some((n) => {
    const k = normAppName(n)
    return k.length >= 2 && title.includes(k)
  })
}

export async function waitForAppWindow(
  hands: Helper,
  processes: string[],
  names: string[],
  timeoutMs = 8000,
  shouldStop?: () => boolean,
  waitIfPaused?: () => Promise<void>
): Promise<WindowInfo | null> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (shouldStop && shouldStop()) throw new Error('已手动停止')
    if (waitIfPaused) await waitIfPaused()
    if (shouldStop && shouldStop()) throw new Error('已手动停止')
    const ws = await hands.windows().catch(() => [] as WindowInfo[])
    const hit = ws.find((w) => windowMatchesApp(w, processes, names))
    if (hit) return hit
    await sleep(250)
  }
  return null
}
