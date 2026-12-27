/**
 * 一致性审计：防止"加了 op 忘记登记白名单/执行器"这类暗坑。
 * 用法：node scripts/audit.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const uniq = (a) => [...new Set(a)].sort()

const helperCmds = [...read('src/hands/helper.ts').matchAll(/cmd:\s*'([a-zA-Z]+)'/g)].map((m) => m[1])
const csCases = [...read('hands/win-helper.cs').matchAll(/case\s+"([a-zA-Z]+)":/g)].map((m) => m[1])

let bad = 0
function check(name, missing) {
  if (missing.length) {
    bad += missing.length
    console.log(`✗ ${name}: ${missing.join(', ')}`)
  } else {
    console.log(`✓ ${name}`)
  }
}

// 1. TS 调用的 cmd 必须有 C# 实现（C# 多出来的是按键名，不反向查）
check('TS 调用的 helper 命令都有 C# 实现', uniq(helperCmds).filter((c) => !csCases.includes(c)))

// 2. 控制台调用的 preload 方法必须真的暴露在 window.consoleApi 上（防止透明窗因未定义方法整页崩掉）
const consoleFiles = []
function walkConsole(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walkConsole(full)
    else if (/\.(ts|tsx)$/.test(e.name)) consoleFiles.push(full)
  }
}
walkConsole(path.join(ROOT, 'console', 'src'))
const apiUsed = new Set()
for (const file of consoleFiles) {
  const src = fs.readFileSync(file, 'utf8')
  for (const m of src.matchAll(/(?<![/\w])api\.([A-Za-z0-9_]+)/g)) apiUsed.add(m[1])
}
const preloadKeys = new Set(
  [...read('app/console-preload.cjs').matchAll(/^\s{2}([A-Za-z0-9_]+):/gm)].map((m) => m[1])
)
check('控制台调用的 preload 方法都存在', uniq([...apiUsed]).filter((k) => !preloadKeys.has(k)))

// 3. 控制台 preload 的 invoke/send 与主进程 handler 全量配对
const preloadSrc = read('app/console-preload.cjs')
const preloadInvokes = new Set(
  [...preloadSrc.matchAll(/ipcRenderer\.invoke\(\s*'([^']+)'/g)].map((m) => m[1])
)
const preloadSends = new Set([...preloadSrc.matchAll(/ipcRenderer\.send\(\s*'([^']+)'/g)].map((m) => m[1]))
const appCodeFiles = []
function walkApp(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['assets', 'console-dist', 'node_modules'].includes(e.name)) continue
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walkApp(full)
    else if (/\.(mjs|js|cjs)$/.test(e.name)) appCodeFiles.push(full)
  }
}
walkApp(path.join(ROOT, 'app'))
const mainHandles = new Set()
const mainOns = new Set()
for (const file of appCodeFiles) {
  const src = fs.readFileSync(file, 'utf8')
  for (const m of src.matchAll(/ipcMain\.(handle|on)\(\s*'([^']+)'/g)) {
    if (m[1] === 'handle') mainHandles.add(m[2])
    else mainOns.add(m[2])
  }
  // knowledge-ipc 用本地 handle(channel, fn) 包装 ipcMain.handle
  if (file.endsWith('knowledge-ipc.mjs')) {
    for (const m of src.matchAll(/(?<![\w.])handle\(\s*'([^']+)'/g)) mainHandles.add(m[1])
  }
}
check('控制台 preload invoke 都有主进程 handler', uniq([...preloadInvokes]).filter((c) => !mainHandles.has(c)))
check('控制台 preload send 都有主进程 on', uniq([...preloadSends]).filter((c) => !mainOns.has(c)))
check(
  '主进程 console handle 都有 preload 暴露',
  uniq([...mainHandles]).filter((c) => c.startsWith('console:') && !preloadInvokes.has(c) && !preloadSends.has(c))
)
check(
  '主进程 console on 都有 preload 暴露',
  uniq([...mainOns]).filter((c) => c.startsWith('console:') && !preloadInvokes.has(c) && !preloadSends.has(c))
)

// 4. 主进程加载 dist，src 改了没重新编译会继续跑旧逻辑
const distMissing = []
const distStale = []
function walkSourceTs(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walkSourceTs(full)
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) checkDistFreshness(full)
  }
}
function checkDistFreshness(file) {
  const rel = path.relative(path.join(ROOT, 'src'), file).replace(/\.ts$/, '.js')
  const out = path.join(ROOT, 'dist', rel)
  if (!fs.existsSync(out)) {
    distMissing.push(rel)
  } else if (fs.statSync(out).mtimeMs < fs.statSync(file).mtimeMs) {
    distStale.push(rel)
  }
}
walkSourceTs(path.join(ROOT, 'src'))
check('src 编译产物齐全（dist）', uniq(distMissing))
check('dist 不早于 src（改了 src 先跑 tsc）', uniq(distStale))

console.log(bad === 0 ? '✓ 审计通过' : `✗ ${bad} 处问题`)
process.exitCode = bad === 0 ? 0 : 1
