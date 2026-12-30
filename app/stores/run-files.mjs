import fs from 'node:fs'
import path from 'node:path'
import { log } from '../core/logger.mjs'
import { DATA_DIR, ensureDataDir } from '../core/data-store.mjs'
import { formatFileTime, normalizeIsoTimeInName } from '../core/file-time.mjs'

ensureDataDir()

export const RUNS_DIR = path.join(DATA_DIR, 'runs')

export function createRecordRunDir(prefix, id = '') {
  fs.mkdirSync(RUNS_DIR, { recursive: true })
  const stamp = formatFileTime(new Date())
  const safeId = String(id || '')
    .trim()
    ? normalizeIsoTimeInName(String(id)).replace(/[^A-Za-z0-9_.-]/g, '_')
    : ''
  const dir = path.join(RUNS_DIR, safeId ? `${prefix}-${stamp}-${safeId}` : `${prefix}-${stamp}`)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function writeMonologueRun(data) {
  try {
    const dir = createRecordRunDir('monologue')
    const file = path.join(dir, 'monologue.json')
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, kind: 'monologue', ...data }, null, 2) + '\n',
      'utf8'
    )
    return file
  } catch (e) {
    log('write monologue run failed: ' + (e && e.message ? e.message : e))
    return ''
  }
}

export function writeActionLinesRun(data) {
  try {
    const dir = createRecordRunDir('action-lines', data.skinId || '')
    const file = path.join(dir, 'action-lines.json')
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, kind: 'action-lines', ...data }, null, 2) + '\n',
      'utf8'
    )
    return file
  } catch (e) {
    log('write action lines run failed: ' + (e && e.message ? e.message : e))
    return ''
  }
}

export function writeDailySummaryRun(data) {
  try {
    const dir = createRecordRunDir('daily-summary', data.date || 'daily')
    const file = path.join(dir, 'daily-summary.json')
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, kind: 'daily-summary', ...data }, null, 2) + '\n',
      'utf8'
    )
    return file
  } catch (e) {
    log('write daily summary run failed: ' + (e && e.message ? e.message : e))
    return ''
  }
}

export function writeMemoryConsolidateRun(data) {
  try {
    const dir = createRecordRunDir('memory-consolidate', data.date || 'memory')
    const file = path.join(dir, 'memory-consolidate.json')
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, kind: 'memory-consolidate', ...data }, null, 2) + '\n',
      'utf8'
    )
    return file
  } catch (e) {
    log('write memory consolidate run failed: ' + (e && e.message ? e.message : e))
    return ''
  }
}

/** 为一次任务执行建一个独立文件夹，记录和图片都放进去。 */
export function createTaskRunDir(taskId) {
  try {
    fs.mkdirSync(RUNS_DIR, { recursive: true })
    const stamp = formatFileTime(new Date())
    const safeId = normalizeIsoTimeInName(taskId || 'task').replace(/[^A-Za-z0-9_.-]/g, '_')
    const dir = path.join(RUNS_DIR, `task-${stamp}-${safeId}`)
    fs.mkdirSync(dir, { recursive: true })
    return dir
  } catch (e) {
    log('create task run dir failed: ' + (e && e.message ? e.message : e))
    return ''
  }
}

export function writeTaskRun(data, targetDir = '') {
  try {
    const dir = targetDir || createTaskRunDir(data.taskId || 'task')
    if (!dir) return ''
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'task.json')
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, kind: 'task', ...data }, null, 2) + '\n',
      'utf8'
    )
    return file
  } catch (e) {
    log('write task run failed: ' + (e && e.message ? e.message : e))
    return ''
  }
}
