export interface MemoryGenerationResult {
  date: string
  ok: boolean
  skipped?: boolean
  reason?: string
  error?: string
  added?: number
  replaced?: number
}

export interface MemoryGenerationProgress {
  current: number
  total: number
  date: string
}

export type MemoryGenerationMode = 'select' | 'progress'

export function memoryGenerationResultText(result: MemoryGenerationResult): string {
  if (!result.ok) return result.error || '生成失败'
  if (result.skipped) return result.reason === 'busy' ? '正在生成中，请稍后重试' : '当天没有用户消息，未调用模型'
  const added = Number(result.added) || 0
  const replaced = Number(result.replaced) || 0
  return `新增 ${added} 条${replaced ? `，替换 ${replaced} 条` : ''}`
}
