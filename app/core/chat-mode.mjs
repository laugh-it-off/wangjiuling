/**
 * 3B 后续：Agent 内核的 chat mode。
 * 复用同一套执行循环；聊天只挂载只读工具，默认 3 轮工具调用、最多 6 次工具调用，
 * 第 4 次调用强制不带工具收尾。
 */
import { createAgentKernel } from './agent-kernel.mjs'

export async function runChatMode({
  messages = [],
  tools = [],
  callModel,
  executeTool,
  maxToolRounds = 3,
  maxToolCalls = 6,
  maxToolResultChars = 16000,
  log = () => {},
  signal = null
} = {}) {
  if (typeof callModel !== 'function') throw new Error('chat mode requires callModel')
  if (typeof executeTool !== 'function') throw new Error('chat mode requires executeTool')

  let round = 0
  let issuedToolCalls = 0
  let lastModelResult = null

  const kernelCallModel = async (transcript, options) => {
    const currentRound = ++round
    const allowTools = currentRound <= maxToolRounds && issuedToolCalls < maxToolCalls
    const { tools: _tools, toolChoice: _toolChoice, ...withoutTools } = options || {}
    const requestOpts = allowTools ? { ...options } : withoutTools
    const raw = await callModel(transcript, requestOpts, {
      round: currentRound,
      toolsAllowed: allowTools,
      toolCallsUsed: issuedToolCalls
    })
    lastModelResult = raw || null
    if (!raw || raw.offline) {
      return { ...(raw || {}), offline: false, toolCalls: [] }
    }
    let calls = Array.isArray(raw.toolCalls) ? raw.toolCalls : []
    if (!allowTools) {
      calls = []
    } else {
      const remaining = Math.max(0, maxToolCalls - issuedToolCalls)
      if (calls.length > remaining) calls = calls.slice(0, remaining)
    }
    issuedToolCalls += calls.length
    return { ...raw, offline: false, toolCalls: calls }
  }

  const kernel = createAgentKernel({
    messages,
    tools,
    finishTool: null,
    callModel: kernelCallModel,
    executeTool,
    maxModelCalls: maxToolRounds + 1,
    maxToolCalls: maxToolCalls + 1,
    maxDurationMs: 0,
    maxToolResultChars,
    log,
    signal
  })
  const result = await kernel.run()
  return {
    ...result,
    chatMode: true,
    lastModelResult,
    rounds: round,
    toolCallsIssued: issuedToolCalls
  }
}
