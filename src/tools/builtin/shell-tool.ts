import { exec, spawn } from 'node:child_process'
import type { ToolDefinition } from '../types.js'

const MAX_OUTPUT_CHARS = 20000

function clip(value: string, max = MAX_OUTPUT_CHARS): string {
  const s = String(value || '')
  return s.length > max ? s.slice(0, max) + '\n…（已截断）' : s
}

export function shellTool(): ToolDefinition {
  return {
    name: 'shell_run',
    label: '执行命令',
    description: '在 Windows 命令行执行一条命令并返回输出。会改动系统，属于红档，必须每次确认。',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要执行的命令行' },
        cwd: { type: 'string', description: '可选工作目录' },
        timeoutMs: { type: 'number', description: '超时毫秒，默认 30000，最大 120000' }
      },
      required: ['command']
    },
    risk: 'red',
    timeoutMs: 130000,
    async execute(ctx, args) {
      const command = String(args?.command ?? '').trim()
      if (!command) return { ok: false, error: '缺少 command' }
      const timeout = Math.max(1000, Math.min(120000, Number(args.timeoutMs) || 30000))
      const cwd = args.cwd ? String(args.cwd) : undefined
      const env = { ...process.env }
      delete env.ELECTRON_RUN_AS_NODE
      return await new Promise((resolve) => {
        let settled = false
        let aborted = false
        let child: ReturnType<typeof exec> | null = null
        const onAbort = () => {
          if (aborted || settled) return
          aborted = true
          try {
            if (process.platform === 'win32' && child?.pid) {
              spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
                windowsHide: true,
                stdio: 'ignore'
              })
            }
          } catch {}
          try {
            child?.kill()
          } catch {}
        }
        child = exec(
          command,
          {
            cwd,
            timeout,
            windowsHide: true,
            maxBuffer: 4 * 1024 * 1024,
            encoding: 'utf8',
            env
          },
          (error, stdout, stderr) => {
            if (settled) return
            settled = true
            ctx.signal?.removeEventListener('abort', onAbort)
            const out = clip(stdout || '')
            const errText = clip(stderr || '')
            if (aborted || ctx.signal?.aborted) {
              resolve({
                ok: false,
                text: [out, errText].filter(Boolean).join('\n'),
                error: '已停止命令',
                value: { exitCode: null, killed: true, stdout: out, stderr: errText },
                meta: { command, cwd: cwd || '', exitCode: null, killed: true, stopped: true }
              })
              return
            }
            if (error) {
              const killed = !!(error as { killed?: boolean }).killed
              const code = typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : null
              resolve({
                ok: false,
                text: [out, errText].filter(Boolean).join('\n'),
                error: killed ? `命令超时（${timeout}ms）已终止` : String(error.message || error),
                value: { exitCode: code, killed, stdout: out, stderr: errText },
                meta: { command, cwd: cwd || '', exitCode: code, killed }
              })
              return
            }
            resolve({
              ok: true,
              text: [out, errText].filter(Boolean).join('\n') || '（无输出）',
              value: { exitCode: 0, stdout: out, stderr: errText },
              meta: { command, cwd: cwd || '', exitCode: 0 }
            })
          }
        )
        if (ctx.signal?.aborted) onAbort()
        else ctx.signal?.addEventListener('abort', onAbort, { once: true })
      })
    }
  }
}
