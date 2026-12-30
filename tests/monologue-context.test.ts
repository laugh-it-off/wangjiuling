import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  listeners: new Map<string, (...args: any[]) => any>(),
  mood: { energy: 80, mood: 80, bond: 100 },
  unanswered: 2,
  recent: [
    { id: 1, role: 'user', content: '第一条：晚上吃什么' },
    { id: 2, role: 'assistant', content: '第二条：随便' },
    { id: 3, role: 'assistant', content: '第三条：主动消息' }
  ] as any[],
  requests: [] as any[]
}))

vi.mock('electron', () => ({
  ipcMain: {
    on: (name: string, fn: (...args: any[]) => any) => mock.listeners.set(name, fn),
    handle: (name: string, fn: (...args: any[]) => any) => mock.handlers.set(name, fn)
  }
}))

vi.mock('../app/stores/mood.mjs', () => ({ mood: mock.mood }))
vi.mock('../app/stores/schedule.mjs', () => ({ currentNightClock: () => false }))
vi.mock('../app/stores/run-files.mjs', () => ({ writeMonologueRun: () => '', writeActionLinesRun: () => '' }))
vi.mock('../app/stores/memory-store.mjs', () => ({
  buildMemoryContext: () => '',
  latestDailySummary: () => null,
  recentChatMessages: () => mock.recent,
  countUnansweredProactiveMessages: () => mock.unanswered
}))
vi.mock('../app/core/time-context.mjs', () => ({ timeContextLine: () => '' }))
vi.mock('../app/core/prompt-store.mjs', () => ({
  getPrompts: () => ({ monologue: '', interaction: '' })
}))
vi.mock('../app/core/prompt-defaults.mjs', () => ({
  DEFAULT_INTERACTION_PROMPT: '',
  DEFAULT_MONOLOGUE_PROMPT: ''
}))

async function setup() {
  vi.resetModules()
  const { initMonologue } = await import('../app/features/monologue.mjs')
  const bubbleCtl = { showBubble: vi.fn() }
  const recordChatEntry = vi.fn()
  const callModel = vi.fn(async (messages: any[]) => {
    mock.requests.push(messages)
    return {
      ok: true,
      content: '怎么一直不说话呀，在忙吗？',
      modelId: 'mock',
      name: '测试模型',
      model: 'mock-model',
      latencyMs: 1,
      usage: {},
      attempts: []
    }
  })
  const ctl = initMonologue({
    log: () => {},
    chat: { getModelEnabled: () => true, callModel },
    bubbleCtl,
    personaPrompt: () => '',
    selfNames: () => [],
    behavior: { busy: false, sleeping: false, animBusy: false },
    petPlay: vi.fn(),
    hasAnim: () => false,
    getInteractionModelEnabled: () => true,
    consoleCtl: { broadcastConsoleState: () => {} },
    recordChatEntry
  })
  return { ctl, bubbleCtl, recordChatEntry, callModel }
}

beforeEach(() => {
  mock.requests = []
  mock.unanswered = 2
  mock.mood.energy = 80
  mock.mood.mood = 80
  mock.mood.bond = 100
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('monologue chat context', () => {
  it('includes recent chat and unanswered state, then saves the proactive message', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-28T02:00:00Z'))
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const { ctl, bubbleCtl, recordChatEntry } = await setup()
    ctl.applyConfig({ innerMonologueMode: 'model' })

    ctl.scheduleChatter()
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

    expect(mock.requests.length).toBe(1)
    const promptText = mock.requests[0].map((m: any) => String(m.content)).join('\n')
    expect(promptText).toContain('最近聊天')
    expect(promptText).toContain('对方：第一条：晚上吃什么')
    expect(promptText).toContain('你：第三条：主动消息')
    expect(promptText).toContain('连续主动发了 2 条消息')
    expect(promptText).toContain('怎么一直不说话')
    expect(bubbleCtl.showBubble).toHaveBeenCalledWith(
      '怎么一直不说话呀，在忙吗？',
      3200,
      false,
      2,
      true
    )
    expect(recordChatEntry).toHaveBeenCalledWith({
      role: 'assistant',
      content: '怎么一直不说话呀，在忙吗？',
      source: 'monologue'
    })
  })

  it('gives the interaction model recent chat context without the just-recorded action', async () => {
    const { ctl } = await setup()

    const reply = await ctl.generateInteractionReply('click', '', { excludeMessageId: 2 })

    expect(reply).toContain('怎么一直不说话')
    const promptText = mock.requests[0].map((m: any) => String(m.content)).join('\n')
    expect(promptText).toContain('最近聊天')
    expect(promptText).toContain('第一条：晚上吃什么')
    expect(promptText).not.toContain('第二条：随便')
    expect(promptText).toContain('第三条：主动消息')
  })
})
