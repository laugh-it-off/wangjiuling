import { app, dialog } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  hasPackagedAppResources,
  PORTABLE_MARKER,
  packagedTmpDir,
  resolvePackagedDataDir,
  resolvePortableRoot
} from './core/runtime-paths.mjs'

// 本机 Electron 需要关闭 Chromium 沙箱；开发启动器和当前打包版都要保持一致。
app.commandLine.appendSwitch('no-sandbox')

// 打包版在导入 main 之前决定数据目录；主进程里所有模块都从环境变量读取它。
let effectiveDataDir = process.env.WANGJIULING_DATA_DIR || process.env.WANGJIULING_USERDATA || ''
const executableDir = path.dirname(process.execPath)
const packagedLayout = hasPackagedAppResources({
  executableDir,
  exists: (candidate) => fs.existsSync(candidate)
})
// 只看真实的 resources/app 布局，不使用 app.isPackaged：
// 版本目录启动器可能让它为 false，而改过名的开发运行时会让它误报 true。
if (packagedLayout) {
  process.env.WANGJIULING_PACKAGED = '1'
  const portableRoot = resolvePortableRoot({
    executableDir,
    hasMarker: (dir) => fs.existsSync(path.join(dir, PORTABLE_MARKER))
  })
  const portableMarker = !!portableRoot
  const customDataDir = process.env.WANGJIULING_DATA_DIR || process.env.WANGJIULING_USERDATA || ''
  if (!customDataDir) {
    const dataDir = resolvePackagedDataDir({
      isPackaged: true,
      portableMarker,
      executableDir: portableRoot || executableDir,
      localAppData: process.env.LOCALAPPDATA || '',
      homeDir: os.homedir()
    })
    process.env.WANGJIULING_DATA_DIR = dataDir
    effectiveDataDir = dataDir
  }
  if (!process.env.WANGJIULING_TMP) {
    process.env.WANGJIULING_TMP = packagedTmpDir(process.env.WANGJIULING_DATA_DIR || process.env.WANGJIULING_USERDATA)
  }
  if (!process.env.WANGJIULING_PROFILE) {
    process.env.WANGJIULING_PROFILE = path.join(process.env.WANGJIULING_DATA_DIR || process.env.WANGJIULING_USERDATA, 'electron-profile')
  }
  if (portableMarker) process.env.WANGJIULING_PORTABLE = '1'
}

if (!effectiveDataDir) {
  const appRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
  effectiveDataDir = path.join(appRoot, 'data')
}

// 上一次的导入包已在主进程启动前准备好；此时尚未打开数据库，先应用再启动主程序。
if (fs.existsSync(path.join(effectiveDataDir, 'pending-import.json'))) {
  try {
    const { applyPendingImport } = await import('./core/personal-data.mjs')
    const result = applyPendingImport(effectiveDataDir)
    if (!result.applied && result.error) throw new Error(result.error)
  } catch (e) {
    try {
      dialog.showErrorBox('个人数据导入失败', e && e.message ? e.message : String(e))
    } catch {}
  }
}

await import('./main.js')
