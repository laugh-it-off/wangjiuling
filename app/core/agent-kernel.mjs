/**
 * 受控 Agent 任务内核：只负责执行循环、工具调用历史和停止/预算。
 * 具体工具、权限、知识、人格和模型路由由外部注入；内核不拥有它们。
 */

export const AGENT_FINISH_TOOL = {
  name: 'agent_finish',
  label: '声明完成',
  description:
    '声明当前任务已经实际完成。只有在用户目标已经达成、必要动作已完成且结果可核验时调用；一次只调用这个工具。summary 用简体中文简短说明已经核验的结果。',
  parameters: {
    type: 'object',
    properties: {
      summary: {
        type: 'string',
        description: '简短说明已经核验的完成结果。'
      }
    },
    required: ['summary'],
    additionalProperties: false
  }
}

export const AGENT_ASK_USER_TOOL = {
  name: 'ask_user',
  label: '询问用户',
  description:
    '向用户提问并等待回答。需要用户补充信息、确认选择，或让你继续等待时调用；一次只问一个清晰的问题。用户只是说稍等、再想想、还没想好时，可以再次调用它说明你在等。',
  parameters: {
    type: 'object',
    properties: {
      question: {
        type: 'string',
        description: '展示给用户的问题或等待提示。'
      }
    },
    required: ['question'],
    additionalProperties: false
  }
}

/** 无工具调用的纯文本是否是在向用户提问。 */
export function looksLikeUserQuestion(text) {
  const t = String(text || '').trim()
  if (!t) return false
  if (/[?？]/.test(t)) return true
  if (/(?:请告诉我|说给我听|你想|你要我|需要我|请问|请说)/.test(t)) return true
  if (/(?:什么|啥|哪里|哪儿|哪个|哪些|怎么|怎样|如何|为什么|为何|谁|是否|要不要|能不能|可不可以|多少)\s*[。！!…]?$/.test(t)) {
    return true
  }
  // 口语里常把问句放在前半句，后面接解释或补充；按分句判断，避免只看整段结尾。
  const clauses = t
    .split(/[，,。！!？?；;\n]+/)
    .map((x) => x.trim())
    .filter(Boolean)
  for (const clause of clauses) {
    if (
      /(?:吗|呢|嘛|么|呀|啊)\s*$/.test(clause) &&
      /(?:什么|啥|哪里|哪儿|哪个|哪些|怎么|怎样|如何|为什么|为何|谁|是否|要不要|能不能|可不可以|多少)/.test(
        clause
      )
    ) {
      return true
    }
  }
  return (
    /(?:吗|呢|嘛|么|呀|啊)\s*[。！!…]?$/.test(t) &&
    /(?:什么|啥|哪里|哪儿|哪个|哪些|怎么|怎样|如何|为什么|为何|谁|是否|要不要|能不能|可不可以|多少)/.test(t)
  )
}

/** 无工具调用的纯文本是否明确表示任务无法完成。 */
export function looksLikeAgentFailure(text) {
  const t = String(text || '').trim()
  if (!t) return false
  return /(?:无法(?:完成|继续|确认|保证|处理|读取|打开|写入|保存|访问|操作|执行|输入|发送|找到)|不能(?:完成|继续|确认|保证|处理|读取|打开|写入|保存|访问|操作|执行|输入|发送|找到)|做不到|未能(?:完成|读取|打开|写入|访问|处理)|未完成|没有完成|任务失败|操作失败|读取失败|写入失败|执行失败|找不到(?:文件|路径|目录|目标窗口|目标应用)|缺少(?:必要|所需)?(?:权限|参数|条件)|没有权限|无权限|受阻|打不开|超时)/.test(
    t
  )
}

const DEFAULT_MAX_MODEL_CALLS = 50
const DEFAULT_MAX_TOOL_CALLS = 30
const DEFAULT_MAX_DURATION_MS = 5 * 60 * 1000
const DEFAULT_MAX_TOOL_RESULT_CHARS = 16000

