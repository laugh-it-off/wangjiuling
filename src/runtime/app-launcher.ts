import fs from 'node:fs'
import path from 'node:path'
import type { Helper, WindowInfo } from '../hands/helper.js'
import { normalizeText, ocrImage } from '../hands/ocr.js'
import { resolveAppCatalogDir } from '../knowledge/catalog-paths.js'
import type { Knowledge } from '../knowledge/index.js'
import type { AppEntity } from '../knowledge/types.js'
import { sleep, formatFileTime } from './util.js'
import { normAppName, windowMatchesApp, waitForAppWindow } from './window-match.js'

export interface OpenApplicationOptions {
  hands: Helper
  knowledge: Knowledge
  runsDir: string
  log?: (msg: string) => void
  step: { name: string }
  shouldStop?: () => boolean
  waitIfPaused?: () => Promise<void>
}

async function waitAbortable(
  ms: number,
  shouldStop?: () => boolean,
  waitIfPaused?: () => Promise<void>
): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (shouldStop && shouldStop()) throw new Error('已手动停止')
    if (waitIfPaused) await waitIfPaused()
    if (shouldStop && shouldStop()) throw new Error('已手动停止')
    await sleep(Math.min(100, end - Date.now()))
  }
}

/** 打开/恢复应用：任务栏 → 托盘（仅 tray 应用）→ 桌面图标 → 开始菜单 OCR → exe。 */
export async function openApplication(opts: OpenApplicationOptions): Promise<string> {
  await opts.waitIfPaused?.()
  const { hands, knowledge, runsDir, log = () => {}, step, shouldStop, waitIfPaused } = opts
        const kb = knowledge
        if (!kb) throw new Error('没有加载应用知识库')
        const hits = kb.resolve(step.name)
        if (!hits.length) throw new Error(`不认识「${step.name}」`)
        const app = hits[0].entity
        const appKey = normAppName(app.name)
        const sameName = hits
          .filter((h) => h.entity && normAppName(h.entity.name) === appKey)
          .map((h) => h.entity)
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
              step.name,
              app.name,
              ...(app.aliases || []),
              ...(app.windows || []),
              ...sameName.flatMap((e) => [...(e.aliases || []), ...(e.windows || [])])
            ]
              .filter(Boolean)
              .map(String)
          )
        ]
        const queryCandidates = [
          ...new Set([app.name, step.name, ...(app.aliases || [])].filter(Boolean).map(String))
        ]
        const knownExe = app.exe || sameName.find((e) => e.exe)?.exe || ''

        // 快速路径：先只看当前可见窗口（快）；有可见窗口直接激活，避免无谓的进程枚举。
        const visibleNow = (await hands.windows().catch(() => [] as WindowInfo[])).find((w) =>
          windowMatchesApp(w, processes, names)
        )
        if (visibleNow) {
          try {
            const fg = await hands.foreground()
            if (!windowMatchesApp(fg, processes, names)) await hands.activate(visibleNow.hwnd)
          } catch {}
          kb.recordUse(app.id)
          return `恢复运行中的「${app.name}」（${visibleNow.title || '已激活'}）`
        }

        // 有已知 exe、且不是“重开要登录”的聊天类：直接启动并验证，跳过慢速的任务栏/托盘/开始菜单枚举。
        if (knownExe && fs.existsSync(knownExe) && !app.relaunchNeedsLogin) {
          await waitIfPaused?.()
          log(`openApp ${app.id}: fast direct exe ${knownExe}`)
          const launched = await hands.launch(knownExe).catch(() => null)
          if (launched && launched.ok) {
            const opened = await waitForAppWindow(hands, processes, names, 10000, shouldStop, waitIfPaused)
            if (opened) {
              try {
                const fg = await hands.foreground()
                if (!windowMatchesApp(fg, processes, names)) await hands.activate(opened.hwnd)
              } catch {}
              kb.recordUse(app.id)
              return `直接启动 ${knownExe} → ${opened.title || app.name}`
            }
          }
          log(`openApp ${app.id}: fast direct exe did not verify, fallback`)
        }

        // 0) 已经在运行（哪怕缩到托盘/最小化）：叫回来，绝不重复启动新实例
        let anyWindow = 0
        for (const proc of processes) {
          const r = await hands.activateApp(proc, app.name)
          if (r.ok) {
            await waitAbortable(300, shouldStop, waitIfPaused)
            kb.recordUse(app.id)
            return `恢复运行中的「${app.name}」（${r.title}）`
          }
          try {
            const aw = await hands.call<{ count: number }>({ cmd: 'appWindows', process: proc })
            anyWindow += aw.count || 0
          } catch {
            /* 查不到就当没运行 */
          }
        }
        // 有些应用启动慢（Win11 记事本转 UWP）：再等一会儿重新看一眼，避免重复启动
        await waitAbortable(900, shouldStop, waitIfPaused)
        const late = (await hands.windows()).find((w) =>
          processes.includes((w.process || '').toLowerCase())
        )
        if (late) {
          await hands.activate(late.hwnd)
          kb.recordUse(app.id)
          return `恢复运行中的「${app.name}」（延迟出现：${late.title}）`
        }

        // 有已知 exe 且文件存在：优先直接启动，避免每次都走任务栏/桌面/开始菜单 OCR 慢链。
        if (knownExe && fs.existsSync(knownExe)) {
          await waitIfPaused?.()
          log(`openApp ${app.id}: direct exe ${knownExe}`)
          const launched = await hands.launch(knownExe).catch(() => null)
          if (launched && launched.ok) {
            const opened = await waitForAppWindow(hands, processes, names, 10000, shouldStop, waitIfPaused)
            if (opened) {
              try {
                const fg = await hands.foreground()
                if (!windowMatchesApp(fg, processes, names)) await hands.activate(opened.hwnd)
              } catch {}
              kb.recordUse(app.id)
              return `直接启动 ${knownExe} → ${opened.title || app.name}`
            }
          }
          log(`openApp ${app.id}: direct exe did not verify, fallback`)
        }

        // 先找任务栏按钮（所有应用都试）；只有会最小化到托盘的应用才继续找托盘溢出，浏览器之类不找。
        const taskbarHit = await tryTrayStage(hands, queryCandidates, processes, names, 'taskbar', shouldStop, waitIfPaused)
        if (taskbarHit) {
          kb.recordUse(app.id)
          return `任务栏图标「${app.name}」`
        }
        if (canHideToTray(app)) {
          const trayHit = await tryTrayStage(hands, queryCandidates, processes, names, 'tray', shouldStop, waitIfPaused)
          if (trayHit) {
            kb.recordUse(app.id)
            return `托盘图标「${app.name}」`
          }
        }

        // 进程在跑却没有可用主窗口：
        // - 单实例应用：只等，绝不再启动，避免开出第二个实例
        if (anyWindow > 0 && app.singleInstance) {
          for (let i = 0; i < 20; i++) {
            await waitAbortable(500, shouldStop, waitIfPaused)
            const ws = await hands.windows()
            const found = ws.find((w) =>
              processes.includes((w.process || '').toLowerCase())
            )
            if (found) {
              kb.recordUse(app.id)
              return `恢复运行中的「${app.name}」（等待后出现：${found.title}）`
            }
          }
          throw new Error(`「${app.name}」在运行但窗口迟迟没出来，请手动打开`)
        }
        // 聊天类：重开会要求扫码登录，禁止重开（由知识库字段声明）
        if (anyWindow > 0 && app.relaunchNeedsLogin) {
          throw new Error(`「${app.name}」在运行但找不到主窗口（可能在托盘），请手动打开`)
        }

        // 1) 已经在运行：直接激活，不重复启动
        const wins = await hands.windows()
        const running = wins.find(
          (w) =>
            processes.includes((w.process || '').toLowerCase()) ||
            (app.windows || []).some((t) => (w.title || '').includes(t))
        )
        if (running) {
          await hands.activate(running.hwnd)
          kb.recordUse(app.id)
          return `激活「${app.name}」`
        }

        // 2) 桌面图标：双击
        let icons = await hands.desktopIcons(300)
        if (!Array.isArray(icons && icons.icons) || !icons.icons.length) {
          await waitAbortable(400, shouldStop, waitIfPaused)
          icons = await hands.desktopIcons(300)
        }
        if ((!Array.isArray(icons && icons.icons) || !icons.icons.length)) {
          // ListView 内存读取失败（常见于权限不一致，open process failed）：换 UIA 枚举桌面图标。
          const uiaIcons = await hands.desktopIconsUia(300).catch(() => null)
          if (uiaIcons && Array.isArray(uiaIcons.icons) && uiaIcons.icons.length) {
            icons = uiaIcons
            log(`openApp desktopIconsUia fallback: ${uiaIcons.icons.length}`)
          }
        }
        const iconList = Array.isArray(icons && icons.icons) ? icons.icons : []
        if (!iconList.length) {
          log(`openApp desktopIcons empty: ${JSON.stringify(icons && { ok: icons.ok, count: icons.count, error: icons.error })}`)
        }
        const icon =
          iconList.find((i) => names.some((n) => i.name === n)) ??
          iconList.find((i) => names.some((n) => i.name.includes(n))) ??
          iconList.find((i) => iconShortcutMatchesApp(i.name, app.id, app.name, knownExe, processes, names))
        log(`openApp ${step.name} -> ${app.id}(${app.name}); desktop=${iconList.length}, icon=${icon ? icon.name : '-'}`)
        if (icon) {
          const cx = icon.x + Math.round((icons.cellW || 75) / 2)
          const cy = icon.y + Math.round((icons.cellH || 85) * 0.32)
          // 先用 UIA 直接触发桌面图标，不受桌面被控制台/其他窗口遮挡影响
          let opened: WindowInfo | null = null
          const uia = await hands.openDesktopIcon(icon.name).catch(() => null)
          if (uia && uia.ok) opened = await waitForAppWindow(hands, processes, names, 3500, shouldStop, waitIfPaused)
          log(`openApp desktop uia1=${uia && uia.ok ? 'ok' : 'fail'} opened=${opened ? opened.title : '-'}`)
          if (!opened) {
            // 桌面被遮挡时 UIA 可能不生效：先 Win+D 显示桌面，再 UIA 触发一次；仍不行再双击兜底
            await hands.key('win+d').catch(() => {})
            await waitAbortable(800, shouldStop, waitIfPaused)
            const uia2 = await hands.openDesktopIcon(icon.name).catch(() => null)
            if (uia2 && uia2.ok) opened = await waitForAppWindow(hands, processes, names, 3500, shouldStop, waitIfPaused)
            log(`openApp desktop uia2=${uia2 && uia2.ok ? 'ok' : 'fail'} opened=${opened ? opened.title : '-'}`)
            if (!opened) {
              await hands.click(cx, cy, 'left', 2)
              opened = await waitForAppWindow(hands, processes, names, 3500, shouldStop, waitIfPaused)
            }
          }
          if (opened) {
            try {
              const fg = await hands.foreground()
              if (!windowMatchesApp(fg, processes, names)) await hands.activate(opened.hwnd)
            } catch {}
            kb.recordUse(app.id)
            return `桌面图标「${icon.name}」`
          }
        }
        if (!icon || !iconList.length) {
          // 桌面 ListView 枚举失败（图标库/遮挡场景）时，用 Shell.Application 直接按桌面项目名打开。
          const shellNames = [
            ...iconLibraryShortcutNames(app.id, app.name, knownExe, processes, names),
            ...(app.launch?.desktop ? [app.launch.desktop] : []),
            ...names
          ]
          const seen = new Set<string>()
          for (const nm of shellNames) {
            const key = nm.trim().toLowerCase()
            if (!key || seen.has(key)) continue
            seen.add(key)
            if (seen.size > 8) break
            const sr = await hands.openDesktopShell(nm).catch(() => null)
            if (!sr || !sr.ok) continue
            const opened = await waitForAppWindow(hands, processes, names, 3000, shouldStop, waitIfPaused)
            if (!opened) continue
            try {
              const fg = await hands.foreground()
              if (!windowMatchesApp(fg, processes, names)) await hands.activate(opened.hwnd)
            } catch {}
            kb.recordUse(app.id)
            return `桌面图标「${nm}」`
          }
        }

        // 3) 兜底：开始菜单搜索（先 OCR 比对“应用”结果，确认是目标才回车；不对绝不打开）
        let startMenuError = ''
        try {
          const opened = await openFromStartMenuVerified(
            hands,
            runsDir,
            queryCandidates.slice(0, 4),
            processes,
            names,
            shouldStop,
            waitIfPaused
          )
          kb.recordUse(app.id)
          return `开始菜单搜索「${opened.title}」`
        } catch (e) {
          startMenuError = e && (e as Error).message ? (e as Error).message : String(e)
        }

        // 4) 最后兜底：已知 exe 直接启动（有些应用开始菜单识别不到）
        if (knownExe) {
          const beforeExe = new Set((await hands.windows()).map((w) => w.hwnd))
          const r = await hands.launch(knownExe)
          if (r.ok) {
            for (let i = 0; i < 40; i++) {
              await waitAbortable(500, shouldStop, waitIfPaused)
              const ws = await hands.windows()
              const opened = ws.find((w) => windowMatchesApp(w, processes, names))
              if (opened && !beforeExe.has(opened.hwnd)) {
                kb.recordUse(app.id)
                return `启动 ${knownExe} → ${opened.title}`
              }
            }
            const ws = await hands.windows()
            const alive = ws.find((w) => windowMatchesApp(w, processes, names))
            if (alive) {
              kb.recordUse(app.id)
              return `启动 ${knownExe}（窗口已就绪：${alive.title}）`
            }
            throw new Error(`已启动「${app.name}」但窗口迟迟没出来，请稍后重试（不会重复启动）`)
          }
        }
        throw new Error(startMenuError || `没有找到可打开的「${app.name}」`)
}

