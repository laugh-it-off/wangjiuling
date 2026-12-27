import fs from 'node:fs'
import path from 'node:path'

const RUNNING_FILE = path.join('runtime', 'running.json')
const TASK_RUNNING_FILE = '.running.json'

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const temp = `${filePath}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  try {
    fs.rmSync(filePath, { force: true })
  } catch {}
  fs.renameSync(temp, filePath)
}

function validDate(value) {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

/**
 * 启动时先看上一次的运行标记；存在就说明上次没有走到正常的 quit。
 * 随后写入本次的运行标记。
 */
export function beginAppRun(dataDir, { appVersion = '', now = new Date() } = {}) {
  const file = path.join(dataDir, RUNNING_FILE)
  let hadMarker = false
  let previous = null
  try {
    if (fs.existsSync(file)) {
      hadMarker = true
      try {
        previous = JSON.parse(fs.readFileSync(file, 'utf8'))
      } catch {
        previous = { invalid: true }
      }
    }
  } catch {}
  writeJsonAtomic(file, {
    startedAt: (now instanceof Date ? now : new Date(now)).toISOString(),
    pid: process.pid,
    appVersion: String(appVersion || '')
  })
  return { unclean: hadMarker, previous }
}

export function endAppRun(dataDir) {
  try {
    fs.rmSync(path.join(dataDir, RUNNING_FILE), { force: true })
  } catch {}
}

/**
 * 上次异常退出时仍在执行的任务，补一份明确标为中断的记录，
 * 避免运行记录里只有一个半成品文件夹、看不出任务有没有结束。
 */
export function recoverInterruptedTasks(runsDir, { now = new Date() } = {}) {
  const recovered = []
  let entries = []
  try {
    entries = fs.readdirSync(runsDir, { withFileTypes: true })
  } catch {
    return recovered
  }
  const finishedAt = now instanceof Date ? now : new Date(now)
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('task-')) continue
    const dir = path.join(runsDir, entry.name)
    const markerFile = path.join(dir, TASK_RUNNING_FILE)
    if (!fs.existsSync(markerFile)) continue
    const taskJson = path.join(dir, 'task.json')
    if (fs.existsSync(taskJson)) {
      let validTaskRecord = false
      try {
        JSON.parse(fs.readFileSync(taskJson, 'utf8'))
        validTaskRecord = true
      } catch {}
      if (validTaskRecord) {
        try {
          fs.rmSync(markerFile, { force: true })
        } catch {}
        continue
      }
    }
    let marker = null
    try {
      marker = JSON.parse(fs.readFileSync(markerFile, 'utf8'))
    } catch {}
    let fallbackStart = null
    try {
      const st = fs.statSync(dir)
      fallbackStart = validDate(st.birthtime) || validDate(st.mtime)
    } catch {}
    const started = validDate(marker && marker.startedAt) || fallbackStart || finishedAt
    const taskId = String((marker && marker.taskId) || entry.name)
    const record = {
      version: 1,
      kind: 'task',
      taskId,
      startedAt: started.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: Math.max(0, finishedAt.getTime() - started.getTime()),
      text: String((marker && marker.text) || ''),
      ok: false,
      stopped: false,
      error: '应用上次异常退出，任务被中断',
      mode: 'agent',
      engine: 'agent',
      plan: [],
      planning: { engine: 'agent' },
      permissions: [],
      results: [],
      repairs: [],
      research: [],
      interrupted: true
    }
    try {
      writeJsonAtomic(taskJson, record)
      fs.rmSync(markerFile, { force: true })
      recovered.push(taskId)
    } catch {}
  }
  return recovered
}
