import { app, dialog, ipcMain, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { verifyModelIntegrity } from '../core/model-integrity.mjs'

function pad(value) {
  return String(value).padStart(2, '0')
}

function timestamp(date = new Date()) {
  return (
    date.getFullYear() +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    '-' +
    pad(date.getHours()) +
    pad(date.getMinutes())
  )
}

function withParent(win, options) {
  return win && !win.isDestroyed() ? [win, options] : [options]
}

function modeOf() {
  if (process.env.WANGJIULING_PORTABLE === '1') return 'portable'
  return process.env.WANGJIULING_PACKAGED === '1' ? 'installed' : 'development'
}

function modeLabel(mode) {
  if (mode === 'portable') return '便携版'
  if (mode === 'installed') return '安装版'
  return '开发版'
}

export function initDiagnostics(hooks = {}) {
  const {
    log = () => {},
    dataDir = '',
    appRoot = app.getAppPath(),
    appVersion = '',
    getConsoleWin = () => null,
    previousRun = { unclean: false, previous: null },
    recoveredTasks = []
  } = hooks

  let integrity = {
    state: 'checking',
    checkedAt: '',
    error: '',
    expected: 0,
    ok: 0,
    files: []
  }
  let integrityPromise = null

  async function runModelCheck(force = false) {
    if (integrityPromise) {
      if (!force) return integrityPromise
      try {
        await integrityPromise
      } catch {}
    }
    integrity = { ...integrity, state: 'checking', checkedAt: '', error: '' }
    integrityPromise = verifyModelIntegrity({
      appRoot,
      manifestFile: path.join(appRoot, 'hands', 'model-integrity.json')
    })
      .then((result) => {
        integrity = result
        if (result.state === 'ok') {
          log(`model integrity ok: ${result.ok}/${result.expected}`)
        } else {
          log(`model integrity failed: ${result.error || 'unknown'}`)
          for (const item of result.files || []) {
            if (item.status !== 'ok') log(`model integrity: ${item.path} ${item.status}`)
          }
        }
        return result
      })
      .catch((error) => {
        integrity = {
          state: 'failed',
          checkedAt: new Date().toISOString(),
          error: error && error.message ? error.message : String(error),
          expected: integrity.expected || 0,
          ok: integrity.ok || 0,
          files: integrity.files || []
        }
        log('model integrity check failed: ' + integrity.error)
        return integrity
      })
      .finally(() => {
        integrityPromise = null
      })
    return integrityPromise
  }

  function stateSnapshot() {
    return {
      ok: true,
      appVersion: String(appVersion || app.getVersion()),
      electron: process.versions.electron || '',
      node: process.versions.node || '',
      chrome: process.versions.chrome || '',
      platform: process.platform,
      arch: process.arch,
      dataDir,
      appRoot,
      mode: modeOf(),
      modeLabel: modeLabel(modeOf()),
      previousRun: previousRun && previousRun.unclean ? previousRun : { unclean: false, previous: null },
      recoveredTasks: [...recoveredTasks],
      modelIntegrity: integrity
    }
  }

  ipcMain.handle('console:diagnostics:get', async () => {
    if (integrityPromise) await integrityPromise
    return stateSnapshot()
  })

  ipcMain.handle('console:diagnostics:check-models', async () => {
    const result = await runModelCheck(true)
    return { ok: true, modelIntegrity: result }
  })

  ipcMain.handle('console:diagnostics:open-docs', async () => {
    try {
      const docsDir = path.join(appRoot, 'docs')
      if (!fs.existsSync(docsDir)) return { ok: false, error: '没有找到许可与隐私说明文件' }
      const error = await shell.openPath(docsDir)
      return error ? { ok: false, error } : { ok: true }
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : String(error) }
    }
  })

  ipcMain.handle('console:diagnostics:export-logs', async () => {
    try {
      const win = getConsoleWin()
      const name = `王久灵-诊断日志-${timestamp()}.zip`
      let defaultDir = ''
      try {
        defaultDir = app.getPath('documents')
      } catch {}
      const saved = await dialog.showSaveDialog(
        ...withParent(win, {
          title: '导出诊断日志',
          defaultPath: defaultDir ? path.join(defaultDir, name) : name,
          filters: [{ name: '诊断日志包', extensions: ['zip'] }]
        })
      )
      if (saved.canceled || !saved.filePath) return { ok: false, canceled: true }
      const outFile = /\.zip$/i.test(saved.filePath) ? saved.filePath : saved.filePath + '.zip'
      if (integrityPromise) await integrityPromise
      const zip = new AdmZip()
      const logDir = path.join(dataDir, 'logs')
      for (const fileName of ['p0.log', 'p0.log.1']) {
        const file = path.join(logDir, fileName)
        if (fs.existsSync(file)) zip.addLocalFile(file, 'logs', fileName)
      }
      const info = { ...stateSnapshot(), exportedAt: new Date().toISOString() }
      zip.addFile('system-info.json', Buffer.from(JSON.stringify(info, null, 2) + '\n', 'utf8'))
      const temp = outFile + '.tmp'
      try {
        fs.rmSync(temp, { force: true })
      } catch {}
      zip.writeZip(temp)
      try {
        fs.rmSync(outFile, { force: true })
      } catch {}
      fs.renameSync(temp, outFile)
      log('diagnostics exported: ' + outFile)
      return { ok: true, filePath: outFile }
    } catch (error) {
      const message = error && error.message ? error.message : String(error)
      log('diagnostics export failed: ' + message)
      return { ok: false, error: message }
    }
  })

  // 启动后在后台检查模型，不阻塞窗口出现。
  void runModelCheck(false)
}
