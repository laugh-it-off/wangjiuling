export type MemoryKind = 'preference' | 'profile' | 'relationship' | 'event' | 'plan' | 'episode'

export const MEMORY_KINDS: Array<{ id: MemoryKind; label: string }> = [
  { id: 'preference', label: '偏好' },
  { id: 'profile', label: '个人资料' },
  { id: 'relationship', label: '人物与关系' },
  { id: 'event', label: '事件' },
  { id: 'plan', label: '计划' },
  { id: 'episode', label: '重要经历' }
]

export function memoryKindLabel(kind: string): string {
  return MEMORY_KINDS.find((item) => item.id === kind)?.label || '其他'
}
