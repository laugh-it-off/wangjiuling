import fs from 'node:fs'
import path from 'node:path'

const STALE_MS = 370 * 24 * 60 * 60 * 1000

/**
 * 节日动作触发状态（用户数据 JSON，不进数据库）。
 * key 建议包含 skinId、语义、节日和发生日期，避免换形象/跨年份串状态。
 */
export function createSkinActionStateStore(filePath, { log = () => {} } = {}) {
  let data = { version: 1, fired: {} }

  function read() {
    try {
      if (!fs.existsSync(filePath)) {
        data = { version: 1, fired: {} }
        return
      }
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
      const fired = parsed && typeof parsed === 'object' && parsed.fired && typeof parsed.fired === 'object'
        ? parsed.fired
        : {}
      data = { version: 1, fired: { ...fired } }
    } catch (e) {
      data = { version: 1, fired: {} }
      log('action state read failed: ' + (e && e.message ? e.message : e))
    }
  }

  function prune(now = Date.now()) {
    for (const [key, at] of Object.entries(data.fired)) {
      if (!Number.isFinite(Number(at)) || now - Number(at) > STALE_MS) delete data.fired[key]
    }
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      const tmp = filePath + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
      fs.renameSync(tmp, filePath)
    } catch (e) {
      log('action state save failed: ' + (e && e.message ? e.message : e))
    }
  }

  read()

  return {
    reload() {
      read()
    },
    hasFired(key) {
      return !!(key && Object.prototype.hasOwnProperty.call(data.fired, key))
    },
    markFired(key, now = Date.now()) {
      if (!key) return false
      data.fired[key] = now
      prune(now)
      save()
      return true
    },
    snapshot() {
      return { version: 1, fired: { ...data.fired } }
    }
  }
}
