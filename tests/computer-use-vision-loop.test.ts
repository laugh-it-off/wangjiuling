import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import { runComputerUse } from '../app/features/computer-use.mjs'
import { SEED } from '../src/knowledge/seed.js'

vi.mock('../dist/hands/ocr.js', () => ({
  ocrImage: async () => ({ ok: true, text: '' })
}))

const notepad = SEED.find((x: any) => x.id === 'notepad')!
const lol = SEED.find((x: any) => x.id === 'lol')!

const tempDirs: string[] = []
function tempRuns(): string {
  const dir = path.join(
    process.cwd(),
    '.tmp',
    `test-cua-vision-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
  )
  fs.mkdirSync(dir, { recursive: true })
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  }
})

const shotBuffer = (() => {
  const canvas = createCanvas(400, 300)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, 400, 300)
  return canvas.toBuffer('image/png')
})()

const notepadWindow = {
  hwnd: 42,
  title: '无标题 - 记事本',
  process: 'Notepad',
  class: 'Notepad',
  rect: { x: 0, y: 0, w: 800, h: 600 }
}
const lolWindow = {
  hwnd: 77,
  title: 'League of Legends',
  process: 'LeagueClientUx',
  class: 'RCLIENT',
  rect: { x: 0, y: 0, w: 1280, h: 720 }
}
const documentElement = {
  role: 'Document',
  name: '文本编辑器',
  automationId: '',
  className: 'Edit',
  enabled: true,
  rect: { x: 10, y: 10, w: 400, h: 300 }
}

function fakeHands({
  window,
  elements = [],
  value = ''
}: {
  window: any
  elements?: any[]
  value?: string
}) {
  return {
    foreground: async () => window,
    screenshot: async (opts: any = {}) => {
      if (opts.path) fs.writeFileSync(opts.path, shotBuffer)
      return { ok: true, path: opts.path, width: 400, height: 300 }
    },
    elements: async () => ({ elements }),
    getValue: async () => ({ ok: true, value }),
    windows: async () => [window],
    click: async () => ({ ok: true }),
    type: async () => ({ ok: true }),
    key: async () => ({ ok: true }),
    move: async () => ({ ok: true }),
    scroll: async () => ({ ok: true }),
    drag: async () => ({ ok: true }),
    clipboardGet: async () => ({ ok: true, text: '' }),
    clipboardSet: async () => ({ ok: true })
  }
}

function call(name: string, args: object = {}) {
  return { name, argsText: JSON.stringify(args) }
}

function fakeChat({
  vision = [],
  text = [],
  visionAvailable = true
}: {
  vision?: any[]
  text?: any[]
  visionAvailable?: boolean
} = {}) {
  const requests: any[] = []
  return {
    requests,
    getModelEnabled: () => true,
    hasRunnableModel: () => true,
    hasVisionModel: () => visionAvailable,
    resultModelLabel: (r: any) => r?.name || 'mock',
    callModel: async (messages: any[], opts: any = {}) => {
      const route = String(opts.route || 'chat')
      requests.push({ route, messages, tools: Array.isArray(opts.tools) ? opts.tools : [], opts })
      const queue = route === 'vision' ? vision : text
      const reply = queue.length ? queue.shift() : null
      if (!reply) throw new Error(`unexpected ${route} model call`)
      if (reply.offline) {
        return {
          ok: true,
          offline: true,
          offlineReason: reply.offlineReason || 'all-failed',
          error: reply.error || '视觉模型不可用',
          content: '',
          toolCalls: [],
          attempts: [{ id: 'mock', name: 'mock', ok: false, error: reply.error || '视觉模型不可用' }]
        }
      }
      return {
        ok: true,
        offline: false,
        content: reply.content || '',
        toolCalls: reply.toolCalls || [],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
        modelId: 'mock',
        model: 'mock',
        name: route === 'vision' ? 'mock-vision' : 'mock-text',
        maxTokens: 8192,
        latencyMs: 1,
        attempts: [{ id: 'mock', name: 'mock', ok: true }]
      }
    }
  }
}

async function runCase({
  targets,
  hands,
  chat
}: {
  targets: any[]
  hands: any
  chat: any
}) {
  return runComputerUse({
    task: '测试视觉观察',
    taskId: 'vision-test',
    runsDir: tempRuns(),
    targets,
    hands,
    chat,
    budget: { actions: 5, minutes: 1, modelCalls: 10, noProgress: 3 },
    askExplicit: async () => true
  })
}

describe('computer use vision loop', () => {
  it('uses vision for a game target and strips base64 from the saved calls', async () => {
    const chat = fakeChat({
      vision: [{ toolCalls: [call('computer_done', { summary: '已确认游戏窗口', evidence: 'League of Legends' })] }]
    })
    const result = await runCase({
      targets: [lol],
      hands: fakeHands({ window: lolWindow }),
      chat
    })
    expect(result.outcome).toBe('done')
    expect(chat.requests).toHaveLength(1)
    const request = chat.requests[0]
    expect(request.route).toBe('vision')
    expect(request.messages[1].content).toContain('本轮观察方式：视觉')
    expect(request.messages[1].images).toHaveLength(1)
    expect(request.messages[1].images[0].dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    expect(request.tools.some((tool: any) => tool.function?.name === 'computer_look')).toBe(false)
    expect(result.stats.visionCalls).toBe(1)
    expect(result.stats.visionImages).toBe(1)
    expect(result.stats.visionFailures).toBe(0)
    const savedCall = result.modelCallsDebug[0]
    expect(savedCall.route).toBe('vision')
    expect(savedCall.observationMode).toBe('vision')
    expect(savedCall.imageCount).toBe(1)
    expect(savedCall.messages[1].images[0].path).toBeTruthy()
    expect(savedCall.messages[1].images[0].width).toBe(400)
    expect(savedCall.messages[1].images[0].dataUrl).toBeUndefined()
    expect(JSON.stringify(result.modelCallsDebug)).not.toContain('data:image')
  })

  it('switches to vision when UIA and OCR have nothing readable', async () => {
    const chat = fakeChat({
      vision: [{ toolCalls: [call('computer_done', { summary: '已确认窗口', evidence: '无标题 - 记事本' })] }]
    })
    const result = await runCase({
      targets: [notepad],
      hands: fakeHands({ window: notepadWindow }),
      chat
    })
    expect(result.outcome).toBe('done')
    expect(chat.requests[0].route).toBe('vision')
    expect(result.rounds[0].observationMode).toBe('vision')
    expect(result.rounds[0].vision.decisionReason).toBe('text-insufficient')
  })

  it('lets the text model request a look and then sends the image', async () => {
    const chat = fakeChat({
      text: [{ toolCalls: [call('computer_look')] }],
      vision: [{ toolCalls: [call('computer_done', { summary: '已确认文本编辑器', evidence: '文本编辑器' })] }]
    })
    const result = await runCase({
      targets: [notepad],
      hands: fakeHands({ window: notepadWindow, elements: [documentElement] }),
      chat
    })
    expect(result.outcome).toBe('done')
    expect(chat.requests.map((r) => r.route)).toEqual(['chat', 'vision'])
    expect(chat.requests[0].messages[1].images).toBeUndefined()
    expect(chat.requests[0].tools.some((tool: any) => tool.function?.name === 'computer_look')).toBe(true)
    expect(chat.requests[1].messages[1].images).toHaveLength(1)
    expect(chat.requests[1].tools.some((tool: any) => tool.function?.name === 'computer_look')).toBe(false)
    expect(result.stats.visionCalls).toBe(1)
  })

  it('never attaches an image when a password field is detected', async () => {
    const chat = fakeChat({
      text: [{ toolCalls: [call('computer_done', { summary: '已确认窗口', evidence: '无标题 - 记事本' })] }]
    })
    const result = await runCase({
      targets: [notepad],
      hands: fakeHands({
        window: notepadWindow,
        elements: [{ ...documentElement, name: '密码', automationId: 'password-box' }]
      }),
      chat
    })
    expect(result.outcome).toBe('done')
    expect(chat.requests[0].route).toBe('chat')
    expect(chat.requests[0].messages[1].images).toBeUndefined()
    expect(chat.requests[0].tools.some((tool: any) => tool.function?.name === 'computer_look')).toBe(false)
    expect(result.rounds[0].observation.imageAllowed).toBe(false)
    expect(result.rounds[0].observation.imageBlockedReason).toBe('password-field')
    expect(result.stats.visionCalls).toBe(0)
  })

  it('keeps text mode when no vision model is configured', async () => {
    const chat = fakeChat({
      text: [{ toolCalls: [call('computer_done', { summary: '已确认游戏窗口', evidence: 'League of Legends' })] }],
      visionAvailable: false
    })
    const result = await runCase({
      targets: [lol],
      hands: fakeHands({ window: lolWindow }),
      chat
    })
    expect(result.outcome).toBe('done')
    expect(chat.requests[0].route).toBe('chat')
    expect(chat.requests[0].messages[1].images).toBeUndefined()
    expect(result.stats.visionCalls).toBe(0)
  })

  it('falls back to text for the round when the vision call fails', async () => {
    const chat = fakeChat({
      vision: [{ offline: true, error: 'vision down' }],
      text: [{ toolCalls: [call('computer_done', { summary: '已确认游戏窗口', evidence: 'League of Legends' })] }]
    })
    const result = await runCase({
      targets: [lol],
      hands: fakeHands({ window: lolWindow }),
      chat
    })
    expect(result.outcome).toBe('done')
    expect(chat.requests.map((r) => r.route)).toEqual(['vision', 'chat'])
    expect(chat.requests[1].messages[1].images).toBeUndefined()
    expect(result.stats.visionCalls).toBe(1)
    expect(result.stats.visionFailures).toBe(1)
    expect(result.stats.visionFallbacks).toBe(1)
    expect(result.stats.visionDisabled).toBe(false)
    expect(result.rounds[0].observationMode).toBe('text')
    expect(result.rounds[0].vision.fallback).toBe(true)
  })

  it('disables vision for the rest of the task after two consecutive failures', async () => {
    const chat = fakeChat({
      vision: [{ offline: true, error: 'vision down' }, { offline: true, error: 'vision down again' }],
      text: [
        { toolCalls: [call('computer_wait', { ms: 100 })] },
        { toolCalls: [call('computer_done', { summary: '已确认游戏窗口', evidence: 'League of Legends' })] }
      ]
    })
    const result = await runCase({
      targets: [lol],
      hands: fakeHands({ window: lolWindow }),
      chat
    })
    expect(result.outcome).toBe('done')
    expect(chat.requests.map((r) => r.route)).toEqual(['vision', 'chat', 'vision', 'chat'])
    expect(result.stats.visionCalls).toBe(2)
    expect(result.stats.visionFailures).toBe(2)
    expect(result.stats.visionFallbacks).toBe(2)
    expect(result.stats.visionDisabled).toBe(true)
  })
})
