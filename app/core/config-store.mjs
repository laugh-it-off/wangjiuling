import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from './data-store.mjs'
import { log } from './logger.mjs'
import { writeTextAtomic } from './fs-util.mjs'

export function configPath() {
  return path.join(DATA_DIR, 'config.json')
}

export function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf8'))
  } catch {
    return {}
  }
}

export function writeConfig(patch) {
  const cfg = { ...readConfig(), ...patch }
  try {
    writeTextAtomic(configPath(), JSON.stringify(cfg, null, 2))
  } catch (e) {
    log('config write failed: ' + e)
  }
  return cfg
}

// 设置滑块会每个 pointermove 发一次 IPC；内存立即生效，落盘做 250ms 防抖
let configWriteTimer = null
let pendingConfigPatch = {}
export function writeConfigSoon(patch) {
  Object.assign(pendingConfigPatch, patch)
  if (configWriteTimer) return
  configWriteTimer = setTimeout(() => {
    configWriteTimer = null
    const p = pendingConfigPatch
    pendingConfigPatch = {}
    writeConfig(p)
  }, 250)
}

export function flushConfigWrite() {
  if (!configWriteTimer) return
  clearTimeout(configWriteTimer)
  configWriteTimer = null
  const p = pendingConfigPatch
  pendingConfigPatch = {}
  writeConfig(p)
}
