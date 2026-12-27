import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from './data-store.mjs'
import { DEFAULT_PROMPTS, PROMPT_KEYS, PROMPT_MAX_CHARS } from './prompt-defaults.mjs'

const LABELS = {
  intent: '意图判断',
  chat: '聊天回复',
  task: '任务编排',
  cua: '电脑操作',
  memory: '记忆整理',
  daily: '每日摘要',
  monologue: '主动说话',
  interaction: '互动回应',
  sticker: '表情挑选',
  research: '联网修复'
}

function normalizePrompt(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .trim()
}

export function createPromptStore({ dataDir = DATA_DIR, defaults = DEFAULT_PROMPTS } = {}) {
  const filePath = path.join(dataDir, 'prompts.json')

  function readOverrides() {
    try {
      if (!fs.existsSync(filePath)) return {}
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
      const source = parsed && parsed.prompts && typeof parsed.prompts === 'object' ? parsed.prompts : parsed
      if (!source || typeof source !== 'object') return {}
      const out = {}
      for (const key of PROMPT_KEYS) {
        if (typeof source[key] === 'string' && source[key].trim()) out[key] = normalizePrompt(source[key])
      }
      return out
    } catch {
      return {}
    }
  }

  function writeOverrides(overrides) {
    if (!Object.keys(overrides).length) {
      try {
        fs.rmSync(filePath, { force: true })
      } catch {}
      return { ok: true }
    }
    try {
      fs.mkdirSync(dataDir, { recursive: true })
      fs.writeFileSync(filePath, JSON.stringify({ version: 1, ...overrides }, null, 2) + '\n', 'utf8')
      return { ok: true }
    } catch (e) {
      return { ok: false, error: '保存提示词失败：' + (e && e.message ? e.message : String(e)) }
    }
  }

  function getPrompts() {
    return { ...defaults, ...readOverrides() }
  }

  function getDefaults() {
    return { ...defaults }
  }

  function savePrompts(patch = {}) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return { ok: false, error: '提示词格式不对' }
    }
    const current = readOverrides()
    let provided = 0
    for (const key of PROMPT_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(patch, key)) continue
      const value = normalizePrompt(patch[key])
      if (!value) return { ok: false, error: `${LABELS[key]}提示词不能为空` }
      if (value.length > PROMPT_MAX_CHARS[key]) {
        return { ok: false, error: `${LABELS[key]}提示词过长（上限 ${PROMPT_MAX_CHARS[key]} 字）` }
      }
      provided += 1
      if (value === normalizePrompt(defaults[key])) delete current[key]
      else current[key] = value
    }
    if (!provided) return { ok: false, error: '没有要保存的提示词' }
    const saved = writeOverrides(current)
    if (!saved.ok) return saved
    return { ok: true, prompts: getPrompts(), defaults: getDefaults() }
  }

  function resetPrompts(key = 'all') {
    if (key === 'all') {
      const removed = writeOverrides({})
      if (!removed.ok) return removed
      return { ok: true, prompts: getPrompts(), defaults: getDefaults() }
    }
    if (!PROMPT_KEYS.includes(key)) return { ok: false, error: '没有这个提示词' }
    const current = readOverrides()
    delete current[key]
    const saved = writeOverrides(current)
    if (!saved.ok) return saved
    return { ok: true, prompts: getPrompts(), defaults: getDefaults() }
  }

  return { filePath, getPrompts, getDefaults, savePrompts, resetPrompts }
}

export const promptStore = createPromptStore()
export const getPrompts = () => promptStore.getPrompts()
export const getDefaults = () => promptStore.getDefaults()
export const savePrompts = (patch) => promptStore.savePrompts(patch)
export const resetPrompts = (key) => promptStore.resetPrompts(key)
