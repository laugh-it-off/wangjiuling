import type { Helper } from '../hands/helper.js'
import type { Knowledge } from '../knowledge/index.js'

export type ToolRisk = 'green' | 'yellow' | 'red'

export interface ToolParameterProperty {
  type?: string
  description?: string
  enum?: unknown[]
  items?: ToolParameterProperty
  default?: unknown
}

export interface ToolParameters {
  type: 'object'
  properties: Record<string, ToolParameterProperty>
  required?: string[]
  additionalProperties?: boolean
}

export interface ToolContext {
  taskId?: string
  log?: (message: string) => void
  signal?: AbortSignal
  /** 触发本步骤的原话，搜索工具会把它作为意图上下文带给搜索服务。 */
  originalQuestion?: string
  hands?: Helper
  knowledge?: Knowledge
  runsDir?: string
}

export interface ToolResult {
  ok: boolean
  text?: string
  value?: unknown
  error?: string
  evidence?: string[]
  meta?: Record<string, unknown>
}

export interface ToolDefinition {
  name: string
  /** 中文显示名，用于确认气泡和运行记录 */
  label?: string
  description: string
  parameters: ToolParameters
  risk: ToolRisk | ((args: Record<string, unknown>) => ToolRisk)
  timeoutMs?: number
  execute: (ctx: ToolContext, args: Record<string, unknown>) => Promise<ToolResult>
}

export interface ModelToolDefinition {
  name: string
  label?: string
  description: string
  parameters: ToolParameters
}
