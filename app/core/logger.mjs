import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA_DIR, ensureDataDir } from './data-store.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
ensureDataDir()
const LOG_DIR = path.join(DATA_DIR, 'logs')
export const LOG_FILE = path.join(LOG_DIR, 'p0.log')
const LOG_MAX_BYTES = 2 * 1024 * 1024
let logBytes = 0

try {
  fs.mkdirSync(LOG_DIR, { recursive: true })
} catch {}

export function logTimestamp(d = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${p(d.getMilliseconds(), 3)}`
}

function rotateLogIfNeeded() {
  try {
    if (logBytes < LOG_MAX_BYTES) return
    const old = LOG_FILE + '.1'
    try {
      fs.rmSync(old, { force: true })
    } catch {}
    fs.renameSync(LOG_FILE, old)
    logBytes = 0
  } catch {}
}

export function log(msg) {
  const line = `[${logTimestamp()}] ${msg}\n`
  try {
    logBytes += Buffer.byteLength(line)
    rotateLogIfNeeded()
    fs.appendFileSync(LOG_FILE, line)
  } catch {}
  try {
    process.stdout.write(line)
  } catch {}
}

try {
  logBytes = fs.statSync(LOG_FILE).size
} catch {}
