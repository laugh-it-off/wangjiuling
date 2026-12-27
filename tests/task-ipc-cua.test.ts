import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CUA_INPUT_PRESERVE_HINT } from '../app/core/computer-use-goal.mjs'

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  doc: '',
  foreground: {
    hwnd: 42,
    title: '无标题 - 记事本',
    process: 'Notepad',
    class: 'Notepad',
    rect: { x: 0, y: 0, w: 800, h: 600 }
  },
  responses: [] as Array<{ toolCalls?: unknown[]; content?: string }>,
  taskConfirms: 0,
  confirmRequests: [] as any[],
  recordingStart: { started: false, reason: '自动录屏已关闭' } as any,
  recordingStop: null as any,
  recordingStartArgs: null as any,
  recordingState: null as any,
  typeFail: '',
  modelRequests: [] as any[],
  compactConfirm: null as any,
  taskEvents: [] as any[],
  taskMessages: [] as Array<{ content: string; meta: string }>,
  spoken: [] as string[],
  bubbles: [] as Array<{ text: string; ms?: number; silent?: boolean; priority?: number }>,
  routeInputs: [] as string[]
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, fn: (...args: any[]) => any) => mock.handlers.set(name, fn),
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
      return mock.foreground
    }
    async windows() {
      return [mock.foreground]
    }
    async screenshot() {
      return { ok: false, error: 'test' }
    }
    async elements() {
      return {
        elements: [
          {
            role: 'Document',
            name: '文本编辑器',
            automationId: '',
            className: 'Edit',
            enabled: true,
            rect: { x: 10, y: 10, w: 400, h: 300 }
          }
        ]
      }
    }
    async getValue() {
      return { ok: true, value: mock.doc, via: 'Text' }
    }
    async type(text: string) {
      if (mock.typeFail) {
        const error = mock.typeFail
        mock.typeFail = ''
        return { ok: false, error }
      }
      mock.doc += text
      return { ok: true }
    }
    async activate() {
      return { ok: true }
    }
    async click() {
      return { ok: true }
    }
    async key() {
      return { ok: true }
    }
    async move() {
      return { ok: true }
    }
    async scroll() {
      return { ok: true }
    }
    async drag() {
      return { ok: true }
    }
    async clipboardGet() {
      return { ok: true, text: '' }
    }
    async clipboardSet() {
      return { ok: true }
    }
    async dialogs() {
      return { ok: true, count: 0, dialogs: [] }
    }
    async stop() {}
  }
}))

vi.mock('../dist/knowledge/index.js', () => ({
  Knowledge: class {
    async init() {}
    list() {
      return [
        {
          id: 'notepad',
          name: '记事本',
          aliases: ['notepad'],
          type: 'system',
          process: ['Notepad'],
          windows: ['记事本', 'Notepad']
        },
        {
          id: 'wechat',
          name: '微信',
          aliases: ['wechat', '微信'],
          type: 'desktop',
          process: ['WeChat'],
          windows: ['微信', 'WeChat']
        }
      ]
    }
  }
}))

let tempDir = ''
let cleanupEnv = ''
let taskCtl: any
let chatRef: any = null

function toolCall(name: string, args: object) {
  return { name, argsText: JSON.stringify(args) }
}

function setAgentEngine(enabled: boolean) {
  fs.writeFileSync(
    path.join(tempDir, 'config.json'),
    JSON.stringify(enabled ? { taskEngine: 'agent' } : {}),
    'utf8'
  )
}

async function waitForPendingQuestion(timeoutMs = 3000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const pending = taskCtl?.getPendingQuestion?.()
    if (pending) return pending
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('timed out waiting for task question')
}

async function waitForCompactConfirm(timeoutMs = 3000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (mock.compactConfirm) return mock.compactConfirm
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('timed out waiting for task control bubble')
}

