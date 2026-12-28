import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  requests: [] as any[],
  replies: [] as any[],
  pendingQuestion: null as any,
  hasActiveTask: false,
  answerCalls: [] as string[],
  runTaskCalls: [] as string[],
  stopCalls: [] as string[],
  notifications: [] as Array<{ channel: string; payload: any }>,
  bubbles: [] as string[],
  wakeCalls: 0,
  wakeGate: null as Promise<void> | null
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, fn: (...args: any[]) => any) => mock.handlers.set(name, fn),
    on: () => {},
    removeHandler: () => {}
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(String(s)),
    decryptString: (b: Buffer) => Buffer.from(b).toString()
  }
}))

vi.mock('../app/features/models-service.mjs', () => ({
  createModelsService: () => ({
    initIpc: () => {},
    getPreferCloud: () => false,
    getModelEnabled: () => true,
    predictedChatModelLabel: () => '测试模型',
    resultModelLabel: () => '测试模型',
    getRunnableChain: () => [
      { id: 'mock/model', name: '测试模型', provider: 'mock', model: 'mock', apiKey: '' }
    ],
    getRunnableVisionChain: () => [
      {
        id: 'mock/vision',
        name: '视觉测试模型',
        provider: { id: 'mock-vision', name: '视觉测试供应商', protocol: 'openai-completions', baseURL: 'https://vision.example/v1' },
        model: { id: 'mock/vision', model: 'vision-test' },
        apiKey: ''
      }
    ],
    getModelBudget: (route?: string) =>
      route === 'vision'
        ? { inputTokens: 4096, outputTokens: 256, maxPromptChars: 5120 }
        : { inputTokens: 8192, outputTokens: 512, maxPromptChars: 24000 },
    getWebToolsEnabled: () => false,
    getEmbeddingRuntimeConfig: () => ({}),
    getSearchProviderConfig: () => ({}),
    getSelectedContextTokens: () => 0
  })
}))

vi.mock('../app/features/model-protocols.mjs', () => ({
  requestModel: async (args: any) => {
    mock.requests.push(args)
    const reply = mock.replies.shift() || { content: '' }
    return {
      content: reply.content || '',
      toolCalls: reply.toolCalls || [],
      usage: reply.usage || { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      latencyMs: 1
    }
  }
}))

let tempDir = ''
let cleanupEnv = ''
let chatCtl: any

async function waitUntil(check: () => boolean, timeoutMs = 1500): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitUntil timeout')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const fakeKnowledge = {
  isReady: () => true,
  search: vi.fn(async () => ({ results: [], query: '', folders: [] })),
  getDocument: vi.fn()
}

