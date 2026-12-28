import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { PORTABLE_MARKER } from '../app/core/runtime-paths.mjs'
import { applyWangjiulingIdentity } from './windows-app-identity.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const node = process.execPath
const releaseDir = path.join(root, 'release')
const cacheDir = path.join(root, '.cache', 'electron-builder')
const windowsDir = process.env.WINDIR || 'C:\\Windows'
const frameworkDir = path.join(windowsDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319')
const csc = path.join(frameworkDir, 'csc.exe')
const launcherSource = path.join(root, 'hands', 'launcher.cs')
const launcherOut = path.join(root, '.cache', 'launcher', 'launcher.exe')
const launcherIcon = path.join(root, 'assets', 'wangjiuling.ico')
const env = {
  ...process.env,
  ELECTRON_BUILDER_CACHE: process.env.ELECTRON_BUILDER_CACHE || cacheDir,
  CSC_IDENTITY_AUTO_DISCOVERY: 'false'
}
if (!env.ELECTRON_BUILDER_BINARIES_MIRROR) {
  env.ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
}
function run(args, cwd = root) {
  const result = spawnSync(node, args, { cwd, env, stdio: 'inherit' })
  if (result.status !== 0) {
    process.exit(result.status || 1)
  }
}

function runFile(file, args, cwd = root) {
  const result = spawnSync(file, args, { cwd, env, stdio: 'inherit' })
  if (result.error) {
    console.error(result.error)
    process.exit(1)
  }
  if (result.status !== 0) {
    process.exit(result.status || 1)
  }
}

function buildLauncher() {
  fs.mkdirSync(path.dirname(launcherOut), { recursive: true })
  runFile(csc, [
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    `/win32icon:${launcherIcon}`,
    `/out:${launcherOut}`,
    `/r:${path.join(frameworkDir, 'System.dll')}`,
    `/r:${path.join(frameworkDir, 'System.Windows.Forms.dll')}`,
    `/r:${path.join(frameworkDir, 'System.Drawing.dll')}`,
    launcherSource
  ])
}

function findFile(dir, name) {
  if (!dir || !fs.existsSync(dir)) return ''
  const wanted = name.toLowerCase()
  const stack = [dir]
  while (stack.length) {
    const current = stack.pop()
    let entries = []
    try {
      entries = fs.readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.name.toLowerCase() === wanted) return full
    }
  }
  return ''
}

// P5 本地语音输入（SenseVoice）随包分发；模型或原生运行库缺了直接拒绝打包。
const requiredVoiceFiles = [
  'hands/asr-models/sensevoice-small-int8/model.int8.onnx',
  'hands/asr-models/sensevoice-small-int8/tokens.txt',
  'node_modules/sherpa-onnx-node/package.json',
  'node_modules/sherpa-onnx-win-x64/sherpa-onnx.node'
]
for (const rel of requiredVoiceFiles) {
  if (!fs.existsSync(path.join(root, rel))) {
    console.error(`[pack] 缺少本地语音输入文件：${rel}；请先运行 npm install 和 npm run setup:models`)
    process.exit(1)
  }
}

run(['scripts/build-model-integrity.mjs'])
run(['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'])
run(['node_modules/typescript/bin/tsc', '-p', 'console/tsconfig.json'])
run(['node_modules/vite/bin/vite.js', 'build', '--config', 'console/vite.config.mjs'])
run(['scripts/audit.mjs'])
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const builder = parseYaml(fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8'))
const version = String(pkg.version)
const productName = String(builder.productName || pkg.productName || '王久灵')
const executableName = String(builder.executableName || productName)
buildLauncher()
await applyWangjiulingIdentity(launcherOut, { version })
// 每次打包都从空的 release 目录开始，避免旧版本或旧中间文件残留。
fs.rmSync(releaseDir, { recursive: true, force: true })
// 第一段只生成 win-unpacked；重组目录后再让 electron-builder 从 prepackaged 目录生成 NSIS 安装包
run([
  'node_modules/electron-builder/cli.js',
  '--win',
  'dir',
  '--x64',
  '--config',
  'electron-builder.yml',
  '--publish',
  'never'
])

const unpacked = path.join(releaseDir, 'win-unpacked')
if (!fs.existsSync(path.join(unpacked, `${executableName}.exe`))) {
  console.error(`未找到 win-unpacked/${executableName}.exe`)
  process.exit(1)
}
const runtimeDir = path.join(unpacked, version)
if (fs.existsSync(runtimeDir)) {
  fs.rmSync(runtimeDir, { recursive: true, force: true })
}
const entries = fs.readdirSync(unpacked, { withFileTypes: true })
fs.mkdirSync(runtimeDir, { recursive: true })
for (const entry of entries) {
  if (entry.name === version) continue
  const from = path.join(unpacked, entry.name)
  const to = path.join(runtimeDir, entry.name)
  fs.renameSync(from, to)
}
const runtimeExe = path.join(runtimeDir, `${executableName}.exe`)
if (!fs.existsSync(runtimeExe)) {
  console.error(`未找到 ${version}/${executableName}.exe`)
  process.exit(1)
}
await applyWangjiulingIdentity(runtimeExe, { version })
fs.copyFileSync(launcherOut, path.join(unpacked, `${executableName}.exe`))
run([
  'node_modules/electron-builder/cli.js',
  '--win',
  'nsis',
  '--x64',
  '--prepackaged',
  unpacked,
  '--config',
  'electron-builder.yml',
  '--publish',
  'never'
])

const portableName = `${productName}-便携版-${version}`
const portableDir = path.join(releaseDir, portableName)
const portableZip = path.join(releaseDir, `${portableName}.zip`)
fs.rmSync(portableDir, { recursive: true, force: true })
fs.cpSync(unpacked, portableDir, { recursive: true })
fs.writeFileSync(
  path.join(portableDir, PORTABLE_MARKER),
  [
    `${productName}便携版`,
    '',
    '本文件存在时，程序把个人数据放在同目录的 data 文件夹。',
    '删除本文件后，程序会改用安装版的用户数据目录。',
    ''
  ].join('\r\n'),
  'utf8'
)
fs.rmSync(portableZip, { force: true })

const sevenZip =
  findFile(env.ELECTRON_BUILDER_CACHE, '7za.exe') ||
  findFile(path.join(root, 'node_modules', '7zip-bin'), '7za.exe')
if (!sevenZip) {
  console.error('未找到 electron-builder 下载的 7za.exe，无法创建便携版 zip')
  process.exit(1)
}
const zipResult = spawnSync(
  sevenZip,
  ['a', '-tzip', '-mx=5', '-bd', portableZip, portableName],
  { cwd: releaseDir, env, stdio: 'inherit' }
)
if (zipResult.status !== 0) {
  console.error('便携版 zip 创建失败')
  process.exit(zipResult.status || 1)
}

// 打包成功后只保留安装版、便携版目录和便携版 zip；中间目录与构建元数据都清掉。
for (const name of ['win-unpacked', 'builder-debug.yml', 'builder-effective-config.yaml']) {
  fs.rmSync(path.join(releaseDir, name), { recursive: true, force: true })
}
for (const entry of fs.readdirSync(releaseDir)) {
  if (entry.endsWith('.blockmap')) fs.rmSync(path.join(releaseDir, entry), { force: true })
}

console.log('')
console.log(`安装包: ${path.join(releaseDir, `${productName}-安装版-${version}.exe`)}`)
console.log(`便携版目录: ${path.join(releaseDir, portableName)}`)
console.log(`便携版 zip: ${path.join(releaseDir, `${portableName}.zip`)}`)
