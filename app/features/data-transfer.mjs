import { app, dialog, ipcMain, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import {
  DataTransferError,
  PENDING_IMPORT_FILE,
  exportPersonalData,
  inspectPersonalDataArchive,
  normalizePersonalDataOptions,
  stagePersonalDataImport,
  writePendingImport
} from '../core/personal-data.mjs'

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

function errorResult(error) {
  if (error instanceof DataTransferError) {
    return {
      ok: false,
      code: error.code,
      error: error.message,
      needsPassphrase:
        error.code === 'DATA_PASSPHRASE_REQUIRED' || error.code === 'DATA_PASSPHRASE_INVALID'
    }
  }
  return { ok: false, error: error && error.message ? error.message : String(error) }
}

function withParent(win, options) {
  return win && !win.isDestroyed() ? [win, options] : [options]
}

export function initDataTransfer(hooks = {}) {
  const {
    log = () => {},
    dataDir = '',
    tmpDir = '',
    getConsoleWin = () => null,
    isBusy = () => false,
    beforeExport = () => {},
    relaunch = () => {
      app.relaunch()
      app.quit()
    },
    appVersion = ''
  } = hooks

  let operation = false

  function defaultSaveDir() {
    try {
      return app.getPath('documents')
    } catch {}
    try {
      return app.getPath('home')
    } catch {}
    return ''
  }

  function importBlockedReason() {
    if (fs.existsSync(path.join(dataDir, PENDING_IMPORT_FILE))) {
      return '上一次导入还没有完成，请重启桌宠后再试'
    }
    if (isBusy()) return '还有任务正在执行或等待，先处理完任务再导入数据'
    return ''
  }

  ipcMain.handle('console:data:export', async (_e, payload = {}) => {
    if (operation) return { ok: false, error: '已有数据迁移操作在进行，请稍候' }
    if (isBusy()) return { ok: false, error: '还有任务正在执行或等待，先停止任务再导出数据' }
    operation = true
    try {
      const options = normalizePersonalDataOptions(payload && payload.options)
      const passphrase = String((payload && payload.passphrase) || '')
      beforeExport()
      const win = getConsoleWin()
      const name = `王久灵-个人数据-${timestamp()}.zip`
      const saved = await dialog.showSaveDialog(
        ...withParent(win, {
          title: '导出个人数据',
          defaultPath: defaultSaveDir() ? path.join(defaultSaveDir(), name) : name,
          filters: [{ name: '个人数据包', extensions: ['zip'] }]
        })
      )
      if (saved.canceled || !saved.filePath) return { ok: false, canceled: true }
      const outFile = /\.zip$/i.test(saved.filePath) ? saved.filePath : saved.filePath + '.zip'
      const result = exportPersonalData({
        dataDir,
        tmpDir,
        outFile,
        options,
        passphrase,
        safeStorage,
        appVersion
      })
      log(
        `data export: sections=${result.sections.join(',')} files=${result.fileCount} bytes=${result.totalBytes}` +
          ` passphrase=${result.requiresPassphrase ? 'yes' : 'no'}`
      )
      return result
    } catch (error) {
      log('data export failed: ' + (error && error.message ? error.message : String(error)))
      return errorResult(error)
    } finally {
      operation = false
    }
  })

  ipcMain.handle('console:data:import:pick', async (_e, payload = {}) => {
    if (operation) return { ok: false, error: '已有数据迁移操作在进行，请稍候' }
    const blocked = importBlockedReason()
    if (blocked) return { ok: false, error: blocked }
    operation = true
    try {
      const passphrase = String((payload && payload.passphrase) || '')
      const win = getConsoleWin()
      const picked = await dialog.showOpenDialog(
        ...withParent(win, {
          title: '导入个人数据',
          properties: ['openFile'],
          filters: [{ name: '个人数据包', extensions: ['zip'] }]
        })
      )
      if (picked.canceled || !picked.filePaths || !picked.filePaths[0]) return { ok: false, canceled: true }
      const filePath = picked.filePaths[0]
      const info = inspectPersonalDataArchive(filePath, { passphrase })
      return {
        ok: true,
        filePath,
        sections: info.sections,
        labels: info.labels,
        fileCount: info.fileCount,
        totalBytes: info.totalBytes,
        requiresPassphrase: info.requiresPassphrase,
        providerKeyCount: info.providerKeyCount,
        appVersion: info.appVersion,
        exportedAt: info.exportedAt
      }
    } catch (error) {
      log('data import inspect failed: ' + (error && error.message ? error.message : String(error)))
      return errorResult(error)
    } finally {
      operation = false
    }
  })

  ipcMain.handle('console:data:import:apply', async (_e, payload = {}) => {
    if (operation) return { ok: false, error: '已有数据迁移操作在进行，请稍候' }
    const blocked = importBlockedReason()
    if (blocked) return { ok: false, error: blocked }
    const filePath = String((payload && payload.filePath) || '').trim()
    if (!filePath) return { ok: false, error: '没有选择导入文件' }
    operation = true
    try {
      const passphrase = String((payload && payload.passphrase) || '')
      let staged = null
      try {
        staged = stagePersonalDataImport({
          filePath,
          dataDir,
          passphrase,
          safeStorage,
          appVersion
        })
        writePendingImport(dataDir, staged)
      } catch (error) {
        if (staged && staged.stageDir) {
          try {
            fs.rmSync(staged.stageDir, { recursive: true, force: true })
          } catch {}
        }
        throw error
      }
      log(
        `data import prepared: sections=${staged.sections.join(',')} passphrase=${staged.requiresPassphrase ? 'yes' : 'no'}`
      )
      setTimeout(() => {
        try {
          relaunch()
        } catch (error) {
          log('data import restart failed: ' + (error && error.message ? error.message : String(error)))
        }
      }, 700)
      return {
        ok: true,
        prepared: true,
        restarting: true,
        sections: staged.sections,
        labels: staged.labels,
        requiresPassphrase: staged.requiresPassphrase,
        providerKeyCount: staged.providerKeyCount
      }
    } catch (error) {
      log('data import failed: ' + (error && error.message ? error.message : String(error)))
      return errorResult(error)
    } finally {
      operation = false
    }
  })
}
