import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  responses: [] as Array<{ toolCalls?: unknown[]; content?: string }>,
  modelRequests: [] as Array<[any[], any]>,
  confirmRequests: [] as any[],
  modelEnabled: true,
  cancelNextPermission: false,
  taskConfirms: 0,
  taskMessages: [] as Array<{ content: string; meta: string }>,
  spoken: [] as string[]
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: () => {},
    on: () => {},
    removeHandler: () => {}
  }
}))

vi.mock('../app/core/input-watch.mjs', () => ({
  createInputWatcher: () => ({ start: () => {}, stop: () => {}, isRunning: () => false })
}))

vi.mock('../dist/hands/helper.js', () => ({
  Helper: class {
    async foreground() {
      return { hwnd: 0, title: '', process: '' }
    }
    async windows() {
      return []
    }
    async stop() {}
  }
}))

vi.mock('../dist/knowledge/index.js', () => ({
  Knowledge: class {
    async init() {}
    list() {
      return []
    }
  }
}))

function toolCall(name: string, args: object) {
  return { name, argsText: JSON.stringify(args) }
}

let tempDir = ''
let cleanupEnv = ''
let taskCtl: any
let configFile = ''
let permissionStore: any = null

beforeAll(async () => {
  tempDir = path.join(process.cwd(), '.tmp', `test-task-agent-${process.pid}-${Date.now()}`)
  fs.mkdirSync(tempDir, { recursive: true })
  configFile = path.join(tempDir, 'config.json')
  fs.writeFileSync(configFile, JSON.stringify({ taskEngine: 'agent' }), 'utf8')
  cleanupEnv = process.env.WANGJIULING_DATA_DIR || ''
  process.env.WANGJIULING_DATA_DIR = tempDir
  const permission = await import('../app/stores/permission.mjs')
  permissionStore = permission
  permission.setMasterEnabled(true)
  permission.setAllowAllYellow(false)
  const { initTaskIpc } = await import('../app/features/task-ipc.mjs')

  const chat = {
    getModelEnabled: () => mock.modelEnabled,
    hasRunnableModel: () => true,
    getWebRuntime: async () => ({}),
    resultModelLabel: () => '测试模型',
    callModel: async (...args: [any[], any]) => {
      mock.modelRequests.push(args)
      const r = mock.responses.shift() || { content: '' }
      return {
        ok: true,
        offline: false,
        content: r.content || '',
        toolCalls: r.toolCalls || [],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        modelId: 'mock',
        model: 'mock',
        name: 'mock',
        maxTokens: 8192,
        latencyMs: 1,
        attempts: [{ id: 'mock', name: 'mock', ok: true }]
      }
    }
  }
  const bubbleCtl = {
    showConfirm(request: any, cb: (d: string) => void) {
      if (request?.compact) return true
      mock.taskConfirms += 1
      mock.confirmRequests.push(request)
      const decision = mock.cancelNextPermission ? 'cancel' : request?.options?.[0]?.id || 'once'
      setTimeout(() => cb(decision), 0)
      return true
    },
    hideConfirm: () => true,
    isConfirmPoint: () => false,
    showBubble: () => {}
  }
  const knowledgeBase = {
    isReady: () => true,
    async search() {
      return { results: [], folders: [], query: '' }
    },
    getDocument() {
      return { versions: [] }
    }
  }
  taskCtl = initTaskIpc({
    log: () => {},
    chat,
    knowledgeBase,
    personaPrompt: () => '你是测试桌宠小肥鱼，说话简短。',
    addTaskMessage: (content: string, meta: string) => {
      const id = mock.taskMessages.length + 1
      mock.taskMessages.push({ content, meta })
      return { ok: true, id, content, meta }
    },
    speakText: (text: string) => mock.spoken.push(text),
    bubbleCtl,
    consoleCtl: { getConsoleWin: () => null },
    stopSpeaking: () => {},
    recordingCtl: null
  })
})

beforeEach(() => {
  mock.responses = []
  mock.modelRequests = []
  mock.confirmRequests.length = 0
  mock.modelEnabled = true
  mock.cancelNextPermission = false
  mock.taskMessages = []
  mock.spoken = []
  permissionStore?.clearSession?.()
  permissionStore?.setMasterEnabled?.(true)
})

async function waitForPendingQuestion(timeoutMs = 3000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const pending = taskCtl?.getPendingQuestion?.()
    if (pending) return pending
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('timed out waiting for main-agent question')
}

afterAll(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true })
  } catch {}
  if (cleanupEnv) process.env.WANGJIULING_DATA_DIR = cleanupEnv
  else delete process.env.WANGJIULING_DATA_DIR
})

