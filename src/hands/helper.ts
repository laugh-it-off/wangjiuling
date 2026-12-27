import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_EXE = path.join(__dirname, '..', '..', 'hands', 'bin', 'win-helper.exe')

export type Json = Record<string, unknown>

function logQuiet(msg: string) {
  try {
    console.error('[helper]', msg)
  } catch {}
}

export interface WindowInfo {
  hwnd: number
  title: string
  process: string
  class?: string
  minimized?: boolean
  rect: { x: number; y: number; w: number; h: number }
  ok?: boolean
}

export interface ElementInfo {
  name: string
  role: string
  automationId: string
  className: string
  enabled: boolean
  rect: { x: number; y: number; w: number; h: number }
}

interface Waiter {
  resolve: (v: Json) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
  cmd: string
}

/** 常驻的 Windows helper 进程：JSON 行协议，一次一条，串行。 */
export class Helper {
  private proc: ChildProcessWithoutNullStreams | null = null
  private queue: Waiter[] = []
  private starting: Promise<void> | null = null
  private closed = false

  constructor(private readonly exe: string = DEFAULT_EXE) {}

  async start(): Promise<void> {
    if (this.proc && !this.closed) return
    if (this.starting) return this.starting
    this.closed = false

    this.starting = new Promise<void>((resolve, reject) => {
      let settled = false
      let startTimer: NodeJS.Timeout | null = null
      let proc: ChildProcessWithoutNullStreams

      const failStart = (err: Error) => {
        if (settled) return
        settled = true
        if (startTimer) clearTimeout(startTimer)
        if (this.proc === proc) {
          this.proc = null
          this.closed = true
        }
        try {
          proc.kill()
        } catch {}
        reject(err)
      }

      try {
        proc = spawn(this.exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (e) {
        this.closed = true
        reject(e instanceof Error ? e : new Error(String(e)))
        return
      }
      this.proc = proc
      // 正常桌面下 exe 缺失会异步发 'error'；不接住会变成未捕获异常
      proc.on('error', (e) => failStart(new Error('helper spawn error: ' + e.message)))
      startTimer = setTimeout(() => failStart(new Error('helper start timeout')), 8000)

      const rl = createInterface({ input: proc.stdout })
      let ready = false
      rl.on('line', (line) => {
        const text = line.trim()
        if (!text) return
        let msg: Json
        try {
          msg = JSON.parse(text) as Json
        } catch {
          return
        }
        if (!ready) {
          ready = true
          if (startTimer) {
            clearTimeout(startTimer)
            startTimer = null
          }
          if (msg.ok) {
            settled = true
            resolve()
          } else {
            failStart(new Error('helper start failed: ' + text))
          }
          return
        }
        const waiter = this.queue.shift()
        if (waiter) {
          clearTimeout(waiter.timer)
          waiter.resolve(msg)
        }
      })

      proc.stderr.on('data', (buf: Buffer) => {
        const s = buf.toString('utf8').trim()
        if (s) console.error('[helper]', s)
      })

      // 管道断开会发 'error'，不接住会变成未捕获异常把进程带走
      proc.stdin.on('error', (e) => logQuiet('helper stdin: ' + e.message))
      proc.stdout.on('error', (e) => logQuiet('helper stdout: ' + e.message))

      proc.on('exit', (code) => {
        const wasReady = ready
        // 只清理“自己”这个进程，别把后来重启的新 helper 置空
        if (this.proc === proc) {
          this.proc = null
          this.closed = true
        }
        const err = new Error(`helper exited (${code})`)
        while (this.queue.length) {
          const w = this.queue.shift()
          if (w) {
            clearTimeout(w.timer)
            w.reject(err)
          }
        }
        if (!wasReady) failStart(err)
      })
    }).finally(() => {
      this.starting = null
    })

    return this.starting
  }

  async call<T = Json>(cmd: Json, timeoutMs = 8000): Promise<T> {
    await this.start()
    const proc = this.proc
    if (!proc || this.closed) throw new Error('helper not running')

    const name = String(cmd.cmd ?? '?')
    const result = await new Promise<Json>((resolve, reject) => {
      // 先建 waiter 再挂定时器：超时时要能把自己从队列里摘掉，
      // 否则队列里留一个已 reject 的僵尸，下一次响应会错配给它，真正的调用方永远等不到。
      const waiter: Waiter = { resolve, reject, timer: undefined as unknown as NodeJS.Timeout, cmd: name }
      waiter.timer = setTimeout(() => {
        const i = this.queue.indexOf(waiter)
        if (i >= 0) this.queue.splice(i, 1)
        if (this.proc === proc) {
          this.proc = null
          this.closed = true
        }
        try {
          proc.kill()
        } catch {}
        reject(new Error(`helper timeout: ${name}`))
      }, timeoutMs)
      this.queue.push(waiter)
      try {
        proc.stdin.write(JSON.stringify(cmd) + '\n')
      } catch (e) {
        const i = this.queue.indexOf(waiter)
        if (i >= 0) this.queue.splice(i, 1)
        clearTimeout(waiter.timer)
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    })
    return result as T
  }

  async stop(): Promise<void> {
    const proc = this.proc
    this.proc = null
    this.closed = true
    if (!proc) return
    try {
      proc.stdin.end()
    } catch {}
    try {
      proc.kill()
    } catch {}
  }

  /* ---------- 常用封装 ---------- */
  async windows(): Promise<WindowInfo[]> {
    const r = await this.call<{ windows: WindowInfo[] }>({ cmd: 'windows' })
    return r.windows ?? []
  }

  async trayClick(name: string, opts: { stage?: 'taskbar' | 'tray' | 'both' } = {}): Promise<Json> {
    return this.call({ cmd: 'trayClick', name, stage: opts.stage || 'both' }, 15000)
  }

  async foreground(): Promise<WindowInfo> {
    return this.call<WindowInfo>({ cmd: 'foreground' })
  }

  async activate(hwnd?: number): Promise<Json> {
    return this.call({ cmd: 'activate', ...(hwnd ? { hwnd } : {}) })
  }

  async screenshot(opts: { hwnd?: number; path?: string; window?: boolean; region?: { x: number; y: number; w: number; h: number } } = {}): Promise<Json> {
    return this.call({ cmd: 'screenshot', ...opts }, 15000)
  }

  async clipboardGet(): Promise<{ ok: boolean; text: string }> {
    return this.call({ cmd: 'clipboard', action: 'get' })
  }

  async clipboardSet(text: string): Promise<Json> {
    return this.call({ cmd: 'clipboard', action: 'set', text })
  }

  async highlightRow(region: { x: number; y: number; w: number; h: number }): Promise<{ ok: boolean; x: number; y: number; top: number; height: number; error?: string }> {
    return this.call({ cmd: 'highlightRow', region }, 20000)
  }

  async activateApp(processName: string, titleHint = ''): Promise<Json> {
    return this.call({ cmd: 'activateApp', process: processName, title: titleHint })
  }

  async windowState(hwnd: number, state: 'max' | 'min' | 'normal'): Promise<Json> {
    return this.call({ cmd: 'windowState', hwnd, state })
  }

  async launch(target: string): Promise<Json> {
    return this.call({ cmd: 'launch', target }, 15000)
  }

  async move(x: number, y: number): Promise<Json> {
    return this.call({ cmd: 'move', x, y })
  }

  async dialogs(): Promise<{ ok: boolean; count: number; dialogs: WindowInfo[] }> {
    return this.call({ cmd: 'dialogs' }, 10000)
  }

  async elements(hwnd?: number, limit = 200): Promise<{ elements: ElementInfo[]; count: number; title: string }> {
    return this.call({ cmd: 'elements', ...(hwnd ? { hwnd } : {}), limit }, 15000)
  }

  async find(sel: {
    hwnd?: number
    name?: string
    nameContains?: string
    role?: string
    index?: number
  }): Promise<{ ok: boolean; found?: boolean; count?: number; elements?: ElementInfo[]; error?: string }> {
    return this.call({ cmd: 'find', ...this.clean(sel) }, 15000)
  }

  async clickElement(sel: {
    hwnd?: number
    name?: string
    nameContains?: string
    role?: string
    index?: number
    button?: 'left' | 'right'
  }): Promise<Json> {
    return this.call({ cmd: 'clickElement', ...this.clean(sel) }, 15000)
  }

  /** 读控件当前值（输入框/文本框），比 OCR 可靠 */
  async getValue(sel: { hwnd?: number; name?: string; nameContains?: string; role?: string }): Promise<{ ok: boolean; value: string; via?: string; error?: string }> {
    return this.call({ cmd: 'getValue', ...this.clean(sel) }, 15000)
  }

  /** 直接用 UIA ValuePattern 写值，比 ctrl+a + 粘贴稳 */
  async setValue(sel: { hwnd?: number; name?: string; nameContains?: string; role?: string; value: string }): Promise<Json> {
    return this.call({ cmd: 'setValue', ...this.clean(sel) }, 15000)
  }

  async click(x: number, y: number, button: 'left' | 'right' = 'left', times = 1): Promise<Json> {
    return this.call({ cmd: 'click', x, y, button, times })
  }

  /** 桌面图标（名字 + 屏幕坐标 + 格子尺寸），走桌面 ListView，不依赖窗口是否可见 */
  async desktopIcons(limit = 200): Promise<{
    ok: boolean
    count: number
    cellW: number
    cellH: number
    icons: Array<{ name: string; x: number; y: number }>
    error?: string
  }> {
    return this.call({ cmd: 'desktopIcons', limit }, 15000)
  }

  async openDesktopIcon(name: string): Promise<Json> {
    return this.call({ cmd: 'openDesktopIcon', name }, 15000)
  }

  async desktopIconsUia(limit = 200): Promise<{
    ok: boolean
    count: number
    cellW: number
    cellH: number
    icons: Array<{ name: string; x: number; y: number; w?: number; h?: number }>
    error?: string
  }> {
    return this.call({ cmd: 'desktopIconsUia', limit }, 15000)
  }

  async openDesktopShell(name: string): Promise<Json> {
    return this.call({ cmd: 'openDesktopShell', name }, 15000)
  }

  async type(text: string): Promise<Json> {
    return this.call({ cmd: 'type', text }, 15000)
  }

  async key(keys: string): Promise<Json> {
    return this.call({ cmd: 'key', keys })
  }

  async scroll(opts: { up?: boolean; amount?: number } = {}): Promise<Json> {
    return this.call({ cmd: 'scroll', up: !!opts.up, amount: opts.amount ?? 3 })
  }

  async drag(x1: number, y1: number, x2: number, y2: number, ms = 500): Promise<Json> {
    return this.call({ cmd: 'drag', x1, y1, x2, y2, ms }, 20000)
  }

  async diff(a: string, b: string, step = 4): Promise<{ ok: boolean; changed: boolean; ratio: number; box?: unknown }> {
    return this.call({ cmd: 'diff', a, b, step }, 20000)
  }

  async doubleClickElement(sel: {
    hwnd?: number
    name?: string
    nameContains?: string
    role?: string
    index?: number
  }): Promise<Json> {
    return this.call({ cmd: 'clickElement', ...this.clean(sel), times: 2 }, 15000)
  }

  private clean<T extends object>(o: T): Partial<T> {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(o)) {
      if (v !== undefined && v !== null && v !== '') out[k] = v
    }
    return out as Partial<T>
  }
}

/** 按标题/进程名找窗口（不区分大小写，优先标题完整包含）。
 *  query 支持用 `|` 分隔多个候选（应对系统语言不同：文件资源管理器|File Explorer）。 */
export function findWindow(list: WindowInfo[], query: string): WindowInfo | null {
  const candidates = query
    .split('|')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  for (const q of candidates) {
    const byTitle = list.find((w) => (w.title || '').toLowerCase().includes(q))
    if (byTitle) return byTitle
  }
  for (const q of candidates) {
    const byProcess = list.find((w) => (w.process || '').toLowerCase().includes(q))
    if (byProcess) return byProcess
  }
  return null
}
