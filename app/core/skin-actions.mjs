// 形象动作清单归一化：把旧 skin.json 语义动作和新 actions.json 合并成运行时动作表。
// 本模块不碰文件系统，只做纯数据整理，便于测试。

export const CORE_ACTION_GROUPS = ['idle', 'click', 'mutter', 'dragged', 'sleep']

export const FIXED_GROUP_SEMANTICS = {
  idle: ['state.idle'],
  click: [],
  mutter: ['emote.mutter'],
  dragged: ['emote.dragged'],
  sleep: ['state.sleep', 'state.sleep.start', 'state.sleep.end']
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeRelFile(value) {
  if (typeof value !== 'string') return ''
  return value.trim().replace(/\\/g, '/')
}

function baseNameNoExt(file) {
  const base = String(file || '').split('/').pop() || ''
  return base.replace(/\.[^.]+$/, '')
}

function defaultLabel(entry, fallback = '') {
  const label = entry && (entry.label || entry.name)
  return typeof label === 'string' && label.trim() ? label.trim() : fallback
}

function normalizeEntry(raw) {
  if (typeof raw === 'string') {
    const file = normalizeRelFile(raw)
    return file ? { file } : null
  }
  if (!isPlainObject(raw)) return null
  const entry = { ...raw }
  if (entry.file !== undefined) {
    entry.file = normalizeRelFile(entry.file)
    if (!entry.file) delete entry.file
  }
  if (Array.isArray(entry.seq)) {
    const seq = []
    for (const part of entry.seq) {
      const normalized = normalizeEntry(part)
      if (!normalized) continue
      if (normalized.seq) continue
      seq.push(normalized)
    }
    if (seq.length) entry.seq = seq
    else delete entry.seq
  }
  if (!entry.file && (!Array.isArray(entry.seq) || !entry.seq.length)) return null
  return entry
}

function stripResolvedFields(entry) {
  if (!isPlainObject(entry)) return entry
  const out = { ...entry }
  delete out.src
  delete out.available
  if (Array.isArray(out.seq)) out.seq = out.seq.map(stripResolvedFields)
  return out
}

function sanitizeId(value) {
  return String(value || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .replace(/^_+|_+$/g, '')
}

const SINGLE_FIXED_SEMANTICS = {
  idle: 'state.idle',
  mutter: 'emote.mutter',
  dragged: 'emote.dragged'
}

function isAllowedClickSemantic(value) {
  const sem = String(value || '')
  return /^click\.[A-Za-z0-9_.-]+$/.test(sem)
}

function normalizeCoreGroup(rawValue, group, animations, warnings) {
  const allowed = new Set(FIXED_GROUP_SEMANTICS[group] || [])
  if (group === 'click') {
    for (const sem of Object.keys(animations)) {
      if (sem.startsWith('click.')) delete animations[sem]
    }
  } else {
    for (const sem of allowed) {
      delete animations[sem]
    }
  }

  // 明确写了空组或 null：就是删除这个组（不再回退旧 skin.json）。
  if (rawValue === null || rawValue === undefined) return []
  const items = Array.isArray(rawValue) ? rawValue : [rawValue]

  const out = []
  const used = new Set()
  let n = 0
  for (const item of items) {
    if (item === null || item === undefined) continue
    n += 1
    const entry = normalizeEntry(item)
    if (!entry) {
      warnings.push(`${group} 条目缺少有效 file/seq，已跳过`)
      continue
    }
    const rawId = isPlainObject(item) ? item.id : ''
    const explicit = isPlainObject(item) && typeof item.semantic === 'string'
      ? item.semantic.trim()
      : ''
    let semantic = ''
    if (group === 'click') {
      if (isAllowedClickSemantic(explicit)) {
        semantic = explicit
        if (!entry.label && entry.name) entry.label = entry.name
      } else {
        semantic = `click.${sanitizeId(rawId) || 'a' + n}`
        entry.id = entry.id || sanitizeId(rawId) || `a${n}`
        entry.name = entry.name || entry.id
        entry.label = defaultLabel(entry, baseNameNoExt(entry.file))
      }
    } else {
      semantic = explicit || (Array.isArray(rawValue) ? '' : SINGLE_FIXED_SEMANTICS[group] || '')
      if (!semantic || !allowed.has(semantic)) {
        warnings.push(`${group} 语义无效，已跳过: ${explicit || '(缺少 semantic)'}`)
        continue
      }
    }
    if (used.has(semantic)) {
      warnings.push(`${group} 语义重复，已跳过: ${semantic}`)
      continue
    }
    used.add(semantic)
    animations[semantic] = entry
    out.push(semantic)
  }
  return out
}

function normalizeTriggers(raw, warnings, actionId) {
  const autoTriggers = []
  const festivalTriggers = []
  if (raw === undefined) return { autoTriggers, festivalTriggers }
  if (!Array.isArray(raw)) {
    warnings.push(`动作 ${actionId} 的 triggers 不是数组，已忽略`)
    return { autoTriggers, festivalTriggers }
  }
  for (const item of raw) {
    if (!isPlainObject(item)) continue
    if (item.type === 'auto') {
      autoTriggers.push({
        weight: Number.isFinite(Number(item.weight)) && Number(item.weight) > 0 ? Number(item.weight) : 1,
        minEnergy: Number.isFinite(Number(item.minEnergy)) ? Number(item.minEnergy) : 20,
        moodBias: Number.isFinite(Number(item.moodBias)) ? Number(item.moodBias) : 0,
        social: item.social === true
      })
    } else if (item.type === 'festival') {
      const holiday = typeof item.holiday === 'string' ? item.holiday.trim() : ''
      if (!holiday) {
        warnings.push(`动作 ${actionId} 的节日触发器缺少 holiday，已跳过`)
        continue
      }
      festivalTriggers.push({
        holiday,
        oncePerOccurrence: item.oncePerOccurrence !== false
      })
    } else {
      warnings.push(`动作 ${actionId} 有未知触发器类型，已跳过`)
    }
  }
  return { autoTriggers, festivalTriggers }
}

/**
 * 合并旧动画表和 actions.json 清单。
 *
 * 输出：
 * - animations: 渲染层使用的 语义 -> { file, loop, ... } 映射
 * - core: 固定触发组 -> 语义数组
 * - customActions: 自定义动作列表；每个带 semantic / autoTriggers / festivalTriggers
 * - warnings: 非法条目的说明，由调用方写日志
 */
export function buildSkinActions({ skinId = '', baseAnimations = {}, actions = null } = {}) {
  const warnings = []
  const animations = {}

  if (isPlainObject(baseAnimations)) {
    for (const [sem, raw] of Object.entries(baseAnimations)) {
      if (raw === undefined || raw === null) continue
      animations[sem] = isPlainObject(raw) ? { ...raw } : raw
    }
  }

  const cfg = isPlainObject(actions) ? actions : {}
  const cfgCore = isPlainObject(cfg.core) ? cfg.core : {}
  const core = Object.fromEntries(CORE_ACTION_GROUPS.map((key) => [key, []]))
  const hasCoreKey = (key) => Object.prototype.hasOwnProperty.call(cfgCore, key)

  // 固定组：actions.json 里声明了就覆盖旧映射；没声明就沿用旧 skin.json 的语义。
  for (const group of CORE_ACTION_GROUPS) {
    if (hasCoreKey(group)) {
      core[group] = normalizeCoreGroup(cfgCore[group], group, animations, warnings)
    } else {
      core[group] = FIXED_GROUP_SEMANTICS[group].filter((sem) => !!animations[sem])
    }
  }

  // 兼容旧调用：其余旧动画仍在 animations 里，但不会成为固定组或自定义动作。
  const customActions = []
  const seenCustomIds = new Set()
  const rawCustom = Array.isArray(cfg.customActions) ? cfg.customActions : []
  for (const raw of rawCustom) {
    if (!isPlainObject(raw)) {
      warnings.push('customActions 条目不是对象，已跳过')
      continue
    }
    const id = sanitizeId(raw.id)
    if (!id) {
      warnings.push('自定义动作缺少有效 id，已跳过')
      continue
    }
    if (seenCustomIds.has(id) || animations[`custom.${id}`]) {
      warnings.push(`自定义动作 id 重复，已跳过: ${id}`)
      continue
    }
    const entry = normalizeEntry(raw)
    if (!entry) {
      warnings.push(`自定义动作 ${id} 缺少有效 file，已跳过`)
      continue
    }
    const { autoTriggers, festivalTriggers } = normalizeTriggers(raw.triggers, warnings, id)
    const semantic = `custom.${id}`
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id
    const label = defaultLabel(raw, name)
    seenCustomIds.add(id)
    animations[semantic] = { ...entry, id, name, label, loop: false }
    customActions.push({
      id,
      semantic,
      name,
      file: entry.file || '',
      enabled: raw.enabled !== false,
      autoTriggers,
      festivalTriggers
    })
  }

  return {
    skinId,
    animations,
    core,
    customActions,
    warnings
  }
}

/** 把当前生效的动作表序列化为可写回的 actions.json（供管理界面保存/复制）。 */
export function serializeSkinActions(skinActions = {}) {
  const animations = isPlainObject(skinActions.animations) ? skinActions.animations : {}
  const core = isPlainObject(skinActions.core) ? skinActions.core : {}
  const coreOut = {}
  for (const group of CORE_ACTION_GROUPS) {
    const semantics = Array.isArray(core[group]) ? core[group] : []
    const entries = []
  for (const semantic of semantics) {
    const raw = animations[semantic]
    if (!isPlainObject(raw)) continue
    const entry = stripResolvedFields({ ...raw, semantic })
    entries.push(entry)
    }
    coreOut[group] = entries
  }
  const customActions = []
  for (const action of Array.isArray(skinActions.customActions) ? skinActions.customActions : []) {
    if (!isPlainObject(action)) continue
    const triggers = []
    for (const trigger of action.autoTriggers || []) {
      triggers.push({
        type: 'auto',
        weight: trigger.weight,
        minEnergy: trigger.minEnergy,
        moodBias: trigger.moodBias,
        social: trigger.social === true
      })
    }
    for (const trigger of action.festivalTriggers || []) {
      triggers.push({
        type: 'festival',
        holiday: trigger.holiday,
        oncePerOccurrence: trigger.oncePerOccurrence !== false
      })
    }
    customActions.push({
      id: action.id,
      name: action.name,
      file: action.file,
      enabled: action.enabled !== false,
      triggers
    })
  }
  return {
    schemaVersion: 1,
    skinId: skinActions.skinId || '',
    core: coreOut,
    customActions
  }
}
