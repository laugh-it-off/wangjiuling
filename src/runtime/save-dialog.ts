import fs from 'node:fs'
import path from 'node:path'
import type { Helper, WindowInfo } from '../hands/helper.js'
import { sleep } from './util.js'

/** 失败后关闭本次另存为对话框，避免旧的路径错误弹窗挡住本地修复后的重试。 */
async function dismissSaveDialogs(hands: Helper): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const dialogs = (await hands.dialogs().catch(() => null))?.dialogs || []
    const relevant = dialogs.some((x) =>
      /另存为|保存|save as|save|路径|不存在|找不到|错误|error/i.test(String(x.title || ''))
    )
    if (!relevant) return
    await hands.key('esc').catch(() => null)
    await sleep(250)
  }
}

export interface SaveDialogOptions {
  hands: Helper
  hwnd?: number
  step: { path?: string; timeoutMs?: number; button?: string }
  log?: (message: string) => void
}

/** 真正另存为：填路径、处理覆盖确认、校验文件修改时间；不把“旧文件还在”当成功。 */
export async function saveDialog(params: SaveDialogOptions): Promise<string> {
  const { hands, hwnd, step, log } = params
        const timeout = step.timeoutMs ?? 3000
        const started = Date.now()
        const rawPath = String(step.path ?? '').trim()
        const isDir = (p: string) => {
          try { return !!p && fs.statSync(p).isDirectory() } catch { return false }
        }
        const stripExt = (p: string) => p.replace(/\.(?:txt|md|csv|json|log)$/i, '')
        const folderPath = isDir(rawPath)
          ? rawPath
          : !fs.existsSync(rawPath) && /\.(?:txt|md|csv|json|log)$/i.test(rawPath) && isDir(stripExt(rawPath))
            ? stripExt(rawPath)
            : ''
        let targetPath = rawPath
        if (folderPath) {
          const wins = await hands.windows().catch(() => [] as WindowInfo[])
          const cur = hwnd ? wins.find((w) => w.hwnd === hwnd) : undefined
          const fgNow = await hands.foreground().catch(() => null)
          const title = String(cur?.title || (fgNow && fgNow.class !== '#32770' ? fgNow.title : '') || '')
          let name = title.replace(/^\*+/, '').replace(/\s+-\s+(?:Notepad|记事本)\s*$/i, '').trim()
          if (!name || /^(无标题|未命名|Untitled)$/i.test(name)) name = '未命名'
          name = name.replace(/[\\/:*?"<>|]+/g, '_').replace(/[. ]+$/g, '').slice(0, 80) || '未命名'
          if (!/\.[a-z0-9]{1,8}$/i.test(name)) name += '.txt'
          targetPath = path.join(folderPath, name)
        }
        const saveTitle = /另存为|保存|save as|save/i
        while (Date.now() - started < timeout) {
          const r = await hands.dialogs()
          const fg = await hands.foreground().catch(() => null)
          // 只碰“另存为/保存”类、且属于当前前台进程的对话框，别把别的程序弹窗当保存框
          const dlg = (r.dialogs || []).find(
            (x) => saveTitle.test(x.title || '') && (!fg?.process || !x.process || x.process === fg.process)
          )
          if (dlg) {
            if (targetPath) {
              const parent = path.dirname(path.resolve(targetPath))
              if (!fs.existsSync(parent)) {
                await dismissSaveDialogs(hands)
                throw new Error(`目标目录不存在：${parent}`)
              }
            }
            const filenameSelector = { hwnd: dlg.hwnd, role: 'Edit', nameContains: '文件名' }
            let set = await hands.setValue({ ...filenameSelector, value: targetPath })
            if (!set.ok) set = await hands.setValue({ hwnd: dlg.hwnd, role: 'Edit', value: targetPath })
            if (!set.ok) {
              await dismissSaveDialogs(hands)
              throw new Error('找不到文件名输入框')
            }
            const readFilename = async () => {
              const r = await hands.getValue(filenameSelector).catch(() => null)
              return r && r.ok ? String(r.value || '') : ''
            }
            const sameTargetFilename = (value: string) => {
              const s = String(value || '').trim().replace(/^"|"$/g, '')
              if (!s) return false
              const targetName = path.basename(targetPath).toLowerCase()
              const fieldName = path.basename(s).toLowerCase()
              return fieldName === targetName && (!/[\\/]/.test(s) || path.resolve(s).toLowerCase() === path.resolve(targetPath).toLowerCase())
            }
            let currentFilename = await readFilename()
            if (!sameTargetFilename(currentFilename)) {
              log?.(`save dialog: filename field was "${currentFilename.slice(0, 120)}", fallback to keyboard input`)
              await hands.clickElement({ hwnd: dlg.hwnd, role: 'Edit', nameContains: '文件名' }).catch(() => null)
              await hands.key('ctrl+a').catch(() => null)
              await hands.clipboardSet(targetPath).catch(() => null)
              await hands.key('ctrl+v').catch(() => null)
              await hands.key('tab').catch(() => null)
              currentFilename = await readFilename()
              if (!sameTargetFilename(currentFilename)) {
                await dismissSaveDialogs(hands)
                throw new Error(`保存文件名没有写入对话框：当前为「${currentFilename.slice(0, 160)}」`)
              }
            }
            log?.(`save dialog: target=${targetPath}`)
            const candidates = step.button ? [step.button, '保存', 'Save', '确定', 'OK'] : ['保存', 'Save', '确定', 'OK']
            // 必须在点“保存”前记录旧 mtime，否则新文件可能在点击返回时已存在，被误判成“没有更新”。
            let beforeMtime = 0
            try { beforeMtime = fs.statSync(targetPath).mtimeMs || 0 } catch {}
            log?.(`save dialog: beforeMtime=${beforeMtime}`)
            let clicked = false
            for (const name of candidates) {
              const c = await hands.clickElement({ hwnd: dlg.hwnd, role: 'Button', nameContains: name })
              if (c.ok) {
                clicked = true
                break
              }
            }
            if (!clicked) await hands.key('enter')
            // 覆盖已有文件时 Windows 会晚一点再弹“确认另存为”；文件已存在不代表这次保存成功，
            // 必须等确认框处理完且文件 mtime 更新（新文件则等它出现），否则会假成功。
            for (let i = 0; i < 40; i++) {
              const dialogs = (await hands.dialogs().catch(() => null))?.dialogs || []
              const confirm = dialogs.find((x) => /确认另存为|确认保存|replace|confirm save as/i.test(x.title || ''))
              if (confirm) {
                log?.(`save dialog: overwrite confirm title=${String(confirm.title || '')}`)
                let ok = false
                for (const name of ['是', '替换', '是(Y)', 'Yes', '确定', 'OK']) {
                  const c = await hands.clickElement({ hwnd: confirm.hwnd, role: 'Button', nameContains: name })
                  if (c.ok) { ok = true; break }
                }
                if (!ok) await hands.key('enter')
                log?.(`save dialog: overwrite handled=${ok ? 'button' : 'enter'}`)
                await sleep(300)
                continue
              }
              if (fs.existsSync(targetPath)) {
                let mtime = 0
                try { mtime = fs.statSync(targetPath).mtimeMs || 0 } catch {}
                if (!beforeMtime || mtime > beforeMtime) return `另存为 ${targetPath}`
              }
              await sleep(150)
            }
            await dismissSaveDialogs(hands)
            throw new Error(`保存对话框已操作，但文件没有更新：${targetPath}`)
          }
          await sleep(200)
        }
        if (targetPath && fs.existsSync(targetPath)) return `已保存 ${targetPath}`
        await dismissSaveDialogs(hands)
        throw new Error(`没有出现另存为对话框，文件也没有保存：${targetPath || rawPath || '（没有路径）'}`)
}