beforeAll(async () => {
  tempDir = path.join(process.cwd(), '.tmp', `test-task-ipc-${process.pid}-${Date.now()}`)
  fs.mkdirSync(tempDir, { recursive: true })
  cleanupEnv = process.env.WANGJIULING_DATA_DIR || ''
  process.env.WANGJIULING_DATA_DIR = tempDir
  const permission = await import('../app/stores/permission.mjs')
  permission.setMasterEnabled(true)
  const { initTaskIpc } = await import('../app/features/task-ipc.mjs')

  const chat = {
    getModelEnabled: () => true,
    hasRunnableModel: () => true,
    getWebRuntime: async () => ({}),
    resultModelLabel: () => '测试模型',
    callModel: async (...args: any[]) => {
      mock.modelRequests.push(args)
      const r = mock.responses.shift() || { content: '' }
      return {
        ok: true,
        offline: false,
        content: r.content || '',
        toolCalls: r.toolCalls || [],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
        modelId: 'mock',
        model: 'mock',
        name: 'mock',
        maxTokens: 8192,
        latencyMs: 1,
        attempts: [{ id: 'mock', name: 'mock', ok: true }]
      }
    }
  }
  chatRef = chat
  const bubbleCtl = {
    showConfirm(request: any, cb: (d: string) => void) {
      if (request?.compact) {
        mock.compactConfirm = { request, cb }
        return true
      }
      mock.taskConfirms += 1
      mock.confirmRequests.push(request)
      setTimeout(() => cb(request?.options?.[0]?.id || 'once'), 0)
      return true
    },
    hideConfirm: () => true,
    isConfirmPoint: () => false,
    showBubble: (text: string, ms?: number, silent?: boolean, priority?: number) => {
      mock.bubbles.push({ text, ms, silent, priority })
    }
  }
  taskCtl = initTaskIpc({
    log: () => {},
    chat,
    personaPrompt: () => '你是测试桌宠小肥鱼，说话简短。',
    addTaskMessage: (content: string, meta: string) => {
      const id = mock.taskMessages.length + 1
      mock.taskMessages.push({ content, meta })
      return { ok: true, id, content, meta }
    },
    speakText: (text: string) => mock.spoken.push(text),
    bubbleCtl,
    behaviorCtl: { petPlay: () => {} },
    consoleCtl: {
      getConsoleWin: () => ({
        isDestroyed: () => false,
        isVisible: () => false,
        getBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
        webContents: {
          send: (channel: string, payload: any) => {
            if (channel === 'console:task:event') mock.taskEvents.push(payload)
          }
        }
      })
    },
    stopSpeaking: () => {},
    recordingCtl: {
      startForTask: async (args: any) => {
        mock.recordingStartArgs = args
        return mock.recordingStart
      },
      stopForTask: async () => mock.recordingStop,
      getState: () => mock.recordingState
    }
  })
})

afterAll(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true })
  } catch {}
  if (cleanupEnv) process.env.WANGJIULING_DATA_DIR = cleanupEnv
  else delete process.env.WANGJIULING_DATA_DIR
})

