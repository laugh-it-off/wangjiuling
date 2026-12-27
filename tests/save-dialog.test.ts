import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { saveDialog } from '../src/runtime/save-dialog.js'

let tmpDir = ''

beforeAll(() => {
  const root = path.join(process.cwd(), '.tmp')
  fs.mkdirSync(root, { recursive: true })
  tmpDir = fs.mkdtempSync(path.join(root, 'save-dialog-test-'))
})

afterAll(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('save dialog', () => {
  it('closes the save dialog and fails before typing when the parent directory is missing', async () => {
    const target = path.join(tmpDir, 'missing-parent', 'save.txt')
    let dialogOpen = true
    const keys: string[] = []
    const hands: any = {
      dialogs: async () => ({
        dialogs: dialogOpen ? [{ hwnd: 7, title: '另存为', process: 'notepad' }] : []
      }),
      foreground: async () => ({ hwnd: 7, title: '另存为', process: 'notepad' }),
      key: async (combo: string) => {
        keys.push(combo)
        if (combo === 'esc') dialogOpen = false
        return { ok: true }
      },
      setValue: async () => {
        throw new Error('missing parent should fail before setting a filename')
      }
    }
    await expect(
      saveDialog({ hands, hwnd: 460744, step: { path: target, timeoutMs: 1500 } })
    ).rejects.toThrow(/目标目录不存在/)
    expect(keys).toContain('esc')
    expect(fs.existsSync(target)).toBe(false)
  })

  it('saves normally when the parent directory already exists', async () => {
    const target = path.join(tmpDir, 'save-ok.txt')
    let dialogOpen = true
    let filename = ''
    const hands: any = {
      dialogs: async () => ({
        dialogs: dialogOpen ? [{ hwnd: 8, title: '另存为', process: 'notepad' }] : []
      }),
      foreground: async () => ({ hwnd: 8, title: '另存为', process: 'notepad' }),
      setValue: async (sel: { value: string }) => {
        filename = sel.value
        return { ok: true }
      },
      getValue: async () => ({ ok: true, value: filename }),
      clickElement: async () => {
        dialogOpen = false
        // 同步创建文件，覆盖“点击保存返回时文件已经生成”的竞态。
        fs.writeFileSync(target, 'saved', 'utf8')
        return { ok: true }
      },
      clipboardSet: async () => ({ ok: true }),
      key: async () => ({ ok: true })
    }
    await expect(
      saveDialog({ hands, hwnd: 460744, step: { path: target, timeoutMs: 1500 } })
    ).resolves.toContain(target)
    expect(fs.readFileSync(target, 'utf8')).toBe('saved')
  })
})
