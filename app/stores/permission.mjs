import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from '../core/data-store.mjs'
import { writeTextAtomic } from '../core/fs-util.mjs'
import {
  assessPermission,
  nextCredit,
  CREDIT_CAP,
  CREDIT_THRESHOLD
} from '../core/permission-core.mjs'

/**
 * 权限运行时 store（P4 前的权限基础，暂不拦截现有技能运行）。
 *
 * - 总开关：默认关闭，持久化到 data/permissions.json；开启后跨启动保留。
 * - 会话授权：Set，只在内存里；重启清空。
 * - 技能信用/策略：可持久化到 data/permissions.json（原子写，不碰 memory.db）。
 */

export const PERMISSIONS_FILE = path.join(DATA_DIR, 'permissions.json')
export const VALID_POLICIES = ['ask', 'always']

let masterEnabled = false
let allowAllYellow = false
let sessionGrants = new Set()
let loaded = false
let skills = {}
const stateListeners = new Set()

export function setPermissionListener(fn) {
  stateListeners.clear()
  if (typeof fn === 'function') stateListeners.add(fn)
  return fn
}

export function addPermissionListener(fn) {
  if (typeof fn !== 'function') return () => {}
  stateListeners.add(fn)
  return () => stateListeners.delete(fn)
}

function notifyState() {
  for (const fn of stateListeners) {
    try {
      fn()
    } catch {}
  }
}

function normalizeSkillId(skillId) {
  if (skillId == null) return ''
  return String(skillId).trim()
}

function normalizeEntry(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const credit = Math.max(0, Math.min(CREDIT_CAP, Math.floor(Number(src.credit) || 0)))
  const successes = Math.max(0, Math.floor(Number(src.successes) || 0))
  const failures = Math.max(0, Math.floor(Number(src.failures) || 0))
  const policy = src.policy === 'always' ? 'always' : 'ask'
  const updatedAt = Number.isFinite(Number(src.updatedAt)) ? Number(src.updatedAt) : 0
  return { credit, policy, successes, failures, updatedAt }
}

function defaultEntry() {
  return { credit: 0, policy: 'ask', successes: 0, failures: 0, updatedAt: 0 }
}

function load() {
  if (loaded) return
  loaded = true
  let raw = null
  try {
    raw = JSON.parse(fs.readFileSync(PERMISSIONS_FILE, 'utf8'))
  } catch {
    raw = null
  }
  skills = {}
  masterEnabled = !!(raw && typeof raw === 'object' && raw.masterEnabled === true)
  allowAllYellow = !!(raw && typeof raw === 'object' && raw.allowAllYellow === true)
  const src = raw && typeof raw === 'object' && raw.skills && typeof raw.skills === 'object' ? raw.skills : {}
  for (const [id, entry] of Object.entries(src)) {
    const key = normalizeSkillId(id)
    if (!key || !entry || typeof entry !== 'object') continue
    skills[key] = normalizeEntry(entry)
  }
}

function save() {
  // 总开关是桌面端持久配置；会话授权仍只在内存。
  writeTextAtomic(PERMISSIONS_FILE, JSON.stringify({ version: 1, masterEnabled, allowAllYellow, skills }, null, 2))
}

function readEntry(skillId) {
  load()
  const id = normalizeSkillId(skillId)
  return id && skills[id] ? { ...skills[id] } : defaultEntry()
}

export function getState() {
  load()
  return {
    masterEnabled,
    allowAllYellow,
    sessionGrants: [...sessionGrants],
    skills: Object.fromEntries(Object.entries(skills).map(([id, entry]) => [id, { ...entry }])),
    permissionsFile: PERMISSIONS_FILE,
    creditCap: CREDIT_CAP,
    creditThreshold: CREDIT_THRESHOLD
  }
}

/** 打开/关闭总开关；这是持久配置，退出后仍保留。 */
export function setMasterEnabled(on) {
  load()
  masterEnabled = !!on
  if (!masterEnabled) allowAllYellow = false
  save()
  notifyState()
  return getState()
}

/** 黄档全部放行：仅总开关打开时可开；关掉总开关会复位为关闭。 */
export function setAllowAllYellow(on) {
  load()
  if (on && !masterEnabled) throw new Error('总开关关闭时不能开启黄档全部放行')
  allowAllYellow = !!on
  save()
  notifyState()
  return getState()
}

/** 用 core 的规则判定一个操作；只返回判定，不执行、不写运行记录。 */
export function assess(skill, options = {}) {
  load()
  const id = skill && typeof skill === 'object' ? normalizeSkillId(skill.id) : ''
  const entry = id ? readEntry(id) : defaultEntry()
  return assessPermission({
    skill,
    masterEnabled,
    allowAllYellow,
    sessionGranted: id ? sessionGrants.has(id) : false,
    policy: entry.policy,
    successStreak: entry.credit,
    riskOverride: options.riskOverride || null
  })
}

/** 记录一次运行结果：更新信用、成功/失败计数，并原子落盘。 */
export function recordRun(skillId, ok) {
  const id = normalizeSkillId(skillId)
  if (!id) return null
  load()
  const prev = skills[id] || defaultEntry()
  const entry = {
    ...prev,
    credit: nextCredit(prev.credit, !!ok),
    successes: prev.successes + (ok ? 1 : 0),
    failures: prev.failures + (ok ? 0 : 1),
    updatedAt: Date.now()
  }
  skills[id] = entry
  save()
  notifyState()
  return { ...entry }
}

/** 设置黄档策略（ask / always）；红档不受影响。 */
export function setPolicy(skillId, policy) {
  const id = normalizeSkillId(skillId)
  if (!id) throw new Error('缺少技能 id')
  if (!VALID_POLICIES.includes(policy)) throw new Error(`未知策略：${policy}`)
  load()
  const prev = skills[id] || defaultEntry()
  const entry = { ...prev, policy, updatedAt: Date.now() }
  skills[id] = entry
  save()
  notifyState()
  return { ...entry }
}

// ---- 本次会话授权（只在内存） ----

export function grantSession(skillId) {
  const id = normalizeSkillId(skillId)
  if (!id) return false
  sessionGrants.add(id)
  notifyState()
  return true
}

export function revokeSession(skillId) {
  const id = normalizeSkillId(skillId)
  if (!id) return false
  const removed = sessionGrants.delete(id)
  if (removed) notifyState()
  return removed
}

export function isSessionGranted(skillId) {
  const id = normalizeSkillId(skillId)
  return !!id && sessionGrants.has(id)
}

/** 清空本次会话授权（重启也会清空）。 */
export function clearSession() {
  sessionGrants.clear()
  notifyState()
  return getState()
}

export const clearSessionGrants = clearSession

/** 给控制台/主进程用的精简状态，避免把全部技能信用表广播出去。 */
export function getPermissionState() {
  load()
  return {
    masterEnabled,
    allowAllYellow,
    sessionGrants: [...sessionGrants],
    creditCap: CREDIT_CAP,
    creditThreshold: CREDIT_THRESHOLD
  }
}