describe('task IPC computer use integration', () => {
  it('blocks computer use tasks before model planning when the master switch is off', async () => {
    const permission = await import('../app/stores/permission.mjs')
    permission.setMasterEnabled(false)
    try {
      mock.modelRequests = []
      mock.responses = []
      const inputFile = path.join(tempDir, 'master-off-input.txt')
      fs.writeFileSync(inputFile, '关闭总开关测试', 'utf8')
      const result = await taskCtl.runTask(`读取 ${inputFile} 并输入记事本`)
      expect(result.ok).toBe(false)
      expect(result.mode).toBe('mixed')
      expect(result.error).toContain('允许操作电脑')
      expect(mock.modelRequests).toHaveLength(0)
    } finally {
      permission.setMasterEnabled(true)
    }
  })

  it('keeps direct-tool tasks running when the computer-use master switch is off', async () => {
    const permission = await import('../app/stores/permission.mjs')
    permission.setMasterEnabled(false)
    try {
      mock.modelRequests = []
      const inputFile = path.join(tempDir, 'master-off-direct.txt')
      fs.writeFileSync(inputFile, '直接读取任务仍可执行', 'utf8')
      mock.responses = [
        { toolCalls: [toolCall('file_read', { path: inputFile })] },
        { toolCalls: [toolCall('agent_finish', { summary: '已读取' })] }
      ]
      const result = await taskCtl.runTask(`读取 ${inputFile}`)
      expect(result.ok).toBe(true)
      expect(result.skillResults[0]).toMatchObject({ tool: 'file_read', ok: true })
      expect(mock.modelRequests).toHaveLength(2)
    } finally {
      permission.setMasterEnabled(true)
    }
  })

  it('uses the saved computer-use prompt for CUA model calls', async () => {
    const prompts = await import('../app/core/prompt-store.mjs')
    expect(prompts.savePrompts({ cua: 'CUSTOM_CUA_PROMPT' }).ok).toBe(true)
    try {
      mock.modelRequests = []
      mock.doc = ''
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '在记事本里输入提示词测试' })] },
        { toolCalls: [toolCall('computer_type', { text: '提示词测试' })] },
        { toolCalls: [toolCall('computer_done', { summary: '已输入', evidence: '提示词测试' })] },
        { toolCalls: [toolCall('agent_finish', { summary: '已输入提示词测试' })] }
      ]
      const result = await taskCtl.runTask('在记事本里输入提示词测试')
      expect(result.ok).toBe(true)
      const cuaRequest = mock.modelRequests.find((args: any[]) =>
        JSON.stringify(args).includes('CUSTOM_CUA_PROMPT')
      )
      expect(cuaRequest).toBeTruthy()
      expect(JSON.stringify(cuaRequest)).toContain('你是测试桌宠小肥鱼')
    } finally {
      prompts.resetPrompts('cua')
    }
  })

  it('starts recording before computer use and stores stop metadata in task.json', async () => {
    mock.doc = ''
    mock.recordingStartArgs = null
    mock.recordingState = { enabled: true, mode: 'target' }
    mock.recordingStart = {
      started: true,
      file: 'screen.mp4',
      startedAt: '2026-12-19T00:00:00.000Z',
      mode: 'screen',
      sourceTitle: '主屏'
    }
    mock.recordingStop = {
      ok: true,
      file: 'C:/temp/screen.mp4',
      relativeFile: 'screen.mp4',
      size: 1234,
      startedAt: '2026-12-19T00:00:00.000Z',
      finishedAt: '2026-12-19T00:00:02.000Z',
      durationMs: 2000,
      mode: 'screen',
      sourceTitle: '主屏',
      error: ''
    }
    mock.responses = [
      { toolCalls: [toolCall('computer_use', { goal: '在记事本里输入录屏测试' })] },
      { toolCalls: [toolCall('computer_type', { text: '录屏测试' })] },
      { toolCalls: [toolCall('computer_done', { summary: '已输入', evidence: '录屏测试' })] },
      { toolCalls: [toolCall('agent_finish', { summary: '已输入录屏测试' })] }
    ]
    const result = await taskCtl.runTask('在记事本里输入录屏测试')
    expect(result.ok).toBe(true)
    expect(mock.recordingStartArgs.targets.map((t: any) => t.id)).toContain('notepad')
    expect(mock.recordingStartArgs.targetHwnd).toBe(42)
    mock.recordingState = null
    const runs = path.join(tempDir, 'runs')
    const dirs = fs
      .readdirSync(runs)
      .filter((x) => x.startsWith('task-'))
      .map((x) => ({ x, t: fs.statSync(path.join(runs, x)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
    const task = JSON.parse(fs.readFileSync(path.join(runs, dirs[0].x, 'task.json'), 'utf8'))
    expect(task.recording.ok).toBe(true)
    expect(task.recording.size).toBe(1234)
    expect(task.recording.durationMs).toBe(2000)
  })

  it('clears failed completion attempts and reports success for verbose visible evidence', async () => {
    mock.doc = '你好，阶段一'
    mock.responses = [
      { toolCalls: [toolCall('computer_use', { goal: '检查记事本内容' })] },
      { toolCalls: [toolCall('computer_done', { summary: '完成了', evidence: '任务完成' })] },
      {
        toolCalls: [
          toolCall('computer_done', {
            summary: '记事本里已有你好，阶段一',
            evidence: '窗口标题「无标题 - 记事本」，文档内容值为「你好，阶段一」'
          })
        ]
      },
      { toolCalls: [toolCall('agent_finish', { summary: '记事本内容是「你好，阶段一」' })] }
    ]
    const result = await taskCtl.runTask('检查记事本内容')
    expect(result.ok).toBe(true)
    expect(result.error).toBe('')
    expect(result.computerUse.outcome).toBe('done')
    expect(result.computerUse.error).toBe('')
    expect(result.computerUse.stats.modelCalls).toBe(2)
    const runs = path.join(tempDir, 'runs')
    const dirs = fs
      .readdirSync(runs)
      .filter((x) => x.startsWith('task-'))
      .map((x) => ({ x, t: fs.statSync(path.join(runs, x)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
    const task = JSON.parse(fs.readFileSync(path.join(runs, dirs[0].x, 'task.json'), 'utf8'))
    expect(task.ok).toBe(true)
    expect(task.computerUse.error).toBe('')
  })

  it('skips the task-level CUA confirmation only when yellow-all is on and no sensitive target', async () => {
    const permission = await import('../app/stores/permission.mjs')
    permission.setAllowAllYellow(true)
    try {
      mock.doc = ''
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.recordingStartArgs = null
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '在记事本里输入黄档放行' })] },
        { toolCalls: [toolCall('computer_type', { text: '黄档放行' })] },
        { toolCalls: [toolCall('computer_done', { summary: '已输入黄档放行', evidence: '黄档放行' })] },
        { toolCalls: [toolCall('agent_finish', { summary: '已输入黄档放行' })] }
      ]
      const result = await taskCtl.runTask('在记事本里输入黄档放行')
      expect(result.ok).toBe(true)
      expect(result.computerUse.stats.modelCalls).toBe(2)
      expect(mock.taskConfirms).toBe(0)
      expect(mock.confirmRequests.some((r) => r.badge === '任务确认')).toBe(false)
    } finally {
      permission.setAllowAllYellow(false)
    }
  })

  it('keeps task-level authorization for sensitive apps even when yellow-all is on', async () => {
    const permission = await import('../app/stores/permission.mjs')
    permission.setAllowAllYellow(true)
    try {
      mock.doc = ''
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '在微信里输入敏感测试' })] }
      ]
      await taskCtl.runTask('在微信里输入敏感测试')
      expect(mock.taskConfirms).toBeGreaterThanOrEqual(1)
      expect(mock.confirmRequests.some((r) => r.badge === '敏感授权')).toBe(true)
    } finally {
      permission.setAllowAllYellow(false)
    }
  })

  it('runs a pure GUI task through the agent kernel with a CUA segment', async () => {
    setAgentEngine(true)
    try {
      mock.doc = ''
      mock.modelRequests = []
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.recordingStartArgs = null
      mock.recordingState = null
      mock.recordingStart = { started: false, reason: '自动录屏已关闭' }
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '在记事本里输入你好' })] },
        { toolCalls: [toolCall('computer_type', { text: '你好' })] },
        { toolCalls: [toolCall('computer_done', { summary: '已输入你好', evidence: '你好' })] },
        { toolCalls: [toolCall('agent_finish', { summary: '记事本已输入你好' })] }
      ]
      const result = await taskCtl.runTask('在记事本里输入你好')
      expect(result.ok).toBe(true)
      expect(result.mode).toBe('agent')
      expect(result.engine).toBe('agent')
      expect(result.computerUse.outcome).toBe('done')
      expect(result.computerUse.stats.actions).toBe(1)
      expect(result.computerUse.stats.modelCalls).toBe(2)
      expect(result.computerUse.segments).toHaveLength(1)
      expect(result.plan.map((p: any) => p.tool)).toEqual(['computer_use'])
      expect(mock.doc).toBe('你好')
      expect(mock.taskConfirms).toBeGreaterThanOrEqual(1)
      expect(mock.confirmRequests.some((r) => r.badge === '任务确认')).toBe(true)
      expect(mock.recordingStartArgs.targets.map((t: any) => t.id)).toContain('notepad')
      const firstToolNames = (mock.modelRequests[0][1].tools || []).map((x: any) => x.function?.name)
      expect(firstToolNames).toContain('computer_use')
      expect(firstToolNames).toContain('agent_finish')

      const runs = path.join(tempDir, 'runs')
      const dirs = fs
        .readdirSync(runs)
        .filter((x) => x.startsWith('task-'))
        .map((x) => ({ x, t: fs.statSync(path.join(runs, x)).mtimeMs }))
        .sort((a, b) => b.t - a.t)
      const dir = path.join(runs, dirs[0].x)
      const task = JSON.parse(fs.readFileSync(path.join(dir, 'task.json'), 'utf8'))
      expect(task.mode).toBe('agent')
      expect(task.route).toBe('gui')
      expect(task.planning.engine).toBe('agent')
      expect(task.computerUse.stats.actions).toBe(1)
      expect(task.computerUse.rounds).toBeUndefined()
      expect(task.computerUse.history.length).toBeGreaterThan(0)
      expect(task.computerUse.modelCallsDebug).toHaveLength(2)
      expect(task.computerUse.modelCallsDebug[0].messages).toBeUndefined()
      expect(task.computerUse.modelCallsDebug[0].response?.usage).toBeTruthy()
      expect(fs.existsSync(path.join(dir, 'computer-use-1.json'))).toBe(true)
      const aggregate = JSON.parse(fs.readFileSync(path.join(dir, 'computer-use.json'), 'utf8'))
      expect(aggregate.segments).toHaveLength(1)
      expect(aggregate.stats.actions).toBe(1)
      expect(aggregate.rounds.length).toBeGreaterThan(0)
      expect(aggregate.modelCallsDebug[0].messages.length).toBeGreaterThan(0)
    } finally {
      setAgentEngine(false)
    }
  })

  it('runs multiple CUA segments and keeps per-segment and aggregate records', async () => {
    setAgentEngine(true)
    try {
      mock.doc = ''
      mock.modelRequests = []
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.recordingStartArgs = null
      mock.recordingState = null
      mock.recordingStart = { started: false, reason: '自动录屏已关闭' }
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '在记事本里输入你好' })] },
        { toolCalls: [toolCall('computer_type', { text: '你好' })] },
        { toolCalls: [toolCall('computer_done', { summary: '已输入你好', evidence: '你好' })] },
        { toolCalls: [toolCall('computer_use', { goal: '继续输入世界' })] },
        { toolCalls: [toolCall('computer_type', { text: '世界' })] },
        { toolCalls: [toolCall('computer_done', { summary: '已输入世界', evidence: '世界' })] },
        { toolCalls: [toolCall('agent_finish', { summary: '记事本已输入你好世界' })] }
      ]
      const result = await taskCtl.runTask('在记事本里输入你好世界')
      expect(result.ok).toBe(true)
      expect(result.mode).toBe('agent')
      expect(result.computerUse.ok).toBe(true)
      expect(result.computerUse.stats.actions).toBe(2)
      expect(result.computerUse.stats.modelCalls).toBe(4)
      expect(result.computerUse.segments).toHaveLength(2)
      expect(mock.confirmRequests.filter((r) => r.badge === '任务确认')).toHaveLength(1)
      expect(result.plan.filter((p: any) => p.tool === 'computer_use')).toHaveLength(2)
      expect(mock.doc).toBe('你好世界')
      const runs = path.join(tempDir, 'runs')
      const dirs = fs
        .readdirSync(runs)
        .filter((x) => x.startsWith('task-'))
        .map((x) => ({ x, t: fs.statSync(path.join(runs, x)).mtimeMs }))
        .sort((a, b) => b.t - a.t)
      const dir = path.join(runs, dirs[0].x)
      expect(fs.existsSync(path.join(dir, 'computer-use-1.json'))).toBe(true)
      expect(fs.existsSync(path.join(dir, 'computer-use-2.json'))).toBe(true)
      const aggregate = JSON.parse(fs.readFileSync(path.join(dir, 'computer-use.json'), 'utf8'))
      expect(aggregate.segmentFiles).toEqual(['computer-use-1.json', 'computer-use-2.json'])
      expect(aggregate.segments).toHaveLength(2)
      expect(aggregate.modelCallsDebug.length).toBeGreaterThanOrEqual(4)
    } finally {
      setAgentEngine(false)
    }
  })

  it('keeps the input-preserve hint out of non-input CUA agent subgoals', async () => {
    setAgentEngine(true)
    try {
      mock.doc = ''
      mock.modelRequests = []
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.recordingState = null
      mock.recordingStart = { started: false, reason: '自动录屏已关闭' }
      mock.responses = [
        {
          toolCalls: [
            toolCall('computer_use', { goal: '只查看记事本当前内容，不要修改' })
          ]
        },
        {
          toolCalls: [
            toolCall('computer_done', { summary: '已查看当前内容', evidence: '无标题 - 记事本' })
          ]
        },
        { toolCalls: [toolCall('agent_finish', { summary: '已查看记事本当前内容' })] }
      ]
      const result = await taskCtl.runTask('在记事本里输入内容前先查看记事本当前内容，不要修改')
      expect(result.ok).toBe(true)
      expect(result.mode).toBe('agent')
      expect(
        mock.modelRequests.some((args: any[]) =>
          JSON.stringify(args).includes(CUA_INPUT_PRESERVE_HINT)
        )
      ).toBe(false)
    } finally {
      setAgentEngine(false)
    }
  })

  it('alternates direct tools and CUA in the agent loop and passes direct context', async () => {
    setAgentEngine(true)
    try {
      mock.doc = ''
      mock.modelRequests = []
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.recordingState = null
      mock.recordingStart = { started: false, reason: '自动录屏已关闭' }
      const inputFile = path.join(tempDir, 'agent-mixed-input.txt')
      fs.writeFileSync(inputFile, '混合 Agent 输入', 'utf8')
      mock.responses = [
        { toolCalls: [toolCall('file_read', { path: inputFile })] },
        { toolCalls: [toolCall('computer_use', { goal: '把读到的内容输入记事本' })] },
        { toolCalls: [toolCall('computer_type', { text: '混合 Agent 输入' })] },
        {
          toolCalls: [
            toolCall('computer_done', { summary: '已输入混合内容', evidence: '混合 Agent 输入' })
          ]
        },
        { toolCalls: [toolCall('agent_finish', { summary: '读取并输入完成' })] }
      ]
      const result = await taskCtl.runTask(`读取 ${inputFile} 并输入记事本`)
      expect(result.ok).toBe(true)
      expect(result.mode).toBe('agent')
      expect(result.plan.map((p: any) => p.tool)).toEqual(['file_read', 'computer_use'])
      expect(result.skillResults.map((x: any) => x.tool)).toEqual(['file_read', 'computer_use'])
      expect(mock.doc).toBe('混合 Agent 输入')
      expect(
        mock.modelRequests.some((args: any[]) => JSON.stringify(args).includes('混合 Agent 输入'))
      ).toBe(true)
    } finally {
      setAgentEngine(false)
    }
  })

  it('returns a non-fatal CUA budget stop to the main loop and continues with direct tools', async () => {
    fs.writeFileSync(
      path.join(tempDir, 'config.json'),
      JSON.stringify({ taskEngine: 'agent', computerUse: { modelCalls: 1 } }),
      'utf8'
    )
    try {
      mock.doc = ''
      mock.modelRequests = []
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.recordingState = null
      mock.recordingStart = { started: false, reason: '自动录屏已关闭' }
      const inputFile = path.join(tempDir, 'cua-budget-recovery.txt')
      fs.writeFileSync(inputFile, '预算耗尽后仍读取', 'utf8')
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '尝试在记事本里输入几句话' })] },
        { toolCalls: [toolCall('computer_type', { text: '预算耗尽' })] },
        { toolCalls: [toolCall('file_read', { path: inputFile })] },
        { toolCalls: [toolCall('agent_finish', { summary: '已通过直接工具完成读取' })] }
      ]
      const result = await taskCtl.runTask(`读取 ${inputFile}`)
      expect(result.ok).toBe(true)
      expect(result.mode).toBe('agent')
      expect(result.computerUse.ok).toBe(false)
      expect(result.computerUse.outcome).toBe('budget')
      expect(result.skillResults.map((x: any) => x.tool)).toEqual(['computer_use', 'file_read'])
      expect(result.skillResults[0].ok).toBe(false)
      expect(result.skillResults[1].ok).toBe(true)
      expect(result.plan.map((p: any) => p.tool)).toEqual(['computer_use', 'file_read'])
    } finally {
      setAgentEngine(false)
    }
  })

  it('pauses on computer_ask and resumes the same CUA task with the next chat answer', async () => {
    setAgentEngine(true)
    try {
      mock.doc = ''
      mock.modelRequests = []
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.recordingStartArgs = null
      mock.recordingState = null
      mock.recordingStart = { started: false, reason: '自动录屏已关闭' }
      mock.compactConfirm = null
      mock.taskEvents = []
      mock.taskMessages = []
      mock.spoken = []
      mock.bubbles = []
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '在记事本里输入用户回答的内容' })] },
        { toolCalls: [toolCall('computer_ask', { question: '要输入什么内容？' })] },
        { content: '大肥鱼想确认一下：要输入什么内容呀？' },
        { toolCalls: [toolCall('computer_type', { text: '你好，来自聊天' })] },
        { toolCalls: [toolCall('computer_done', { summary: '已输入回答内容', evidence: '你好，来自聊天' })] },
        { toolCalls: [toolCall('agent_finish', { summary: '已按用户回答完成输入' })] }
      ]
      const running = taskCtl.runTask('在记事本里输入用户回答的内容')
      const pending = await waitForPendingQuestion()
      expect(pending.question).toBe('大肥鱼想确认一下：要输入什么内容呀？')
      expect(
        mock.taskMessages.some(
          (item) => item.meta === '任务提问' && item.content.includes('要输入什么内容')
        )
      ).toBe(true)
      expect(mock.spoken.some((item) => item.includes('要输入什么内容'))).toBe(true)
      expect(mock.bubbles.some((item) => item.text.includes('要输入什么内容'))).toBe(false)
      expect(
        mock.taskEvents.some(
          (ev) => ev.type === 'message' && String(ev.text || '').includes('要输入什么内容')
        )
      ).toBe(true)
      expect(
        mock.taskEvents.some(
          (ev) => ev.type === 'progress' && String(ev.text || '').includes('需要你确认')
        )
      ).toBe(false)
      expect(
        mock.modelRequests.some((args) =>
          JSON.stringify(args).includes('电脑操作子控制器需要你向用户确认')
        )
      ).toBe(true)
      expect(
        mock.taskEvents.some(
          (ev) => ev.type === 'progress' && String(ev.text || '').includes('等待你的回答')
        )
      ).toBe(true)
      expect(mock.compactConfirm?.request?.input?.submitId).toBe('send')
      mock.compactConfirm.cb('send', { text: '你好，来自聊天' })
      const result = await running
      expect(result.ok).toBe(true)
      expect(result.mode).toBe('agent')
      expect(result.computerUse.outcome).toBe('done')
      expect(result.computerUse.stats.actions).toBe(1)
      expect(result.computerUse.stats.modelCalls).toBe(3)
      expect(result.planning.agent.questionFormatCalls).toBe(1)
      expect(result.finalSpeechHandled).toBe(true)
      expect(mock.doc).toBe('你好，来自聊天')
      expect(taskCtl.getPendingQuestion()).toBeNull()
      expect(
        mock.taskEvents.some(
          (ev) => ev.type === 'progress' && String(ev.text || '').includes('已收到回答')
        )
      ).toBe(true)
      expect(
        mock.modelRequests.some((args: any[]) =>
          JSON.stringify(args).includes('用户回答：你好，来自聊天')
        )
      ).toBe(true)
      expect(
        result.computerUse.history.some((entry: any) =>
          String(entry.action || '').includes('用户回答：你好，来自聊天')
        )
      ).toBe(true)
    } finally {
      setAgentEngine(false)
    }
  })

  it('stops a paused CUA task cleanly from the task control bubble', async () => {
    setAgentEngine(true)
    try {
      mock.doc = ''
      mock.modelRequests = []
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.recordingStartArgs = null
      mock.recordingState = null
      mock.recordingStart = { started: false, reason: '自动录屏已关闭' }
      mock.compactConfirm = null
      mock.taskEvents = []
      mock.taskMessages = []
      mock.spoken = []
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '问用户要输入什么' })] },
        { toolCalls: [toolCall('computer_ask', { question: '要输入什么内容？' })] },
        { content: '大肥鱼想确认一下：要输入什么内容呀？' }
      ]
      const running = taskCtl.runTask('在记事本里等待用户决定输入内容')
      await waitForPendingQuestion()
      const control = await waitForCompactConfirm()
      control.cb('stop')
      const result = await running
      expect(result.ok).toBe(false)
      expect(result.error).toContain('已停止')
      expect(taskCtl.getPendingQuestion()).toBeNull()
    } finally {
      setAgentEngine(false)
    }
  })

  it('cancels the current task through the console stop API', async () => {
    setAgentEngine(true)
    try {
      mock.doc = ''
      mock.modelRequests = []
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.recordingStartArgs = null
      mock.recordingState = null
      mock.recordingStart = { started: false, reason: '自动录屏已关闭' }
      mock.compactConfirm = null
      mock.taskEvents = []
      mock.taskMessages = []
      mock.spoken = []
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '先问用户要写什么' })] },
        { toolCalls: [toolCall('computer_ask', { question: '要写什么？' })] },
        { content: '大肥鱼想问一下：要写什么呀？' }
      ]
      const running = taskCtl.runTask('在记事本里等待用户决定写什么')
      await waitForPendingQuestion()
      const stopHandler = mock.handlers.get('console:task:stop')
      expect(typeof stopHandler).toBe('function')
      const stopped = await stopHandler({})
      expect(stopped.ok).toBe(true)
      const result = await running
      expect(result.ok).toBe(false)
      expect(result.error).toContain('已停止')
      expect(taskCtl.getPendingQuestion()).toBeNull()
    } finally {
      setAgentEngine(false)
    }
  })

  it('sends bubble input through chat auto-routing and reopens the bubble when it stays chat', async () => {
    setAgentEngine(true)
    try {
      mock.doc = ''
      mock.modelRequests = []
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.recordingStartArgs = null
      mock.recordingState = null
      mock.recordingStart = { started: false, reason: '自动录屏已关闭' }
      mock.compactConfirm = null
      mock.taskEvents = []
      mock.taskMessages = []
      mock.spoken = []
      mock.routeInputs = []
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '先问用户要写什么' })] },
        { toolCalls: [toolCall('computer_ask', { question: '要写什么？' })] },
        { content: '大肥鱼想问一下：要写什么呀？' }
      ]
      const running = taskCtl.runTask('在记事本里等待用户决定写什么')
      await waitForPendingQuestion()
      const initial = await waitForCompactConfirm()
      expect(initial.request.input.submitId).toBe('send')
      expect(initial.request.input.placeholder).toBe('请输入…')
      const originalQuestion = initial.request.question
      chatRef.routeInput = async (text: string) => {
        mock.routeInputs.push(text)
        return { ok: true, content: '普通聊天回复', taskAnswer: false }
      }
      mock.compactConfirm = null
      initial.cb('send', { text: '我今天有点累，先陪我聊两句。' })
      const reopened = await waitForCompactConfirm()
      expect(mock.routeInputs).toEqual(['我今天有点累，先陪我聊两句。'])
      expect(reopened.request.badge).toBe('任务提问')
      expect(reopened.request.input.submitId).toBe('send')
      expect(reopened.request.question).toBe(originalQuestion)
      delete chatRef.routeInput
      await mock.handlers.get('console:task:stop')?.({})
      await running
    } finally {
      delete chatRef?.routeInput
      setAgentEngine(false)
    }
  })

  it('reopens the answer bubble when a new task queues while the old task is still waiting', async () => {
    setAgentEngine(true)
    let running: Promise<any> | null = null
    let queued: Promise<any> | null = null
    let releaseRouteInput: ((value: any) => void) | null = null
    try {
      mock.doc = ''
      mock.modelRequests = []
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.recordingStart = { started: false, reason: '自动录屏已关闭' }
      mock.compactConfirm = null
      mock.taskEvents = []
      mock.taskMessages = []
      mock.spoken = []
      mock.routeInputs = []
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '先问用户要写什么' })] },
        { toolCalls: [toolCall('computer_ask', { question: '要写什么？' })] },
        { content: '大肥鱼想问一下：要写什么呀？' }
      ]
      running = taskCtl.runTask('在记事本里等待用户决定写什么')
      await waitForPendingQuestion()
      const initial = await waitForCompactConfirm()
      const originalQuestion = initial.request.question
      chatRef.routeInput = (text: string) => {
        mock.routeInputs.push(text)
        queued = taskCtl.runTask('另一个新任务')
        return new Promise((resolve) => {
          releaseRouteInput = resolve
        })
      }
      mock.compactConfirm = null
      initial.cb('send', { text: '打开记事本，具体内容先问我，不要自己编。' })
      const reopened = await waitForCompactConfirm()
      expect(reopened.request.badge).toBe('任务提问')
      expect(reopened.request.question).toBe(originalQuestion)
      expect(mock.routeInputs).toEqual(['打开记事本，具体内容先问我，不要自己编。'])
      expect(taskCtl.getTaskQueue().queued.length).toBe(1)
    } finally {
      if (releaseRouteInput) releaseRouteInput({ ok: true, taskAnswer: false, content: '普通聊天回复' })
      const status = taskCtl?.getTaskQueue?.()
      for (const item of status?.queued || []) taskCtl.cancelQueuedTask(item.id)
      if (queued) await queued.catch(() => {})
      delete chatRef?.routeInput
      await mock.handlers.get('console:task:stop')?.({})
      if (running) await running
      mock.compactConfirm = null
      setAgentEngine(false)
    }
  })

  it('asks for vision before starting CUA on a visual task without a vision model', async () => {
    setAgentEngine(true)
    try {
      mock.modelRequests = []
      mock.taskConfirms = 0
      mock.confirmRequests.length = 0
      mock.compactConfirm = null
      mock.taskEvents = []
      mock.taskMessages = []
      mock.spoken = []
      mock.bubbles = []
      mock.responses = [
        { toolCalls: [toolCall('computer_use', { goal: '查看当前画布上的图形和颜色' })] },
        { content: '当前没有可用的视觉模型，请配置视觉模型或直接描述画面。' }
      ]
      const running = taskCtl.runTask('看一下画布上有哪些图形和颜色')
      const pending = await waitForPendingQuestion()
      expect(pending.question).toContain('视觉模型')
      expect(mock.taskConfirms).toBe(0)
      await mock.handlers.get('console:task:stop')?.({})
      const result = await running
      expect(result.ok).toBe(false)
      expect(result.error).toContain('已停止')
      expect(taskCtl.getPendingQuestion()).toBeNull()
    } finally {
      await mock.handlers.get('console:task:stop')?.({})
      mock.compactConfirm = null
      setAgentEngine(false)
    }
  })
})
