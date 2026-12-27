/** computer use 模型工具/JSON 动作的统一格式和校验。 */

export const CUA_TOOL_TO_ACTION = {
  computer_click: 'click',
  computer_type: 'type',
  computer_key: 'key',
  computer_scroll: 'scroll',
  computer_drag: 'drag',
  computer_move: 'move',
  computer_wait: 'wait',
  computer_look: 'look',
  computer_batch: 'batch',
  computer_launch: 'launch',
  computer_clipboard: 'clipboard',
  computer_done: 'done',
  computer_ask: 'ask'
}

const BATCHABLE_ACTIONS = new Set(['click', 'type', 'key', 'scroll', 'drag', 'move', 'wait'])
const MAX_BATCH_ACTIONS = 30
const CUA_ACTION_TYPES = new Set([
  ...Object.keys(CUA_TOOL_TO_ACTION),
  ...Object.values(CUA_TOOL_TO_ACTION),
  'type'
])

export const CUA_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'computer_click',
      description: '在当前观察到的界面上点击。优先传 element ref；没有元素树时传屏幕坐标。',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: '当前观察里的元素编号，如 e12' },
          x: { type: 'number', description: '屏幕绝对 X 坐标' },
          y: { type: 'number', description: '屏幕绝对 Y 坐标' },
          button: { type: 'string', enum: ['left', 'right'], description: '左键或右键，默认左键' },
          times: { type: 'number', enum: [1, 2], description: '点击次数，1 或 2（双击），默认 1' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_type',
      description: '向当前焦点输入文字。输入前应先点击/聚焦目标输入框。不要输入密码、密钥、验证码。',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', description: '要输入的文字' } },
        required: ['text']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_key',
      description: '按一个按键或组合键，例如 enter、tab、esc、ctrl+a、ctrl+s、win+r。',
      parameters: {
        type: 'object',
        properties: { keys: { type: 'string', description: '按键或组合键' } },
        required: ['keys']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_scroll',
      description: '在当前鼠标位置或指定元素/坐标处滚动鼠标滚轮。',
      parameters: {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['up', 'down'] },
          amount: { type: 'number', description: '滚动格数，1–20' },
          ref: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_drag',
      description: '从一个点拖到另一个点；优先用元素 ref 或屏幕坐标。',
      parameters: {
        type: 'object',
        properties: {
          fromRef: { type: 'string' },
          fromX: { type: 'number' },
          fromY: { type: 'number' },
          toRef: { type: 'string' },
          toX: { type: 'number' },
          toY: { type: 'number' },
          ms: { type: 'number', description: '拖动时长，100–5000ms' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_move',
      description: '把鼠标移到元素或屏幕坐标。',
      parameters: {
        type: 'object',
        properties: { ref: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_wait',
      description: '等待界面变化或出现，最多 15 秒。',
      parameters: {
        type: 'object',
        properties: { ms: { type: 'number', description: '等待毫秒数，100–15000' } },
        required: ['ms']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_look',
      description:
        '请求下一轮查看当前窗口画面。只在文字观察无法判断界面时使用；使用后下一轮会附当前窗口截图，本请求不执行鼠标键盘动作。',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_batch',
      description:
        '一次提交 2–30 个按顺序执行的动作，用于中间不需要重新观察的连续低风险操作，例如点击输入框→输入文字→回车；能安全合并时优先使用，不要人为拆成小批。不能包含启动应用、剪贴板、完成、提问或敏感动作；系统仍会逐个过权限确认。',
      parameters: {
        type: 'object',
        properties: {
          actions: {
            type: 'array',
            minItems: 2,
            maxItems: 30,
            description:
              '按顺序执行的动作数组；每项必须带 type，例如 {"type":"click","ref":"e1"}，不是 {"click":{"ref":"e1"}}；字段和单动作工具相同。',
            items: { type: 'object' }
          }
        },
        required: ['actions']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_launch',
      description: '打开或激活任务目标应用/游戏。优先传规范应用名或 id；敏感应用仍需任务级授权，终端/运行框/开发者工具等需要额外确认。',
      parameters: {
        type: 'object',
        properties: { app: { type: 'string', description: '应用名或规范实体 id' } },
        required: ['app']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_clipboard',
      description: '读取或写入系统剪贴板。读取可能包含敏感信息，每次都会额外请求确认。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['get', 'set'] },
          text: { type: 'string', description: '写入剪贴板的文字（action=set 时）' }
        },
        required: ['action']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_done',
      description: '声明任务完成。必须同时给出 summary 和 evidence；evidence 只填一个当前观察里实际出现的最短结果文字（例如「42」「你好，阶段一」；只要求打开应用时可填窗口标题），不要写多个字段或用分号拼接的整段说明。',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: '一两句话说明完成了什么' },
          evidence: { type: 'string', description: '当前画面上能验证完成的结果文字' }
        },
        required: ['summary', 'evidence']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'computer_ask',
      description: '需要用户补充信息、确认未知内容或遇到敏感操作时，向用户提问并暂停任务、保留现场。',
      parameters: {
        type: 'object',
        properties: { question: { type: 'string', description: '要问用户的问题' } },
        required: ['question']
      }
    }
  }
]

function str(value) {
  return value == null ? '' : String(value)
}

function num(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function coords(raw, prefix = '') {
  const x = num(raw[`${prefix}x`])
  const y = num(raw[`${prefix}y`])
  if (x !== null && y !== null) return { x, y }
  return null
}

/** 规范动作；不合法时返回 error，调用方不执行任何键鼠操作。 */
export function normalizeCuaAction(input, options = {}) {
  let raw = input && typeof input === 'object' ? { ...input } : null
  if (!raw) return { ok: false, error: '动作必须是对象' }
  // 兼容模型常见的简写：{"click":{"ref":"e1"}} / {"type":{"text":"你好"}}。
  if (typeof raw.type !== 'string' && typeof raw.tool !== 'string' && typeof raw.action !== 'string') {
    const nested = Object.entries(raw).filter(([, value]) => value && typeof value === 'object' && !Array.isArray(value))
    if (nested.length === 1) {
      const [key, value] = nested[0]
      const actionType = key.toLowerCase()
      if (CUA_ACTION_TYPES.has(actionType)) raw = { ...value, type: actionType }
    }
  }
  let type = str(raw.type || raw.tool || raw.action).trim().toLowerCase()
  if (CUA_TOOL_TO_ACTION[type]) type = CUA_TOOL_TO_ACTION[type]
  if (type === 'computer_use') {
    const nested = raw.action && typeof raw.action === 'object' ? raw.action : raw.args
    if (nested && typeof nested === 'object') return normalizeCuaAction(nested)
  }
  if (!type) return { ok: false, error: '动作缺少 type' }

  if (type === 'batch') {
    if (options.allowBatch === false) return { ok: false, error: '批量里不能再嵌套批量' }
    const list = Array.isArray(raw.actions) ? raw.actions : null
    if (!list) return { ok: false, error: 'batch 需要 actions 数组' }
    if (list.length < 2 || list.length > MAX_BATCH_ACTIONS) {
      return { ok: false, error: `batch 需要 2–${MAX_BATCH_ACTIONS} 个动作` }
    }
    const actions = []
    for (const item of list) {
      const normalized = normalizeCuaAction(item, { allowBatch: false })
      if (!normalized.ok) return { ok: false, error: normalized.error }
      if (!BATCHABLE_ACTIONS.has(normalized.action.type)) {
        return {
          ok: false,
          error: `批量动作不支持 ${normalized.action.type}，启动/剪贴板/完成/提问请单独调用`
        }
      }
      actions.push(normalized.action)
    }
    return { ok: true, action: { type: 'batch', actions } }
  }

  if (type === 'click') {
    const ref = str(raw.ref).trim()
    const pos = coords(raw)
    if (!ref && !pos) return { ok: false, error: 'click 需要 ref 或 x/y 坐标' }
    const button = raw.button === 'right' ? 'right' : 'left'
    const times = Number(raw.times) === 2 ? 2 : 1
    return { ok: true, action: { type, ref: ref || undefined, ...(pos || {}), button, times } }
  }
  if (type === 'type') {
    const text = str(raw.text)
    if (!text) return { ok: false, error: 'type 需要非空 text' }
    if (text.length > 4000) return { ok: false, error: 'type 文字超过 4000 字' }
    return { ok: true, action: { type, text } }
  }
  if (type === 'key') {
    const keys = str(raw.keys).trim()
    if (!keys) return { ok: false, error: 'key 需要 keys' }
    if (keys.length > 80 || !/^[a-zA-Z0-9+\s]+$/.test(keys)) return { ok: false, error: `key 格式不支持：${keys.slice(0, 40)}` }
    return { ok: true, action: { type, keys: keys.replace(/\s+/g, '') } }
  }
  if (type === 'scroll') {
    const direction = raw.direction === 'up' || raw.up === true || raw.amount < 0 ? 'up' : 'down'
    const amount = Math.max(1, Math.min(20, Math.round(Math.abs(Number(raw.amount) || 3))))
    const pos = coords(raw)
    return { ok: true, action: { type, direction, amount, ref: str(raw.ref).trim() || undefined, ...(pos || {}) } }
  }
  if (type === 'drag') {
    const fromRef = str(raw.fromRef).trim()
    const toRef = str(raw.toRef).trim()
    const from = coords(raw, 'from')
    const to = coords(raw, 'to')
    if ((!fromRef && !from) || (!toRef && !to)) return { ok: false, error: 'drag 需要起止 ref 或 fromX/fromY、toX/toY' }
    const ms = Math.max(100, Math.min(5000, Math.round(Number(raw.ms) || 500)))
    return {
      ok: true,
      action: {
        type,
        fromRef: fromRef || undefined,
        toRef: toRef || undefined,
        ...(from ? { fromX: from.x, fromY: from.y } : {}),
        ...(to ? { toX: to.x, toY: to.y } : {}),
        ms
      }
    }
  }
  if (type === 'move') {
    const ref = str(raw.ref).trim()
    const pos = coords(raw)
    if (!ref && !pos) return { ok: false, error: 'move 需要 ref 或 x/y 坐标' }
    return { ok: true, action: { type, ref: ref || undefined, ...(pos || {}) } }
  }
  if (type === 'wait') {
    const ms = Math.max(100, Math.min(15000, Math.round(Number(raw.ms) || 500)))
    return { ok: true, action: { type, ms } }
  }
  if (type === 'look') {
    return { ok: true, action: { type } }
  }
  if (type === 'launch') {
    const app = str(raw.app || raw.target || raw.id).trim()
    if (!app) return { ok: false, error: 'launch 需要 app（应用名或实体 id）' }
    if (app.length > 120) return { ok: false, error: 'launch 应用名过长' }
    return { ok: true, action: { type, app } }
  }
  if (type === 'clipboard') {
    const action = raw.action === 'set' ? 'set' : 'get'
    if (action === 'set' && !str(raw.text)) return { ok: false, error: 'clipboard set 需要 text' }
    return { ok: true, action: { type, action, ...(action === 'set' ? { text: str(raw.text) } : {}) } }
  }
  if (type === 'done') {
    const summary = str(raw.summary || raw.text).trim()
    const evidence = str(raw.evidence).trim()
    if (!summary) return { ok: false, error: 'done 需要 summary' }
    if (!evidence) return { ok: false, error: 'done 需要当前画面可见的 evidence，不能只说完成' }
    return { ok: true, action: { type, summary, evidence } }
  }
  if (type === 'ask') {
    const question = str(raw.question).trim()
    if (!question) return { ok: false, error: 'ask 需要 question' }
    return { ok: true, action: { type, question } }
  }
  return { ok: false, error: `未知动作：${type}` }
}

function extractJsonObject(text) {
  const raw = String(text || '').trim()
  if (!raw) return ''
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : raw
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return ''
  return candidate.slice(start, end + 1)
}

/** 原生工具调用优先；没有时解析正文 JSON。 */
export function parseCuaModelResponse(response) {
  const calls = Array.isArray(response?.toolCalls) ? response.toolCalls.filter((x) => x && x.name) : []
  if (calls.length > 1) return { ok: false, error: '一轮只能执行一个动作，模型返回了多个工具调用' }
  if (calls.length === 1) {
    const call = calls[0]
    let args = null
    try {
      args = call.argsText != null ? JSON.parse(String(call.argsText || '{}')) : call.args || {}
    } catch {
      return { ok: false, error: `工具参数不是合法 JSON：${String(call.argsText || '').slice(0, 120)}` }
    }
    const normalized = normalizeCuaAction({ ...(args && typeof args === 'object' ? args : {}), tool: call.name })
    if (!normalized.ok) return { ok: false, error: normalized.error }
    if (normalized.action.type === 'batch') {
      return {
        ok: true,
        actions: normalized.action.actions,
        action: normalized.action.actions[0],
        source: 'native',
        toolName: call.name
      }
    }
    return { ok: true, actions: [normalized.action], action: normalized.action, source: 'native', toolName: call.name }
  }
  const json = extractJsonObject(response?.content)
  if (json) {
    try {
      const parsed = JSON.parse(json)
      const normalized = Array.isArray(parsed)
        ? normalizeCuaAction({ type: 'batch', actions: parsed })
        : normalizeCuaAction(parsed)
      if (normalized.ok) {
        if (normalized.action.type === 'batch') {
          return {
            ok: true,
            actions: normalized.action.actions,
            action: normalized.action.actions[0],
            source: 'json'
          }
        }
        return { ok: true, actions: [normalized.action], action: normalized.action, source: 'json' }
      }
      return { ok: false, error: normalized.error }
    } catch {}
  }
  return { ok: false, error: '模型没有返回可执行的 computer use 动作' }
}