function latestTaskDir() {
  const runsDir = path.join(tempDir, 'runs')
  const dirs = fs
    .readdirSync(runsDir)
    .filter((x) => x.startsWith('task-'))
    .map((x) => ({ x, t: fs.statSync(path.join(runsDir, x)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
  return path.join(runsDir, dirs[0].x)
}

describe('task IPC agent kernel (direct tools)', () => {
  it('runs a direct tool task through the agent kernel and records it safely', async () => {
    const inputFile = path.join(tempDir, 'input.txt')
    const marker = 'AGENT_FILE_CONTENT_MARKER_7741'
    fs.writeFileSync(inputFile, marker, 'utf8')
    mock.responses = [
      { toolCalls: [toolCall('file_read', { path: inputFile })] },
      { toolCalls: [toolCall('agent_finish', { summary: '文件已读取并核对' })] }
    ]
    const result = await taskCtl.runTask(`读取 ${inputFile}`)
    expect(result.ok).toBe(true)
    expect(result.mode).toBe('agent')
    expect(result.engine).toBe('agent')
    expect(result.skillResults).toHaveLength(1)
    expect(result.skillResults[0]).toMatchObject({ tool: 'file_read', ok: true })
    expect(result.skillResults[0].replyDetail).toBe(marker)
    expect(JSON.stringify(result)).not.toContain(marker)
    expect(mock.modelRequests).toHaveLength(2)

    const firstMessages = mock.modelRequests[0][0]
    const firstOptions = mock.modelRequests[0][1]
    expect(String(firstMessages[0].content)).toContain('受控任务 Agent')
    expect(String(firstMessages[0].content)).toContain('agent_finish')
    expect(firstMessages[1]).toEqual({ role: 'user', content: `读取 ${inputFile}` })
    const toolNames = (firstOptions.tools || []).map((x: any) => x.function?.name)
    expect(toolNames).toContain('file_read')
    expect(toolNames).toContain('agent_finish')
    expect(toolNames).toContain('knowledge_search')
    expect(toolNames).toContain('knowledge_read')
    expect(toolNames).toContain('computer_use')
    expect(firstOptions.noReasoning).toBe(true)
    expect(firstOptions.temperature).toBe(0.1)

    const taskDir = latestTaskDir()
    const task = JSON.parse(fs.readFileSync(path.join(taskDir, 'task.json'), 'utf8'))
    expect(task.mode).toBe('agent')
    expect(task.engine).toBe('agent')
    expect(task.route).toBe('direct')
    expect(task.ok).toBe(true)
    expect(task.plan.map((x: any) => x.tool)).toEqual(['file_read'])
    expect(task.planning.engine).toBe('agent')
    expect(task.planning.debug.calls).toHaveLength(2)
    expect(task.planning.agent.modelCalls).toBe(2)
    expect(task.planning.agent.toolCalls).toBe(1)
    expect(task.planning.agent.finishVerified).toBe(true)
    const raw = fs.readFileSync(path.join(taskDir, 'task.json'), 'utf8')
    expect(raw).not.toContain(marker)
    expect(
      task.planning.debug.calls[1].messages.some(
        (m: any) => m.role === 'tool' && m.name === 'file_read' && m.content.includes('文件正文不写入运行记录')
      )
    ).toBe(true)
  })

  it('accepts a plain-text final answer after a successful direct tool', async () => {
    const inputFile = path.join(tempDir, 'plain-answer.txt')
    fs.writeFileSync(inputFile, '第一行：甲\n第二行：乙', 'utf8')
    mock.responses = [
      { toolCalls: [toolCall('file_read', { path: inputFile })] },
      { content: '前两行是：\n第一行：甲\n第二行：乙' }
    ]
    const result = await taskCtl.runTask(`读取 ${inputFile}，只告诉我前两行`)
    expect(result.ok).toBe(true)
    expect(result.finalMessage).toContain('第一行：甲')
    expect(mock.modelRequests).toHaveLength(2)
    const task = JSON.parse(fs.readFileSync(path.join(latestTaskDir(), 'task.json'), 'utf8'))
    expect(task.planning.agent.finishVerified).toBe(true)
    expect(task.planning.agent.finishViaText).toBe(true)
    expect(task.planning.agent.modelCalls).toBe(2)
  })

  it('still sends direct tool calls through the permission prompt', async () => {
    const outputFile = path.join(tempDir, 'output.txt')
    mock.responses = [
      { toolCalls: [toolCall('file_write', { path: outputFile, content: '写入内容' })] },
      { toolCalls: [toolCall('agent_finish', { summary: '文件已写入' })] }
    ]
    const result = await taskCtl.runTask(`把文字写入新文件 ${outputFile}：写入内容`)
    expect(result.ok).toBe(true)
    expect(result.mode).toBe('agent')
    expect(mock.confirmRequests.length).toBeGreaterThanOrEqual(1)
    expect(fs.readFileSync(outputFile, 'utf8')).toBe('写入内容')
    const task = JSON.parse(
      fs.readFileSync(path.join(latestTaskDir(), 'task.json'), 'utf8')
    )
    expect(task.permissions.length).toBeGreaterThanOrEqual(1)
  })

  it('does not accept agent_finish after a failed tool as success', async () => {
    const missingFile = path.join(tempDir, 'missing.txt')
    mock.responses = [
      { toolCalls: [toolCall('file_read', { path: missingFile })] },
      { toolCalls: [toolCall('agent_finish', { summary: '完成' })] },
      { content: '文件不存在，无法完成' }
    ]
    const result = await taskCtl.runTask(`读取 ${missingFile}`)
    expect(result.ok).toBe(false)
    expect(result.error).toBeTruthy()
    expect(result.skillResults[0]).toMatchObject({ tool: 'file_read', ok: false })
    expect(mock.modelRequests).toHaveLength(3)
  })

  it('stops when the user denies a direct-tool permission request', async () => {
    const outputFile = path.join(tempDir, 'denied.txt')
    mock.cancelNextPermission = true
    mock.responses = [
      { toolCalls: [toolCall('file_write', { path: outputFile, content: '不会写入' })] }
    ]
    const result = await taskCtl.runTask(`把文字写入新文件 ${outputFile}：不会写入`)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('用户取消')
    expect(fs.existsSync(outputFile)).toBe(false)
    expect(mock.modelRequests).toHaveLength(1)
  })

  it('omits computer_use when the master switch is off but still runs direct tools', async () => {
    permissionStore.setMasterEnabled(false)
    try {
      const inputFile = path.join(tempDir, 'direct-master-off.txt')
      fs.writeFileSync(inputFile, '直接工具仍可用', 'utf8')
      mock.responses = [
        { toolCalls: [toolCall('file_read', { path: inputFile })] },
        { toolCalls: [toolCall('agent_finish', { summary: '已完成读取' })] }
      ]
      const result = await taskCtl.runTask(`读取 ${inputFile}`)
      expect(result.ok).toBe(true)
      expect(result.mode).toBe('agent')
      const toolNames = (mock.modelRequests[0][1].tools || []).map((x: any) => x.function?.name)
      expect(toolNames).not.toContain('computer_use')
      expect(toolNames).toContain('file_read')
      expect(toolNames).toContain('agent_finish')
    } finally {
      permissionStore.setMasterEnabled(true)
    }
  })

  it('injects persona/message context, speaks start text, and uses the finish summary as final', async () => {
    const inputFile = path.join(tempDir, 'persona-message.txt')
    fs.writeFileSync(inputFile, '人设消息测试', 'utf8')
    mock.responses = [
      {
        content: '我先读一下这个文件。',
        toolCalls: [toolCall('file_read', { path: inputFile })]
      },
      { toolCalls: [toolCall('agent_finish', { summary: '文件读好了，内容我看到了。' })] }
    ]
    const result = await taskCtl.runTask(`读取 ${inputFile}`)
    expect(result.ok).toBe(true)
    expect(result.finalMessage).toBe('文件读好了，内容我看到了。')
    expect(result.finalSpeechHandled).toBe(true)
    expect(mock.taskMessages).toEqual([{ content: '我先读一下这个文件。', meta: '任务' }])
    expect(mock.spoken).toEqual(['我先读一下这个文件。', '文件读好了，内容我看到了。'])
    const system = String(mock.modelRequests[0][0][0].content)
    expect(system).toContain('【当前人设（只用于对用户可见的表达）】')
    expect(system).toContain('你是测试桌宠小肥鱼')
    expect(system).toContain('【任务消息】')
    expect(system).toContain('程序会把这段正文作为任务消息展示给用户')
  })

  it('speaks only the first progress message of a task', async () => {
    const inputFile = path.join(tempDir, 'multi-progress.txt')
    fs.writeFileSync(inputFile, '多段进度测试', 'utf8')
    mock.responses = [
      { content: '第一句进度。', toolCalls: [toolCall('file_read', { path: inputFile })] },
      { content: '第二句进度。', toolCalls: [toolCall('file_read', { path: inputFile })] },
      { toolCalls: [toolCall('agent_finish', { summary: '已读完了。' })] }
    ]
    const result = await taskCtl.runTask(`读取 ${inputFile}`)
    expect(result.ok).toBe(true)
    expect(mock.spoken).toEqual(['第一句进度。', '已读完了。'])
  })

  it('pauses on a main-agent plain-text question and continues after the chat answer', async () => {
    const inputFile = path.join(tempDir, 'question-input.txt')
    const outputFile = path.join(tempDir, 'question-output.txt')
    fs.writeFileSync(inputFile, '待写入内容', 'utf8')
    mock.responses = [
      { toolCalls: [toolCall('file_read', { path: inputFile })] },
      { content: '你要我把哪段内容写进目标文件？' },
      { toolCalls: [toolCall('file_write', { path: outputFile, content: '最终内容' })] },
      { toolCalls: [toolCall('agent_finish', { summary: '已按回答写入目标文件' })] }
    ]
    const running = taskCtl.runTask(
      `读取 ${inputFile}，如果需要补充信息先问我，再把内容写入 ${outputFile}`
    )
    const pending = await waitForPendingQuestion()
    expect(pending.question).toBe('你要我把哪段内容写进目标文件？')
    expect(mock.taskMessages.some((x: any) => x.meta === '任务提问')).toBe(true)
    expect(taskCtl.answerPendingTask('写“最终内容”').handled).toBe(true)
    const result = await running
    expect(result.ok).toBe(true)
    expect(result.finalMessage).toBe('已按回答写入目标文件')
    expect(fs.readFileSync(outputFile, 'utf8')).toBe('最终内容')
    expect(taskCtl.getPendingQuestion()).toBeNull()
    expect(
      mock.modelRequests.some((args) =>
        String(JSON.stringify(args)).includes('写“最终内容”')
      )
    ).toBe(true)
    expect(
      (result.planning?.debug?.calls || []).some((c: any) => c.stage === 'task-question')
    ).toBe(false)
  })

  it('keeps the task waiting through ask_user when the user is still thinking', async () => {
    const outputFile = path.join(tempDir, 'thinking-then-answer.txt')
    mock.responses = [
      { toolCalls: [toolCall('ask_user', { question: '要往记事本里写什么？' })] },
      { toolCalls: [toolCall('ask_user', { question: '好呀，不急，想好了告诉我。' })] },
      { toolCalls: [toolCall('file_write', { path: outputFile, content: 'Hello' })] },
      { toolCalls: [toolCall('agent_finish', { summary: '已写入 Hello' })] }
    ]
    const running = taskCtl.runTask(
      `把文字写入新文件 ${outputFile}，具体内容先问我，不要自己编`
    )
    const first = await waitForPendingQuestion()
    expect(first.question).toBe('要往记事本里写什么？')
    expect(taskCtl.answerPendingTask('等我在想想吧').handled).toBe(true)
    const second = await waitForPendingQuestion()
    expect(second.question).toBe('好呀，不急，想好了告诉我。')
    expect(taskCtl.answerPendingTask('就写 Hello').handled).toBe(true)
    const result = await running
    expect(result.ok).toBe(true)
    expect(result.error || '').toBe('')
    expect(fs.readFileSync(outputFile, 'utf8')).toBe('Hello')
    expect(result.skillResults.map((x: any) => x.tool)).toEqual(['file_write'])
    const firstToolNames = (mock.modelRequests[0][1].tools || []).map((x: any) => x.function?.name)
    expect(firstToolNames).toContain('ask_user')
    expect(mock.taskMessages.filter((x: any) => x.meta === '任务提问').map((x: any) => x.content)).toEqual([
      '要往记事本里写什么？',
      '好呀，不急，想好了告诉我。'
    ])
  })

  it('exposes active-task state and stops a waiting task through the task stop entry', async () => {
    mock.responses = [
      { toolCalls: [toolCall('ask_user', { question: '要写什么内容？' })] }
    ]
    const running = taskCtl.runTask('打开记事本写一段话，具体内容先问我')
    const pending = await waitForPendingQuestion()
    expect(pending.question).toBe('要写什么内容？')
    expect(taskCtl.hasActiveTask()).toBe(true)
    expect(taskCtl.stopTask()).toEqual({ ok: true })
    const result = await running
    expect(result.ok).toBe(false)
    expect(result.error).toContain('已停止任务')
    expect(taskCtl.getPendingQuestion()).toBeNull()
    expect(taskCtl.hasActiveTask()).toBe(false)
  })

  it('keeps the offline single-step rule when the model is disabled', async () => {
    mock.modelEnabled = false
    const inputFile = path.join(tempDir, 'offline.txt')
    fs.writeFileSync(inputFile, '离线读取', 'utf8')
    const result = await taskCtl.runTask(`读取 ${inputFile}`)
    expect(result.ok).toBe(true)
    expect(result.mode).toBe('offline')
    expect(result.skillResults[0]).toMatchObject({ tool: 'file_read', ok: true })
    expect(mock.modelRequests).toHaveLength(0)
  })

})
