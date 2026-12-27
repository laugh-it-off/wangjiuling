import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyWangjiulingIdentity } from './windows-app-identity.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const electronPkg = JSON.parse(
  fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8')
)
const sourceDir = path.join(root, 'node_modules', 'electron', 'dist')
const targetDir = path.join(root, '.cache', 'electron-dev')
const runtimeExe = 'Wangjiuling.exe'
const markerPath = path.join(targetDir, '.wangjiuling-dev.json')
const marker = { electronVersion: electronPkg.version, appVersion: pkg.version }

if (fs.existsSync(markerPath) && fs.existsSync(path.join(targetDir, runtimeExe))) {
  try {
    const current = JSON.parse(fs.readFileSync(markerPath, 'utf8'))
    if (
      current.electronVersion === marker.electronVersion &&
      current.appVersion === marker.appVersion
    ) {
      console.log(`开发运行时已就绪: ${path.join(targetDir, runtimeExe)}`)
      process.exit(0)
    }
  } catch {
    // 标记文件损坏时重建。
  }
}

fs.rmSync(targetDir, { recursive: true, force: true })
fs.mkdirSync(targetDir, { recursive: true })
fs.cpSync(sourceDir, targetDir, { recursive: true })
fs.renameSync(path.join(targetDir, 'electron.exe'), path.join(targetDir, runtimeExe))
await applyWangjiulingIdentity(path.join(targetDir, runtimeExe), {
  version: pkg.version,
  iconPath: path.join(root, 'assets', 'wangjiuling.ico')
})
fs.writeFileSync(markerPath, JSON.stringify(marker, null, 2))
console.log(`已生成开发运行时: ${path.join(targetDir, runtimeExe)}`)
