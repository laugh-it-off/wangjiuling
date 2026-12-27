import type { ModelToolDefinition, ToolDefinition, ToolRisk, ToolContext, ToolResult } from './types.js'

const RISKS: ToolRisk[] = ['green', 'yellow', 'red']

/** 工具风险：静态值或按参数动态判断；未知值一律按红档。 */
export function resolveToolRisk(tool: ToolDefinition | null | undefined, args: Record<string, unknown> = {}): ToolRisk {
  if (!tool) return 'red'
  try {
    const raw = typeof tool.risk === 'function' ? tool.risk(args || {}) : tool.risk
    return RISKS.includes(raw as ToolRisk) ? (raw as ToolRisk) : 'red'
  } catch {
    return 'red'
  }
}

/**
 * 工具注册表：P4.5 直接工具的统一入口。
 * 模型目录、风险分档、审计元数据都从这里来，不在执行器里再写一份。
 */
export class ToolRegistry {
  private tools = new Map<string, ToolDefinition>()

  register(tool: ToolDefinition): this {
    const name = String(tool?.name || '').trim()
    if (!name) throw new Error('工具缺少 name')
    if (this.tools.has(name)) throw new Error(`工具重复注册：${name}`)
    this.tools.set(name, tool)
    return this
  }

  registerAll(tools: ToolDefinition[]): this {
    for (const tool of tools) this.register(tool)
    return this
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(String(name || '').trim())
  }

  has(name: string): boolean {
    return this.tools.has(String(name || '').trim())
  }

  list(): ToolDefinition[] {
    return [...this.tools.values()]
  }

  names(): string[] {
    return [...this.tools.keys()]
  }

  /** 给模型提示词/工具调用目录用；不暴露执行函数。 */
  toModelTools(): ModelToolDefinition[] {
    return this.list().map(({ name, label, description, parameters }) => ({
      name,
      label,
      description,
      parameters
    }))
  }

  /** 统一执行入口：超时/异常都转成 ToolResult，调用方不用各自 try/catch。 */
  async execute(name: string, ctx: ToolContext, args: Record<string, unknown> = {}): Promise<ToolResult> {
    const tool = this.get(name)
    if (!tool) return { ok: false, error: `未知工具：${name}` }
    const timeoutMs = Math.max(1000, Math.min(10 * 60 * 1000, Number(tool.timeoutMs) || 30000))
    const controller = new AbortController()
    const runCtx: ToolContext = { ...ctx, signal: controller.signal }
    const externalSignal = ctx?.signal
    if (externalSignal?.aborted) return { ok: false, error: '已停止' }
    let timer: NodeJS.Timeout | null = null
    let onExternalAbort: (() => void) | null = null
    try {
      const aborted = new Promise<ToolResult>((resolve) => {
        if (!externalSignal) return
        onExternalAbort = () => {
          controller.abort()
          resolve({ ok: false, error: '已停止' })
        }
        externalSignal.addEventListener('abort', onExternalAbort, { once: true })
      })
      const result = await Promise.race([
        tool.execute(runCtx, args || {}),
        new Promise<ToolResult>((resolve) => {
          timer = setTimeout(() => {
            controller.abort()
            resolve({ ok: false, error: `工具「${tool.label || name}」超时（${timeoutMs}ms）` })
          }, timeoutMs)
        }),
        aborted
      ])
      if (externalSignal?.aborted) return { ok: false, error: '已停止' }
      if (!result || typeof result !== 'object') return { ok: false, error: '工具返回结果无效' }
      return result
    } catch (e) {
      return { ok: false, error: e && (e as Error).message ? (e as Error).message : String(e) }
    } finally {
      if (timer) clearTimeout(timer)
      if (onExternalAbort && externalSignal) externalSignal.removeEventListener('abort', onExternalAbort)
    }
  }
}

export const toolRegistry = new ToolRegistry()
