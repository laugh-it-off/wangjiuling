export const MEMORY_KINDS = [
  { id: 'preference', label: '偏好', importance: 0.75 },
  { id: 'profile', label: '个人资料', importance: 0.8 },
  { id: 'relationship', label: '人物与关系', importance: 0.75 },
  { id: 'event', label: '事件', importance: 0.65 },
  { id: 'plan', label: '计划', importance: 0.75 },
  { id: 'episode', label: '重要经历', importance: 0.8 }
]

export const MEMORY_KIND_IDS = MEMORY_KINDS.map((item) => item.id)
export const MEMORY_KIND_LABELS = Object.fromEntries(MEMORY_KINDS.map((item) => [item.id, item.label]))
export const MEMORY_KIND_IMPORTANCE = Object.fromEntries(MEMORY_KINDS.map((item) => [item.id, item.importance]))
export const MEMORY_TOTAL_LIMIT = 6
export const MEMORY_KIND_LIMIT = 2

export function isMemoryKind(kind) {
  return MEMORY_KIND_IDS.includes(String(kind || ''))
}

export function memoryKindLabel(kind) {
  return MEMORY_KIND_LABELS[String(kind || '')] || '其他'
}

export function emptyMemoryCounts() {
  return Object.fromEntries(MEMORY_KIND_IDS.map((kind) => [kind, 0]))
}
