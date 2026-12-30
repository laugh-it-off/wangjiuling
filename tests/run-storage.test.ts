import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

let tmpDir = ''
let oldDataDir: string | undefined
let runMod: any

beforeAll(async () => {
  const root = path.join(process.cwd(), '.tmp')
  fs.mkdirSync(root, { recursive: true })
  tmpDir = fs.mkdtempSync(path.join(root, 'run-storage-test-'))
  oldDataDir = process.env.WANGJIULING_DATA_DIR
  process.env.WANGJIULING_DATA_DIR = tmpDir
  vi.resetModules()
  runMod = await import('../app/stores/run-files.mjs')
})

afterAll(() => {
  if (oldDataDir === undefined) delete process.env.WANGJIULING_DATA_DIR
  else process.env.WANGJIULING_DATA_DIR = oldDataDir
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('run record storage', () => {
  it('stores monologue, task, daily summary, and memory consolidate records in run-files', () => {
    const monologue = runMod.writeMonologueRun({ ok: true, text: '主动说话测试' })
    expect(path.basename(monologue)).toBe('monologue.json')
    expect(fs.existsSync(monologue)).toBe(true)
  })

  it('uses a folder for task run records even without an explicit target directory', () => {
    const file = runMod.writeTaskRun({ taskId: 'task-test', ok: true, text: '测试任务' })
    expect(path.basename(file)).toBe('task.json')
    const dir = path.dirname(file)
    expect(dir.startsWith(path.join(tmpDir, 'runs') + path.sep)).toBe(true)
    expect(fs.statSync(dir).isDirectory()).toBe(true)
  })

  it('stores daily summary and memory consolidate records in their own folders', () => {
    const daily = runMod.writeDailySummaryRun({ date: '2026-12-18', ok: true, summary: '测试摘要' })
    const memory = runMod.writeMemoryConsolidateRun({ date: '2026-12-18', ok: true, added: 2 })
    expect(path.basename(daily)).toBe('daily-summary.json')
    expect(path.basename(memory)).toBe('memory-consolidate.json')
    for (const file of [daily, memory]) {
      expect(fs.existsSync(file)).toBe(true)
      const dir = path.dirname(file)
      expect(dir.startsWith(path.join(tmpDir, 'runs') + path.sep)).toBe(true)
      expect(fs.statSync(dir).isDirectory()).toBe(true)
    }
  })

  it('stores action line generation calls in their own folder', () => {
    const file = runMod.writeActionLinesRun({
      skinId: 'demo',
      skinName: '演示形象',
      ok: true,
      totalActions: 2,
      generated: 2,
      calls: [{ batch: 1, ok: true }]
    })
    expect(path.basename(file)).toBe('action-lines.json')
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(data).toMatchObject({
      kind: 'action-lines',
      skinId: 'demo',
      ok: true,
      totalActions: 2,
      generated: 2
    })
    expect(path.basename(path.dirname(file)).startsWith('action-lines-')).toBe(true)
  })
})