function toModelTool(tool) {
  if (!tool) return null
  if (tool.type === 'function' && tool.function && tool.function.name) {
    return {
      name: String(tool.function.name).trim(),
      schema: {
        type: 'function',
        function: {
          name: String(tool.function.name).trim(),
          description: String(tool.function.description || ''),
          parameters: tool.function.parameters || { type: 'object', properties: {} }
        }
      }
    }
  }
  const name = String(tool.name || '').trim()
  if (!name) return null
  return {
    name,
    schema: {
      type: 'function',
      function: {
        name,
        description: String(tool.description || tool.label || name),
        parameters: tool.parameters || { type: 'object', properties: {} }
      }
    }
  }
}

function addTool(list, seen, tool) {
  const normalized = toModelTool(tool)
  if (!normalized || !normalized.name || seen.has(normalized.name)) return
  seen.add(normalized.name)
  list.push(normalized)
}

function normalizeToolCalls(rawCalls, round, now) {
  const calls = Array.isArray(rawCalls) ? rawCalls : []
  const out = []
  for (let index = 0; index < calls.length; index++) {
    const call = calls[index]
    if (!call || typeof call !== 'object') continue
    const fn = call.function && typeof call.function === 'object' ? call.function : null
    const name = String(call.name ?? fn?.name ?? '').trim()
    if (!name) continue
    const rawArgs =
      call.argsText != null ? call.argsText : fn?.arguments != null ? fn.arguments : call.args != null ? call.args : '{}'
    const argsText = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {})
    out.push({
      id: String(call.id || `call_${round}_${index}_${now()}`),
      name,
      argsText
    })
  }
  return out
}

function parseArgs(call) {
  try {
    const value = JSON.parse(String(call.argsText || '{}'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: '参数必须是 JSON 对象' }
    }
    return { ok: true, args: value }
  } catch {
    return { ok: false, error: '参数不是合法 JSON' }
  }
}

function clipToolResult(text, maxChars, truncated) {
  if (!truncated || maxChars <= 0 || text.length <= maxChars) return text
  const marker = '…[工具结果已截断]'
  return text.slice(0, Math.max(0, maxChars - marker.length)) + marker
}

function toolResultContent(result, maxChars) {
  if (typeof result === 'string') return clipToolResult(result, maxChars, true)
  const ok = result?.ok !== false
  if (ok) {
    if (typeof result?.content === 'string') return clipToolResult(result.content, maxChars, true)
    if (typeof result?.text === 'string') return clipToolResult(result.text, maxChars, true)
    return '工具已完成，但没有返回文本结果。'
  }
  const error = String(result?.error || '未知错误')
  return `工具失败：${error}`
}

function finishText(result, name = 'agent_finish') {
  if (typeof result === 'string') return result
  if (result && typeof result === 'object') {
    if (typeof result.content === 'string') return result.content
    if (typeof result.text === 'string') return result.text
    if (typeof result.error === 'string' && result.error) return `完成校验未通过：${result.error}`
  }
  return `${name} 完成校验未通过`
}

/**
 * @param {object} options
 * @param {Array} [options.messages] 初始消息（system/user 等）。
 * @param {string} [options.userMessage] 可选的当前用户任务，会追加到消息末尾。
 * @param {Array} [options.tools] 工具描述（name/description/parameters）；也接受原生 function 工具。
 * @param {object|null} [options.finishTool] 完成声明工具；默认 agent_finish，传 null 关闭。
 * @param {object|null} [options.askTool] 询问用户工具；默认 ask_user，只有提供 askUser 时挂载。
 * @param {Function} options.callModel (messages, options) => model result.
 * @param {Function} options.executeTool (name, args, context) => tool result.
 * @param {Function} [options.verifyFinish] async ({summary, args, transcript, steps, trace, usage}) => {ok, error?}.
 * @param {Function} [options.askUser] async (question) => answer; 用于主循环直接向用户提问并等待回答。
 * @param {boolean} [options.acceptPlainTextFinish] 工具已成功执行后，模型直接给出非提问、非失败说明的纯文本时，按完成处理并仍走 verifyFinish（默认 true）。
 * @param {Function} [options.shouldStop] 同步停止判断。
 * @param {Function} [options.waitIfPaused] 每步前的暂停等待。
 * @param {Function} [options.log] 诊断日志。
 * @param {Array<string>} [options.exclusiveTools] 必须单独调用的工具名。
 * @param {object} [options.modelOptions] 传给 callModel 的附加选项。
 * @param {number} [options.maxModelCalls]
 * @param {number} [options.maxToolCalls]
 * @param {number} [options.maxDurationMs]
 * @param {number} [options.maxToolResultChars]
 * @param {AbortSignal} [options.signal]
 * @param {Function} [options.now]
 */
