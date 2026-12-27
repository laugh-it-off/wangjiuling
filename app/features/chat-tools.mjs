/** 聊天分支可用的只读工具目录：工具注册、模型 schema、允许名单和执行入口都只在这里维护。 */
export const CHAT_WEB_TOOL_NAMES = ['web_search', 'web_fetch']

export async function createChatToolCatalog(options = {}) {
  const { web = null, names = CHAT_WEB_TOOL_NAMES, extraTools = [] } = options
  const [{ ToolRegistry }, builtin] = await Promise.all([
    import('../../dist/tools/registry.js'),
    import('../../dist/tools/builtin/index.js')
  ])
  const allow = new Set(Array.isArray(names) ? names : [])
  const extra = Array.isArray(extraTools) ? extraTools : []
  const defs = [...builtin.createBuiltinTools(web ? { web } : {}), ...extra].filter(
    (tool) => tool && allow.has(tool.name)
  )
  if (allow.has('web_search') && !defs.some((tool) => tool.name === 'web_search')) {
    throw new Error('web_search 工具不存在')
  }
  const registry = new ToolRegistry()
  registry.registerAll(defs)
  const allowed = new Set(defs.map((tool) => tool.name))
  const schemas = defs.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description || tool.label || tool.name,
      parameters: tool.parameters
    }
  }))
  return {
    registry,
    schemas,
    defs,
    names: defs.map((tool) => tool.name),
    allows: (name) => allowed.has(String(name || '').trim()),
    execute: (name, ctx, args) => {
      const key = String(name || '').trim()
      if (!allowed.has(key)) {
        return Promise.resolve({ ok: false, error: `聊天里不支持的工具：${key || '空'}` })
      }
      return registry.execute(key, ctx, args)
    }
  }
}