let iconLibraryCache: { at: number; apps: Array<Record<string, unknown>> } | null = null

function readIconLibraryApps(): Array<Record<string, unknown>> {
  const file = path.join(resolveAppCatalogDir(), 'icon-library.json')
  try {
    const st = fs.statSync(file)
    if (iconLibraryCache && iconLibraryCache.at === st.mtimeMs) return iconLibraryCache.apps
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { apps?: unknown }
    const apps = Array.isArray(raw.apps) ? (raw.apps as Array<Record<string, unknown>>) : []
    iconLibraryCache = { at: st.mtimeMs, apps }
    return apps
  } catch {
    return []
  }
}

function normalizeExePath(value: string): string {
  return String(value || '').replace(/\//g, '\\').toLowerCase()
}

/** 用离线图标库的快捷方式名兜底：桌面的 chrome90 即使没进实体别名，也能按目标/进程/名字认成 Chrome。 */
function iconShortcutMatchesApp(
  iconName: string,
  appId: string,
  appName: string,
  exe: string,
  processes: string[],
  names: string[]
): boolean {
  const key = normAppName(iconName)
  if (!key) return false
  const idKey = normAppName(appId)
  const nameKey = normAppName(appName)
  const exeKey = normalizeExePath(exe)
  const procSet = new Set(processes.map((p) => String(p).toLowerCase()))
  const nameSet = new Set(names.map((n) => normAppName(n)))
  for (const entry of readIconLibraryApps()) {
    const shortcuts = Array.isArray(entry.shortcuts) ? (entry.shortcuts as Array<Record<string, unknown>>) : []
    const entryNames = [
      ...(Array.isArray(entry.names) ? (entry.names as string[]) : []),
      ...shortcuts.map((s) => s && s.name)
    ]
      .filter(Boolean)
      .map((n) => normAppName(String(n)))
    if (!entryNames.includes(key)) continue
    if (idKey && normAppName(String(entry.id || '')) === idKey) return true
    if (entry.exe && exeKey && normalizeExePath(String(entry.exe)) === exeKey) return true
    const entryProcs = (Array.isArray(entry.process) ? (entry.process as string[]) : []).map((p) => String(p).toLowerCase())
    if (entryProcs.some((p) => procSet.has(p))) return true
    if (nameKey && entryNames.includes(nameKey)) return true
    if (entryNames.some((n) => nameSet.has(n))) return true
  }
  return false
}

/** 从离线图标库找出这个应用对应的桌面快捷方式候选名（用于桌面 ListView 枚举失败时兜底）。 */
function iconLibraryShortcutNames(
  appId: string,
  appName: string,
  exe: string,
  processes: string[],
  names: string[]
): string[] {
  const idKey = normAppName(appId)
  const nameKey = normAppName(appName)
  const exeKey = normalizeExePath(exe)
  const procSet = new Set(processes.map((p) => String(p).toLowerCase()))
  const nameSet = new Set(names.map((n) => normAppName(n)))
  const out: string[] = []
  for (const entry of readIconLibraryApps()) {
    const shortcuts = Array.isArray(entry.shortcuts) ? (entry.shortcuts as Array<Record<string, unknown>>) : []
    const entryNames = [
      ...(Array.isArray(entry.names) ? (entry.names as string[]) : []),
      ...shortcuts.map((s) => s && s.name)
    ]
      .filter(Boolean)
      .map((n) => String(n))
    const entryKeys = entryNames.map((n) => normAppName(n))
    let matched = false
    if (idKey && normAppName(String(entry.id || '')) === idKey) matched = true
    if (!matched && entry.exe && exeKey && normalizeExePath(String(entry.exe)) === exeKey) matched = true
    const entryProcs = (Array.isArray(entry.process) ? (entry.process as string[]) : []).map((p) => String(p).toLowerCase())
    if (!matched && entryProcs.some((p) => procSet.has(p))) matched = true
    if (!matched && nameKey && entryKeys.includes(nameKey)) matched = true
    if (!matched && entryKeys.some((n) => nameSet.has(n))) matched = true
    if (!matched) continue
    for (const s of shortcuts) if (s && s.name) out.push(String(s.name))
    for (const n of entryNames) out.push(n)
  }
  return [...new Set(out.filter(Boolean))]
}

/** stage=taskbar 只找任务栏按钮；stage=tray 才找托盘溢出。点击后必须验证真的出现了目标窗口。 */
async function tryTrayStage(
  hands: Helper,
  candidates: string[],
  processes: string[],
  names: string[],
  stage: 'taskbar' | 'tray',
  shouldStop?: () => boolean,
  waitIfPaused?: () => Promise<void>
): Promise<WindowInfo | null> {
  let clicked = false
  for (const name of candidates) {
    if (!name) continue
    await waitIfPaused?.()
    const r = await hands.trayClick(name, { stage }).catch(() => null)
    if (!r || !r.ok) continue
    clicked = true
    const hit = await waitForAppWindow(hands, processes, names, 6000, shouldStop, waitIfPaused)
    if (hit) {
      try {
        const fg = await hands.foreground()
        if (!windowMatchesApp(fg, processes, names)) await hands.activate(hit.hwnd)
      } catch {}
      return hit
    }
  }
  if (clicked && stage === 'tray') {
    try {
      const fg = await hands.foreground()
      if (/ShellExperienceHost|StartMenuExperienceHost|SearchHost/i.test(String(fg.process || ''))) {
        await hands.key('esc')
      }
    } catch {}
  }
  return null
}

/** 开始菜单搜索：必须先 OCR 确认“最佳匹配”确实是带“应用”标记的结果，才按回车。 */
async function openFromStartMenuVerified(
  hands: Helper,
  runsDir: string,
  queries: string[],
  processes: string[],
  names: string[],
  shouldStop?: () => boolean,
  waitIfPaused?: () => Promise<void>
): Promise<WindowInfo> {
  for (const query of queries) {
    if (!query) continue
    await waitIfPaused?.()
    await hands.key('win')
    await waitAbortable(450, shouldStop, waitIfPaused)
    await hands.type(query)
    await waitAbortable(1400, shouldStop, waitIfPaused)
    const searchWin = await hands.foreground().catch(() => null)
    const isSearch =
      !!searchWin &&
      (/SearchHost|StartMenuExperienceHost|SearchApp/i.test(String(searchWin.process || '')) ||
        /^(?:搜索|search|开始|start)$/i.test(String(searchWin.title || '')))
    if (!isSearch || !searchWin) {
      await hands.key('esc').catch(() => {})
      continue
    }
    const shotPath = path.join(runsDir, `start-search-${formatFileTime(new Date())}.png`)
    const shot = await hands.screenshot({ hwnd: searchWin.hwnd, path: shotPath }).catch(() => null)
    if (!shot || !shot.ok) {
      await hands.key('esc').catch(() => {})
      continue
    }
    const ocr = await ocrImage(String(shot.path || shotPath), 15000).catch(() => null)
    if (!ocr || !ocr.ok) {
      await hands.key('esc').catch(() => {})
      continue
    }
    const lines = (ocr.lines || [])
      .map((l) => {
        const words = l.words || []
        const xs = words.map((w) => w.x)
        const ys = words.map((w) => w.y)
        return {
          text: normalizeText(l.text || ''),
          x: xs.length ? Math.min(...xs) : 0,
          y: ys.length ? Math.min(...ys) : 0
        }
      })
      .filter((l) => l.text)
    const labels = lines.filter((l) => /^(?:应用|app)$/i.test(l.text))
    // 应用结果右侧会出现“打开文件位置/固定到任务栏/卸载”等动作；网页搜索建议没有这些。
    const appHints = lines.some((l) =>
      /卸载|打开文件|固定到|管理员.*运行|uninstall|openfilelocation|pin to/i.test(l.text)
    )
        const candidates = names.map(normAppName).filter((n) => n.length >= 2)
        const appResult = lines.find((line) => {
          const exactName = candidates.some(
            (c) => line.text === c || (line.text.startsWith(c) && line.text.length <= c.length + 8)
          )
          const matchesName = candidates.some((c) => line.text === c || line.text.includes(c))
          if (!matchesName) return false
          // 搜索框里的查询词也在 y<120 的位置，不能把查询词本身当成应用结果；
          // “最佳匹配”里的应用名（可能 OCR 认不出灰色的“应用”副标题）在下方，按精确名字放行。
          if (exactName && line.y > 120) return true
          const subtitle = labels.some(
            (label) => label.y > line.y && label.y - line.y <= 48 && Math.abs(label.x - line.x) <= 220
          )
      return subtitle || appHints
    })
    if (!appResult) {
      await hands.key('esc').catch(() => {})
      continue
    }
    await hands.key('enter')
    const opened = await waitForAppWindow(hands, processes, names, 15000, shouldStop, waitIfPaused)
    if (!opened) throw new Error(`开始菜单打开了「${query}」但没确认到目标窗口，已停止，不当作成功`)
    try {
      const fg = await hands.foreground()
      if (!windowMatchesApp(fg, processes, names)) await hands.activate(opened.hwnd)
    } catch {}
    return opened
  }
  throw new Error(`开始菜单没有确认到可打开的「${queries[0] || ''}」应用结果，未打开`)
}

/** 会最小化到托盘的应用由知识库字段声明；只有这类应用才继续找托盘溢出。 */
export function canHideToTray(app: AppEntity): boolean {
  return app.tray === true
}