export function createAgentKernel(options = {}) {
  const {
    messages = [],
    userMessage,
    tools = [],
    finishTool = AGENT_FINISH_TOOL,
    askTool = AGENT_ASK_USER_TOOL,
    callModel,
    executeTool,
    verifyFinish = null,
    askUser = null,
    acceptPlainTextFinish = true,
    shouldStop = () => false,
    waitIfPaused = async () => {},
    log = () => {},
    exclusiveTools = [],
    modelOptions = {},
    maxModelCalls = DEFAULT_MAX_MODEL_CALLS,
    maxToolCalls = DEFAULT_MAX_TOOL_CALLS,
    maxDurationMs = DEFAULT_MAX_DURATION_MS,
    maxToolResultChars = DEFAULT_MAX_TOOL_RESULT_CHARS,
    signal = null,
    now = () => Date.now()
  } = options

  if (typeof callModel !== 'function') throw new Error('agent kernel requires callModel')
  if (typeof executeTool !== 'function') throw new Error('agent kernel requires executeTool')

  const exclusive = new Set((exclusiveTools || []).map((x) => String(x || '').trim()).filter(Boolean))
  const modelToolList = []
  const seenTools = new Set()
  for (const tool of tools || []) addTool(modelToolList, seenTools, tool)
  const finishNormalized = finishTool ? toModelTool(finishTool) : null
  const finishName = finishNormalized?.name || ''
  if (finishNormalized) addTool(modelToolList, seenTools, finishNormalized.schema)
  const askNormalized =
    typeof askUser === 'function' && askTool ? toModelTool(askTool) : null
  const askName = askNormalized?.name || ''
  if (askNormalized) addTool(modelToolList, seenTools, askNormalized.schema)
  const modelTools = modelToolList.map((x) => x.schema)
  if (askName) exclusive.add(askName)

  const transcript = Array.isArray(messages) ? messages.map((m) => ({ ...m })) : []
  if (userMessage != null && String(userMessage).trim()) {
    transcript.push({ role: 'user', content: String(userMessage) })
  }

  const startedAt = now()
  let modelCallCount = 0
  let toolCallCount = 0
  let usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  const trace = []
  const steps = []
  let finishAttempts = 0

  function isStopped() {
    return !!signal?.aborted || !!shouldStop()
  }

  function budgetExceeded() {
    if (modelCallCount >= maxModelCalls) return '模型调用预算用尽'
    if (toolCallCount >= maxToolCalls) return '工具调用预算用尽'
    if (maxDurationMs > 0 && now() - startedAt >= maxDurationMs) return '时间预算用尽'
    return ''
  }

  function makeResult(status, extra = {}) {
    return {
      ok: status === 'completed',
      status,
      error: extra.error || '',
      finalMessage: extra.finalMessage || '',
      finishSummary: extra.finishSummary || '',
      finishVerified: !!extra.finishVerified,
      messages: transcript,
      steps,
      trace,
      usage,
      modelCalls: modelCallCount,
      toolCalls: toolCallCount,
      elapsedMs: now() - startedAt,
      ...extra
    }
  }

  function addUsage(res) {
    const u = res?.usage
    if (!u || typeof u !== 'object') return
    for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
      const n = Number(u[key])
      if (Number.isFinite(n) && n > 0) usage[key] += n
    }
  }

  async function verifyFinishCall({ summary, args, call }) {
    finishAttempts += 1
    if (finishAttempts > 3) {
      return { ok: false, error: '完成验证连续失败次数过多' }
    }
    if (typeof verifyFinish !== 'function') return { ok: true }
    try {
      const result = await verifyFinish({
        summary,
        args,
        transcript: transcript.map((m) => ({ ...m })),
        steps,
        trace,
        usage
      })
      if (result === true || result?.ok === true) return { ok: true }
      return {
        ok: false,
        error: String(result?.error || result?.reason || '完成校验未通过')
      }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  }

  async function run() {
    log(`agent kernel start: modelCalls<=${maxModelCalls} toolCalls<=${maxToolCalls}`)
    while (true) {
      if (isStopped()) return makeResult('stopped', { error: '已停止任务' })
      const budgetError = budgetExceeded()
      if (budgetError) return makeResult('budget', { error: budgetError })
      try {
        await waitIfPaused()
      } catch {}
      if (isStopped()) return makeResult('stopped', { error: '已停止任务' })

      const round = modelCallCount + 1
      let res
      try {
        res = await callModel(transcript, {
          ...modelOptions,
          ...(signal ? { signal } : {}),
          ...(modelTools.length ? { tools: modelTools, toolChoice: modelOptions.toolChoice || 'auto' } : {})
        })
      } catch (e) {
        if (signal?.aborted || shouldStop()) return makeResult('stopped', { error: '已停止任务' })
        log('agent kernel model exception: ' + (e && e.message ? e.message : String(e)))
        return makeResult('failed', { error: e && e.message ? e.message : String(e) })
      }
      if (signal?.aborted || shouldStop()) return makeResult('stopped', { error: '已停止任务' })
      if (!res || res.offline) {
        return makeResult('failed', { error: '模型不可用或返回离线结果' })
      }
      modelCallCount += 1
      addUsage(res)
      trace.push({
        type: 'model',
        round,
        content: String(res.content || ''),
        toolCalls: Array.isArray(res.toolCalls) ? res.toolCalls.length : 0,
        modelId: res.modelId || '',
        model: res.model || '',
        latencyMs: res.latencyMs ?? null,
        usage: res.usage || null
      })

      const rawCalls = Array.isArray(res.toolCalls) ? res.toolCalls : []
      const normalized = normalizeToolCalls(rawCalls, round, now)
      const content = String(res.content || '')

      if (!normalized.length) {
        if (finishName && typeof askUser === 'function' && looksLikeUserQuestion(content)) {
          const question = content.trim()
          trace.push({ type: 'question', round, content: question })
          transcript.push({ role: 'assistant', content })
          let answer = null
          try {
            answer = await askUser(question)
          } catch (e) {
            return makeResult('failed', {
              error: '询问用户失败：' + (e && e.message ? e.message : String(e)),
              finalMessage: content
            })
          }
          if (isStopped()) return makeResult('stopped', { error: '已停止任务' })
          const answerText = String(answer == null ? '' : answer).trim()
          if (!answerText) {
            return makeResult('failed', {
              error: '用户没有回答问题',
              finalMessage: content
            })
          }
          trace.push({ type: 'question-answer', round, content: answerText })
          transcript.push({ role: 'user', content: answerText })
          continue
        }
        if (finishName) {
          const finalText = content.trim()
          const lastStep = steps[steps.length - 1]
          if (
            acceptPlainTextFinish &&
            finalText &&
            lastStep &&
            lastStep.ok === true &&
            !looksLikeAgentFailure(finalText)
          ) {
            const verified = await verifyFinishCall({
              summary: finalText,
              args: { summary: finalText },
              call: null
            })
            if (verified.ok) {
              transcript.push({ role: 'assistant', content })
              trace.push({
                type: 'finish',
                round,
                ok: true,
                summary: finalText,
                viaText: true
              })
              return makeResult('completed', {
                finalMessage: finalText,
                finishSummary: finalText,
                finishVerified: true,
                finishViaText: true
              })
            }
            return makeResult('failed', {
              error: `完成校验未通过：${verified.error}`,
              finalMessage: content
            })
          }
          return makeResult('failed', {
            error: `模型没有调用工具，也没有调用完成声明 ${finishName}`,
            finalMessage: content
          })
        }
        return makeResult('completed', {
          finalMessage: content,
          finishSummary: content
        })
      }

      if (normalized.some((c) => !c.name)) {
        return makeResult('failed', { error: '模型返回了缺少工具名的调用', finalMessage: content })
      }
      const finishCall = finishName ? normalized.find((c) => c.name === finishName) : null
      if (finishCall && normalized.length > 1) {
        return makeResult('failed', {
          error: `${finishName} 必须单独调用，不能和其他工具同一轮调用`,
          finalMessage: content
        })
      }
      for (const call of normalized) {
        if (exclusive.has(call.name) && normalized.length > 1) {
          return makeResult('failed', {
            error: `${call.name} 必须单独调用，不能和其他工具同一轮调用`,
            finalMessage: content
          })
        }
      }

      transcript.push({
        role: 'assistant',
        content,
        toolCalls: normalized
      })

      for (const call of normalized) {
        if (isStopped()) return makeResult('stopped', { error: '已停止任务' })
        if (call.name === finishName) {
          const parsed = parseArgs(call)
          if (!parsed.ok) {
            trace.push({
              type: 'finish',
              round,
              callId: call.id,
              ok: false,
              error: parsed.error
            })
            transcript.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: `完成声明参数无效：${parsed.error}。请修正后重试。`
            })
            continue
          }
          const summary = String(parsed.args.summary || '').trim()
          if (!summary) {
            trace.push({
              type: 'finish',
              round,
              callId: call.id,
              ok: false,
              error: '缺少 summary'
            })
            transcript.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: '完成声明缺少 summary，请补充已经核验的结果。'
            })
            continue
          }
          const verified = await verifyFinishCall({ summary, args: parsed.args, call })
          if (!verified.ok) {
            trace.push({
              type: 'finish',
              round,
              callId: call.id,
              ok: false,
              error: verified.error
            })
            transcript.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: `完成校验未通过：${verified.error}。请继续用工具完成；确实无法完成时直接说明原因，不要假报完成。`
            })
            continue
          }
          trace.push({
            type: 'finish',
            round,
            callId: call.id,
            ok: true,
            summary
          })
          transcript.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: `完成已确认：${summary}`
          })
          return makeResult('completed', {
            finalMessage: summary,
            finishSummary: summary,
            finishVerified: true
          })
        }

        if (call.name === askName) {
          const parsed = parseArgs(call)
          if (!parsed.ok) {
            trace.push({
              type: 'question',
              round,
              callId: call.id,
              ok: false,
              error: parsed.error
            })
            transcript.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: `询问参数无效：${parsed.error}。请修正后重试。`
            })
            continue
          }
          const question = String(parsed.args.question || '').trim().slice(0, 2000)
          if (!question) {
            trace.push({
              type: 'question',
              round,
              callId: call.id,
              ok: false,
              error: '缺少 question'
            })
            transcript.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: '询问用户缺少 question，请补充要展示给用户的问题。'
            })
            continue
          }
          trace.push({ type: 'question', round, callId: call.id, content: question })
          let answer = null
          try {
            answer = await askUser(question)
          } catch (e) {
            return makeResult('failed', {
              error: '询问用户失败：' + (e && e.message ? e.message : String(e)),
              finalMessage: question
            })
          }
          if (isStopped()) return makeResult('stopped', { error: '已停止任务' })
          const answerText = String(answer == null ? '' : answer).trim()
          if (!answerText) {
            return makeResult('failed', {
              error: '用户没有回答问题',
              finalMessage: question
            })
          }
          trace.push({ type: 'question-answer', round, content: answerText })
          transcript.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: `用户回答：${answerText}`
          })
          continue
        }

        if (toolCallCount >= maxToolCalls) {
          return makeResult('budget', { error: '工具调用预算用尽' })
        }
        try {
          await waitIfPaused()
        } catch {}
        if (isStopped()) return makeResult('stopped', { error: '已停止任务' })
        const parsed = parseArgs(call)
        let result
        if (!parsed.ok) {
          result = { ok: false, error: `工具参数无效：${parsed.error}` }
        } else {
          try {
            result = await executeTool(call.name, parsed.args, {
              callId: call.id,
              round,
              signal,
              transcript: transcript.map((m) => ({ ...m })),
              trace
            })
          } catch (e) {
            result = { ok: false, error: e && e.message ? e.message : String(e) }
          }
        }
        toolCallCount += 1
        const ok = !result || result.ok !== false
        const resultText = toolResultContent(result, maxToolResultChars)
        const step = {
          type: 'tool',
          round,
          callId: call.id,
          name: call.name,
          args: parsed.ok ? parsed.args : null,
          ok,
          fatal: result?.fatal === true,
          content: resultText,
          error: ok ? '' : String(result?.error || '未知错误')
        }
        steps.push(step)
        trace.push(step)
        transcript.push({
          role: 'tool',
          toolCallId: call.id,
          name: call.name,
          content: resultText
        })
        if (isStopped()) return makeResult('stopped', { error: '已停止任务' })
        if (result?.fatal === true) {
          return makeResult('failed', {
            error: String(result.error || `${call.name} 无法继续执行`)
          })
        }
      }
    }
  }

  return { run }
}
