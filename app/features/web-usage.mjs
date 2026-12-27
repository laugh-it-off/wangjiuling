import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from '../core/data-store.mjs'

const USAGE_PATH = path.join(DATA_DIR, 'web-tool-usage.json')

function normalize(raw) {
  const data = raw && typeof raw === 'object' ? raw : {}
  return {
    webSearch: Math.max(0, Number(data.webSearch) || 0),
    webFetch: Math.max(0, Number(data.webFetch) || 0)
  }
}

export function getWebToolUsage() {
  try {
    return normalize(JSON.parse(fs.readFileSync(USAGE_PATH, 'utf8')))
  } catch {
    return { webSearch: 0, webFetch: 0 }
  }
}

export function recordWebToolCall(name) {
  const key = name === 'web_search' ? 'webSearch' : name === 'web_fetch' ? 'webFetch' : ''
  const current = getWebToolUsage()
  if (!key) return current
  const next = { ...current, [key]: current[key] + 1 }
  try {
    fs.mkdirSync(path.dirname(USAGE_PATH), { recursive: true })
    const tmp = `${USAGE_PATH}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, USAGE_PATH)
  } catch {}
  return next
}
