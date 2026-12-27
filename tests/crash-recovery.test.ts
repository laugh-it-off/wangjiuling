import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  beginAppRun,
  endAppRun,
  recoverInterruptedTasks
} from '../app/core/crash-recovery.mjs'

describe('run marker and interrupted task recovery', () => {
  let root = ''

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(process.cwd(), '.tmp', `crash-recovery-test-${process.pid}-`))
  })

  afterEach(() => {
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {}
  })

  it('detects a previous unclean run marker and clears it on normal exit', () => {
    const first = beginAppRun(root, { appVersion: '0.1.0' })
    expect(first.unclean).toBe(false)
    expect(fs.existsSync(path.join(root, 'runtime', 'running.json'))).toBe(true)

    const second = beginAppRun(root, { appVersion: '0.1.0' })
    expect(second.unclean).toBe(true)
    expect(second.previous.startedAt).toBeTruthy()
    expect(second.previous.appVersion).toBe('0.1.0')

    endAppRun(root)
    expect(fs.existsSync(path.join(root, 'runtime', 'running.json'))).toBe(false)
    expect(beginAppRun(root).unclean).toBe(false)
  })

  it('turns leftover task running markers into interrupted task records', () => {
    const runs = path.join(root, 'runs')
    const crashed = path.join(runs, 'task-20261226-010000-task-1')
    fs.mkdirSync(crashed, { recursive: true })
    fs.writeFileSync(
      path.join(crashed, '.running.json'),
      JSON.stringify({ version: 1, taskId: 'task-1', startedAt: '2026-12-26T01:00:00.000Z', text: '打开记事本' })
    )
    const finished = path.join(runs, 'task-20261226-010001-task-2')
    fs.mkdirSync(finished, { recursive: true })
    fs.writeFileSync(path.join(finished, '.running.json'), JSON.stringify({ taskId: 'task-2' }))
    fs.writeFileSync(path.join(finished, 'task.json'), JSON.stringify({ taskId: 'task-2', ok: true }))

    const recovered = recoverInterruptedTasks(runs, { now: new Date('2026-12-26T02:00:00.000Z') })
    expect(recovered).toEqual(['task-1'])

    const record = JSON.parse(fs.readFileSync(path.join(crashed, 'task.json'), 'utf8'))
    expect(record).toMatchObject({
      kind: 'task',
      taskId: 'task-1',
      text: '打开记事本',
      ok: false,
      interrupted: true,
      startedAt: '2026-12-26T01:00:00.000Z',
      finishedAt: '2026-12-26T02:00:00.000Z'
    })
    expect(record.error).toContain('异常退出')
    expect(fs.existsSync(path.join(crashed, '.running.json'))).toBe(false)

    const untouched = JSON.parse(fs.readFileSync(path.join(finished, 'task.json'), 'utf8'))
    expect(untouched).toEqual({ taskId: 'task-2', ok: true })
    expect(fs.existsSync(path.join(finished, '.running.json'))).toBe(false)
  })

  it('replaces a corrupt task record when the matching running marker is left behind', () => {
    const runs = path.join(root, 'runs')
    const dir = path.join(runs, 'task-20261226-010002-broken')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(
      path.join(dir, '.running.json'),
      JSON.stringify({ taskId: 'broken', startedAt: '2026-12-26T01:00:00.000Z', text: '坏记录' })
    )
    fs.writeFileSync(path.join(dir, 'task.json'), '{"unfinished":')

    expect(recoverInterruptedTasks(runs)).toEqual(['broken'])
    const record = JSON.parse(fs.readFileSync(path.join(dir, 'task.json'), 'utf8'))
    expect(record.interrupted).toBe(true)
    expect(record.text).toBe('坏记录')
    expect(fs.existsSync(path.join(dir, '.running.json'))).toBe(false)
  })
})