beforeAll(async () => {
  tempDir = path.join(process.cwd(), '.tmp', `test-chat-agent-${process.pid}-${Date.now()}`)
  fs.mkdirSync(tempDir, { recursive: true })
  cleanupEnv = process.env.WANGJIULING_DATA_DIR || ''
  process.env.WANGJIULING_DATA_DIR = tempDir
  fs.writeFileSync(path.join(tempDir, 'config.json'), '{}', 'utf8')
  const chatModule = await import('../app/features/chat.mjs')
  chatCtl = chatModule.initChat({
    log: () => {},
    personaPrompt: () => '你是测试桌宠小肥鱼。',
    wakeForSpeech: () => {
      mock.wakeCalls += 1
      return mock.wakeGate || Promise.resolve()
    },
    bubbleCtl: {
      showBubble: (text: string) => {
        mock.bubbles.push(String(text || ''))
      },
      showStickerBubble: () => {},
      showConfirm: () => true,
      hideConfirm: () => true
    },
    knowledgeBase: fakeKnowledge,
    getPendingQuestion: () => mock.pendingQuestion,
    hasActiveTask: () => mock.hasActiveTask,
    answerPendingTask: (text: string) => {
      mock.answerCalls.push(text)
      mock.pendingQuestion = null
      return { handled: true, taskId: 'task-test' }
    },
    stopTask: () => {
      mock.stopCalls.push('stop')
      if (!mock.hasActiveTask) return { ok: false, error: '当前没有正在执行的任务' }
      if (mock.pendingQuestion) mock.pendingQuestion = null
      return { ok: true }
    },
    runTask: async (text: string) => {
      mock.runTaskCalls.push(text)
      return {
        ok: true,
        mode: 'direct',
        finalMessage: '任务已排队',
        planning: { debug: { calls: [] } }
      }
    },
    notifyConsole: (channel: string, payload: any) => {
      mock.notifications.push({ channel, payload })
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

describe('Agent chat mode integration', () => {
  beforeEach(() => {
    mock.pendingQuestion = null
    mock.hasActiveTask = false
    mock.answerCalls = []
    mock.runTaskCalls = []
    mock.stopCalls = []
    mock.requests.length = 0
    mock.notifications.length = 0
    mock.bubbles.length = 0
    mock.wakeCalls = 0
    mock.wakeGate = null
  })

  it('runs ordinary chat through the shared Agent kernel', async () => {
    mock.requests.length = 0
    fakeKnowledge.search.mockClear()
    mock.replies = [
      { content: 'chat' },
      { content: '这是 Agent 聊天回复' }
    ]
    const handler = mock.handlers.get('console:chat:send')
    expect(typeof handler).toBe('function')
    const result = await handler({}, [{ role: 'user', content: '陪我聊聊' }], 'chat')
    expect(result.ok).toBe(true)
    expect(result.route).toBe('chat')
    expect(result.content).toBe('这是 Agent 聊天回复')
    expect(result.debug.calls.map((c: any) => c.stage)).toEqual(['chat-intent', 'chat-reply'])
    expect(mock.requests).toHaveLength(2)
    expect(mock.requests[0].opts.route).toBe('intent')
    expect(mock.requests[1].opts.route).toBe('chat')
    expect(JSON.stringify(result)).not.toContain('agent_finish')
  })

  it('waits for the wake animation before showing a chat reply bubble', async () => {
    mock.replies = [{ content: 'chat' }, { content: '醒了再回你' }]
    let release = () => {}
    mock.wakeGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const handler = mock.handlers.get('console:chat:send')
    const pending = handler({}, [{ role: 'user', content: '在吗' }], 'chat')

    await waitUntil(() => mock.requests.length === 2)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mock.wakeCalls).toBe(1)
    expect(mock.bubbles).toEqual([])

    release()
    const result = await pending
    expect(result.content).toBe('醒了再回你')
    expect(mock.bubbles[0]).toBe('醒了再回你')
  })

  it('waits for the wake animation before starting a task from chat', async () => {
    const taskText = '打开记事本，在记事本里输入一段话，具体内容先问我，不要自己编。'
    mock.replies = [{ content: 'task' }]
    let release = () => {}
    mock.wakeGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const handler = mock.handlers.get('console:chat:send')
    const pending = handler({}, [{ role: 'user', content: taskText }], 'chat')

    await waitUntil(() => mock.requests.length === 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mock.wakeCalls).toBe(1)
    expect(mock.runTaskCalls).toEqual([])

    release()
    const result = await pending
    expect(result.task?.ok).toBe(true)
    expect(mock.runTaskCalls).toEqual([taskText])
  })

  it('executes a read-only knowledge tool inside chat mode and returns the final reply', async () => {
    mock.requests.length = 0
    fakeKnowledge.search.mockClear()
    mock.replies = [
      { content: 'chat' },
      {
        content: '',
        toolCalls: [
          { id: 'k1', name: 'knowledge_search', argsText: '{"query":"测试知识"}' }
        ]
      },
      { content: '知识库里的答复' }
    ]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler({}, [{ role: 'user', content: '查一下知识库' }], 'chat')
    expect(result.ok).toBe(true)
    expect(result.content).toBe('知识库里的答复')
    expect(result.debug.calls.map((c: any) => c.stage)).toEqual([
      'chat-intent',
      'chat-tool',
      'chat-reply'
    ])
    expect(mock.requests).toHaveLength(3)
    expect(mock.requests[1].opts.tools.map((t: any) => t.function.name)).toContain(
      'knowledge_search'
    )
    expect(fakeKnowledge.search).toHaveBeenCalled()
    expect(fakeKnowledge.search.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('routes a waiting-task answer through the context-aware classification', async () => {
    mock.pendingQuestion = { taskId: 'task-1', question: '要用哪个文件？' }
    mock.replies = [{ content: 'answer' }]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler({}, [{ role: 'user', content: '第二个' }], 'chat')
    expect(result.ok).toBe(true)
    expect(result.taskAnswer).toBe(true)
    expect(mock.answerCalls).toEqual(['第二个'])
    expect(mock.requests).toHaveLength(1)
    expect(mock.requests[0].opts.route).toBe('intent')
    expect(String(mock.requests[0].messages[0].content)).toContain('任务正在等待回答')
    expect(String(mock.requests[0].messages[0].content)).toContain('要用哪个文件？')
    const intentEvent = mock.notifications.find(
      (n) => n.channel === 'console:chat:message' && n.payload.type === 'intent'
    )
    expect(intentEvent?.payload.debug.calls[0].stage).toBe('chat-intent')
  })

  it('treats a new task instruction as a task even while a task is waiting', async () => {
    mock.pendingQuestion = { taskId: 'task-1', question: '要用哪个文件？' }
    const text = '打开记事本，在记事本里输入一段话，具体内容先问我，不要自己编。'
    mock.replies = [{ content: 'task' }]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler({}, [{ role: 'user', content: text }], 'chat')
    expect(result.ok).toBe(true)
    expect(result.taskAnswer).toBeUndefined()
    expect(mock.answerCalls).toEqual([])
    expect(mock.pendingQuestion).toEqual({ taskId: 'task-1', question: '要用哪个文件？' })
    expect(mock.runTaskCalls).toEqual([text])
    expect(mock.requests.map((r: any) => r.opts.route)).toEqual(['intent'])
    expect(String(mock.requests[0].messages[0].content)).toContain('任务正在等待回答')
    const intentEvent = mock.notifications.find(
      (n) => n.channel === 'console:chat:message' && n.payload.type === 'intent'
    )
    expect(intentEvent?.payload.debug.calls[0].stage).toBe('chat-intent')
  })

  it('passes recent chat context to the old task when the answer uses a reference', async () => {
    mock.pendingQuestion = { taskId: 'task-1', question: '主人要往记事本里写啥呀？' }
    mock.hasActiveTask = true
    mock.replies = [{ content: 'answer' }]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler(
      {},
      [
        { role: 'user', content: '你有什么想写的吗？' },
        {
          role: 'assistant',
          content: '我没什么正经想写的，就想写一句“别熬太晚了”'
        },
        { role: 'assistant', content: '要不就写这个吧，你觉得呢' },
        { role: 'user', content: '那就写这个吧' }
      ],
      'chat'
    )
    expect(result.taskAnswer).toBe(true)
    expect(mock.requests).toHaveLength(1)
    const intentRequest = mock.requests[0]
    expect(intentRequest.opts.route).toBe('intent')
    expect(String(intentRequest.messages[0].content)).toContain('任务正在等待回答')
    expect(String(intentRequest.messages[0].content)).toContain('别熬太晚了')
    expect(intentRequest.messages[1]).toEqual({ role: 'user', content: '那就写这个吧' })
    expect(mock.answerCalls).toHaveLength(1)
    expect(mock.answerCalls[0]).toContain('那就写这个吧')
    expect(mock.answerCalls[0]).toContain('最近聊天上下文')
    expect(mock.answerCalls[0]).toContain('别熬太晚了')
  })

  it('stops the waiting task when the intent classifier says stop', async () => {
    mock.pendingQuestion = { taskId: 'task-1', question: '要用哪个文件？' }
    mock.hasActiveTask = true
    mock.replies = [{ content: 'stop' }]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler({}, [{ role: 'user', content: '停止吧' }], 'chat')
    expect(result.ok).toBe(true)
    expect(result.taskStopped).toBe(true)
    expect(result.content).toBe('已停止当前任务')
    expect(mock.stopCalls).toHaveLength(1)
    expect(mock.answerCalls).toEqual([])
    expect(mock.runTaskCalls).toEqual([])
    expect(mock.pendingQuestion).toBeNull()
    expect(mock.requests.map((r: any) => r.opts.route)).toEqual(['intent'])
    const intentRequest = mock.requests.find((r: any) => r.opts.route === 'intent')
    expect(String(intentRequest.messages[0].content)).toContain('任务正在等待回答')
    const history = await mock.handlers.get('console:chat:history')!({}, 30)
    expect(
      history.items.some(
        (item: any) => item.role === 'assistant' && item.content === '已停止当前任务'
      )
    ).toBe(true)
  })

  it('stops a running task without a pending question', async () => {
    mock.hasActiveTask = true
    mock.replies = [{ content: 'stop' }]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler({}, [{ role: 'user', content: '停止吧' }], 'chat')
    expect(result.ok).toBe(true)
    expect(result.taskStopped).toBe(true)
    expect(result.content).toBe('已停止当前任务')
    expect(mock.stopCalls).toEqual(['stop'])
    expect(mock.runTaskCalls).toEqual([])
    expect(mock.requests.map((r: any) => r.opts.route)).toEqual(['intent'])
  })

  it('treats a stop label as ordinary chat when no task is active', async () => {
    mock.replies = [{ content: 'stop' }, { content: '现在没有在跑的任务。' }]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler({}, [{ role: 'user', content: '停止吧' }], 'chat')
    expect(result.ok).toBe(true)
    expect(result.taskStopped).toBeUndefined()
    expect(result.content).toBe('现在没有在跑的任务。')
    expect(mock.stopCalls).toEqual([])
    expect(mock.requests.map((r: any) => r.opts.route)).toEqual(['intent', 'chat'])
    expect(String(mock.requests[0].messages[0].content)).not.toContain('当前有任务正在进行')
  })

  it('treats an answer label as ordinary chat when nothing is waiting', async () => {
    mock.replies = [{ content: 'answer' }, { content: '那我们就普通聊聊。' }]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler({}, [{ role: 'user', content: '那就写这个吧' }], 'chat')
    expect(result.ok).toBe(true)
    expect(result.taskAnswer).toBeUndefined()
    expect(result.content).toBe('那我们就普通聊聊。')
    expect(mock.answerCalls).toEqual([])
    expect(mock.requests.map((r: any) => r.opts.route)).toEqual(['intent', 'chat'])
    expect(String(mock.requests[0].messages[0].content)).not.toContain('【待回答问题】')
  })

  it('stops through bubble-style input and emits the stop confirmation', async () => {
    mock.pendingQuestion = { taskId: 'task-1', question: '要用哪个文件？' }
    mock.hasActiveTask = true
    mock.replies = [{ content: 'stop' }]
    const result = await chatCtl.routeInput('停止吧')
    expect(result.taskStopped).toBe(true)
    expect(mock.stopCalls).toEqual(['stop'])
    const live = mock.notifications
      .filter((n) => n.channel === 'console:chat:message')
      .map((n) => n.payload)
    expect(live[0]).toEqual({ type: 'user', content: '停止吧' })
    expect(live.some((ev) => ev.type === 'intent')).toBe(true)
    const last = live[live.length - 1]
    expect(last?.type).toBe('assistant')
    expect(last?.result?.content).toBe('已停止当前任务')
  })

  it('keeps ordinary chat separate while a task is waiting for an answer', async () => {
    mock.pendingQuestion = { taskId: 'task-1', question: '要用哪个文件？' }
    mock.replies = [{ content: 'chat' }, { content: '先聊会儿，任务还等着' }]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler({}, [{ role: 'user', content: '今天天气怎么样' }], 'chat')
    expect(result.ok).toBe(true)
    expect(result.content).toBe('先聊会儿，任务还等着')
    expect(result.taskAnswer).toBeUndefined()
    expect(mock.answerCalls).toEqual([])
    expect(mock.pendingQuestion).toEqual({ taskId: 'task-1', question: '要用哪个文件？' })
    expect(mock.requests.map((r: any) => r.opts.route)).toEqual(['intent', 'chat'])
  })

  it('lets the dedicated console answer entry bypass classification', async () => {
    mock.pendingQuestion = { taskId: 'task-1', question: '要用哪个文件？' }
    const answerHandler = mock.handlers.get('console:chat:answer')
    expect(typeof answerHandler).toBe('function')
    const result = await answerHandler({}, '用第二个')
    expect(result.ok).toBe(true)
    expect(result.taskAnswer).toBe(true)
    expect(mock.answerCalls).toEqual(['用第二个'])
    expect(mock.pendingQuestion).toBeNull()
    expect(mock.requests).toHaveLength(0)
  })

  it('routes bubble-style input through automatic answer/chat classification', async () => {
    mock.pendingQuestion = { taskId: 'task-1', question: '要用哪个文件？' }
    mock.replies = [{ content: 'chat' }, { content: '气泡里也能正常聊天' }]
    const result = await chatCtl.routeInput('今天有点累，先聊两句')
    expect(result.ok).toBe(true)
    expect(result.content).toBe('气泡里也能正常聊天')
    expect(mock.answerCalls).toEqual([])
    expect(mock.pendingQuestion).toEqual({ taskId: 'task-1', question: '要用哪个文件？' })
    expect(mock.requests.map((r: any) => r.opts.route)).toEqual(['intent', 'chat'])
    const live = mock.notifications
      .filter((n) => n.channel === 'console:chat:message')
      .map((n) => n.payload)
    expect(live).toHaveLength(3)
    expect(live[0]).toEqual({ type: 'user', content: '今天有点累，先聊两句' })
    expect(live[1].type).toBe('intent')
    expect(live[1].content).toBe('今天有点累，先聊两句')
    expect(live[1].debug.calls.map((c: any) => c.stage)).toEqual(['chat-intent'])
    expect(live[2].type).toBe('assistant')
    expect(live[2].result.content).toBe('气泡里也能正常聊天')
    expect(live[2].result.debug.calls.map((c: any) => c.stage)).toEqual([
      'chat-intent',
      'chat-reply'
    ])
  })

  it('lets bubble-style input answer a waiting task', async () => {
    mock.pendingQuestion = { taskId: 'task-1', question: '要用哪个文件？' }
    mock.replies = [{ content: 'answer' }]
    const result = await chatCtl.routeInput('第二个')
    expect(result.taskAnswer).toBe(true)
    expect(mock.answerCalls[0]).toContain('第二个')
    expect(mock.answerCalls[0]).toContain('最近聊天上下文')
    expect(mock.pendingQuestion).toBeNull()
    expect(mock.requests).toHaveLength(1)
    const live = mock.notifications
      .filter((n) => n.channel === 'console:chat:message')
      .map((n) => n.payload)
    expect(live).toHaveLength(2)
    expect(live[0]).toEqual({ type: 'user', content: '第二个' })
    expect(live[1].type).toBe('intent')
    expect(live[1].debug.calls.map((c: any) => c.stage)).toEqual(['chat-intent'])
  })

  it('does not push duplicate user/assistant events for console-originated sends', async () => {
    mock.replies = [{ content: 'chat' }, { content: '控制台自己发的回复' }]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler({}, [{ role: 'user', content: '从控制台发送' }], 'chat')
    expect(result.ok).toBe(true)
    const live = mock.notifications
      .filter((n) => n.channel === 'console:chat:message')
      .map((n) => n.payload)
    expect(live.some((ev) => ev.type === 'user' || ev.type === 'assistant')).toBe(false)
    expect(live.some((ev) => ev.type === 'intent')).toBe(true)
    expect(live.find((ev) => ev.type === 'intent')?.debug?.calls?.[0]?.stage).toBe('chat-intent')
  })

  it('stores intent judgment debug on the user message and filters it from assistant history', async () => {
    const text = `意图判断挂载测试-${Date.now()}`
    const reply = `意图判断挂载回复-${Date.now()}`
    mock.replies = [{ content: 'chat' }, { content: reply }]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler({}, [{ role: 'user', content: text }], 'chat')
    expect(result.ok).toBe(true)
    const history = await mock.handlers.get('console:chat:history')!({}, 80)
    expect(history.ok).toBe(true)
    const userItem = history.items.find((x: any) => x.role === 'user' && x.content === text)
    const assistantItem = history.items.find(
      (x: any) => x.role === 'assistant' && x.content === reply
    )
    expect(userItem?.debug?.calls?.[0]?.stage).toBe('chat-intent')
    expect(
      assistantItem?.debug?.calls?.some((call: any) => call.stage === 'chat-intent')
    ).toBe(false)
    expect(assistantItem?.debug?.calls?.some((call: any) => call.stage === 'chat-reply')).toBe(
      true
    )
  })

  it('uses the vision chain for vision calls and passes images to the request layer', async () => {
    mock.replies = [{ content: '看到了' }]
    const image = {
      dataUrl: 'data:image/png;base64,AAAA',
      mediaType: 'image/png',
      path: 'C:/runs/observe.png',
      width: 400,
      height: 300
    }
    const result = await chatCtl.callModel(
      [{ role: 'user', content: '看这张图', images: [image] }],
      { route: 'vision', maxTokens: 64 }
    )
    expect(result.route).toBe('vision')
    expect(chatCtl.hasVisionModel()).toBe(true)
    expect(mock.requests).toHaveLength(1)
    expect(mock.requests[0].opts.route).toBe('vision')
    expect(mock.requests[0].provider.id).toBe('mock-vision')
    expect(mock.requests[0].messages[0].images[0].dataUrl).toBe(image.dataUrl)
  })

  it('records external interaction/proactive entries and notifies the console', () => {
    const userEntry = chatCtl.recordChatEntry({
      role: 'user',
      content: '（戳了戳你）',
      source: 'interaction'
    })
    const assistantEntry = chatCtl.recordChatEntry({
      role: 'assistant',
      content: '干嘛老是戳我',
      source: 'monologue'
    })
    expect(userEntry.ok).toBe(true)
    expect(assistantEntry.ok).toBe(true)
    const events = mock.notifications
      .filter((item: any) => item.channel === 'console:chat:message')
      .map((item: any) => item.payload)
    expect(events).toContainEqual({ type: 'user', content: '（戳了戳你）' })
    expect(
      events.some(
        (event: any) =>
          event?.type === 'assistant' &&
          event?.result?.content === '干嘛老是戳我' &&
          event?.result?.source === 'monologue'
      )
    ).toBe(true)
  })

  it('persists a voice message audio reference with the user chat message', async () => {
    const { saveVoiceMessageAudio } = await import('../app/core/voice-message-store.mjs')
    const samples = new Int16Array(1600)
    const wav = Buffer.alloc(44 + samples.length * 2)
    wav.write('RIFF', 0, 'ascii')
    wav.writeUInt32LE(36 + samples.length * 2, 4)
    wav.write('WAVE', 8, 'ascii')
    wav.write('fmt ', 12, 'ascii')
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(16000, 24)
    wav.writeUInt32LE(32000, 28)
    wav.writeUInt16LE(2, 32)
    wav.writeUInt16LE(16, 34)
    wav.write('data', 36, 'ascii')
    wav.writeUInt32LE(samples.length * 2, 40)
    const audio = saveVoiceMessageAudio(wav.toString('base64'))
    mock.replies = [{ content: 'chat' }, { content: '听到语音了' }]
    const handler = mock.handlers.get('console:chat:send')
    const result = await handler?.(
      {},
      [{ role: 'user', content: '语音消息测试-唯一', audio }],
      'chat'
    )
    expect(result.ok).toBe(true)
    const store = await import('../app/stores/memory-store.mjs')
    const item = store
      .recentChatMessages(50)
      .find((row: any) => row.content === '语音消息测试-唯一')
    expect(item?.audio).toEqual(audio)
    const voiceStore = await import('../app/core/voice-message-store.mjs')
    expect(voiceStore.voiceMessageFileExists(audio)).toBe(true)
  })
})
