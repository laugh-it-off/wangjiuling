import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ToolDefinition } from '../types.js'
import { openApplication } from '../../runtime/app-launcher.js'
import { normAppName, windowMatchesApp, waitForAppWindow } from '../../runtime/window-match.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..', '..', '..')

/**
 * 直接启动应用：优先用知识库里的 exe 直接启动并校验窗口；
 * 已在运行/无 exe 时才回退旧 GUI 启动链（任务栏/托盘/桌面/开始菜单）。
 */
export function appLaunchTool(): ToolDefinition {
  return {
    name: 'app_launch',
    label: '启动应用',
    description: '打开或恢复一个本机应用（优先直接启动 exe，失败才走桌面/GUI 兜底）。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '应用名称或应用目录中的实体 id' }
      },
      required: ['name']
    },
    risk: 'yellow',
    timeoutMs: 60000,
    async execute(ctx, args) {
      const name = String(args.name || '').trim()
      if (!name) return { ok: false, error: '缺少应用名 name' }
      const hands = ctx.hands
      const kb = ctx.knowledge
      if (!hands || !kb) return { ok: false, error: '启动应用需要桌面运行时（helper/知识库）' }
      try {
        const shouldStop = () => !!ctx.signal?.aborted
        if (shouldStop()) return { ok: false, error: '已停止' }
        const hits = kb.resolve(name)
        if (!hits.length) return { ok: false, error: `不认识「${name}」` }
        const app = hits[0].entity
        const appKey = normAppName(app.name)
        const sameName = hits.filter((h) => h.entity && normAppName(h.entity.name) === appKey).map((h) => h.entity)
        const processes = [
          ...new Set(
            [...(app.process || []), ...sameName.flatMap((e) => e.process || [])]
              .map((p) => String(p || '').toLowerCase())
              .filter(Boolean)
          )
        ]
        const names = [
          ...new Set(
            [
              name,
              app.name,
              ...(app.aliases || []),
              ...(app.windows || []),
              ...sameName.flatMap((e) => [...(e.aliases || []), ...(e.windows || [])])
            ]
              .filter(Boolean)
              .map(String)
          )
        ]
        const log = ctx.log || (() => {})

        // 1) 已经有一个可见窗口：直接激活，不重复启动。
        const visible = (await hands.windows().catch(() => [])).find((w) => windowMatchesApp(w, processes, names))
        if (visible) {
          try {
            const fg = await hands.foreground()
            if (!fg || fg.hwnd !== visible.hwnd) await hands.activate(visible.hwnd)
          } catch {}
          kb.recordUse(app.id)
          return { ok: true, text: `恢复运行中的「${app.name}」（${visible.title || '已激活'}）`, meta: { app: app.id, via: 'activate' } }
        }

        // 2) 进程在跑但没有可见窗口：可能是托盘/隐藏状态，绝不再启动第二个实例。
        if (shouldStop()) return { ok: false, error: '已停止' }
        let anyWindow = 0
        for (const proc of processes) {
          if (shouldStop()) return { ok: false, error: '已停止' }
          try {
            const aw = await hands.call<{ count: number }>({ cmd: 'appWindows', process: proc })
            anyWindow += aw.count || 0
          } catch {}
        }
        if (anyWindow > 0) {
          log(`app_launch ${app.id}: process running without visible window, fallback to recovery chain`)
          const text = await openApplication({
            hands,
            knowledge: kb,
            runsDir: ctx.runsDir || path.join(process.env.WANGJIULING_DATA_DIR || process.env.WANGJIULING_USERDATA || path.join(ROOT, 'data'), 'runs'),
            log,
            step: { name },
            shouldStop
          })
          return { ok: true, text, meta: { app: app.id, via: 'recover' } }
        }

        // 3) 有已知 exe：直接启动并验证窗口，这是比 GUI 链更稳的主路径。
        if (shouldStop()) return { ok: false, error: '已停止' }
        const exe = app.exe || sameName.find((e) => e.exe)?.exe || ''
        if (exe && fs.existsSync(exe)) {
          log(`app_launch ${app.id}: direct launch ${exe}`)
          const r = await hands.launch(exe)
          if (r && r.ok) {
            const opened = await waitForAppWindow(hands, processes, names, 10000, shouldStop)
            if (opened) {
              try {
                const fg = await hands.foreground()
                if (!fg || fg.hwnd !== opened.hwnd) await hands.activate(opened.hwnd)
              } catch {}
              kb.recordUse(app.id)
              return {
                ok: true,
                text: `直接启动 ${exe} → ${opened.title || app.name}`,
                meta: { app: app.id, via: 'exe', exe }
              }
            }
          }
          log(`app_launch ${app.id}: direct launch did not verify, fallback`)
        }

        // 4) 无 exe / 直接启动失败：回退原有 GUI 启动链。
        if (shouldStop()) return { ok: false, error: '已停止' }
        const text = await openApplication({
          hands,
          knowledge: kb,
          runsDir: ctx.runsDir || path.join(process.env.WANGJIULING_DATA_DIR || process.env.WANGJIULING_USERDATA || path.join(ROOT, 'data'), 'runs'),
          log,
          step: { name },
          shouldStop
        })
        if (shouldStop()) return { ok: false, error: '已停止' }
        return { ok: true, text, meta: { app: app.id, via: 'gui-fallback' } }
      } catch (e) {
        return { ok: false, error: e && (e as Error).message ? (e as Error).message : String(e) }
      }
    }
  }
}
