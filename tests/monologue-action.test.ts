import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  listeners: new Map<string, (...args: any[]) => any>(),
  mood: { energy: 80, mood: 80, bond: 100 },
  unanswered: 0,
  recent: [] as any[]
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
vi.mock('../app/core/prompt-store.mjs', () => ({ getPrompts: () => ({ monologue: '' }) }))
vi.mock('../app/core/prompt-defaults.mjs', () => ({
  DEFAULT_INTERACTION_PROMPT: '',
  DEFAULT_MONOLOGUE_PROMPT: ''
}))

async function setup(hasMutter = true, recordChatEntry = vi.fn()) {
  const { initMonologue } = await import('../app/features/monologue.mjs')
  const petPlay = vi.fn()
  const bubbleCtl = { showBubble: vi.fn() }
  const behavior = { busy: false, sleeping: false, animBusy: false }
  const hasAnim = vi.fn((sem: string) => sem === 'emote.mutter' && hasMutter)
  const ctl = initMonologue({
    log: () => {},
    chat: {},
    bubbleCtl,
    behavior,
    petPlay,
    hasAnim,
    getInteractionModelEnabled: () => true,
    recordChatEntry,
    consoleCtl: { broadcastConsoleState: () => {} }
  })
  return { ctl, petPlay, bubbleCtl, behavior, hasAnim, recordChatEntry }
}

describe('monologue mutter action', () => {
  beforeEach(() => {
    vi.resetModules()
    mock.handlers.clear()
    mock.listeners.clear()
    mock.mood.energy = 80
    mock.mood.mood = 80
    mock.mood.bond = 100
    mock.unanswered = 0
    mock.recent = []
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('plays emote.mutter when the manual monologue test speaks', async () => {
    const { petPlay, bubbleCtl, hasAnim } = await setup()
    const handler = mock.handlers.get('monologue:test')
    expect(handler).toBeTypeOf('function')

    const result = await handler?.({})
    expect(result.ok).toBe(true)
    expect(bubbleCtl.showBubble).toHaveBeenCalled()
    expect(hasAnim).toHaveBeenCalledWith('emote.mutter')
    expect(petPlay).toHaveBeenCalledWith('emote.mutter', { silentBubble: true })
  })

  it('keeps the bubble but skips the action when the current skin has no mutter animation', async () => {
    const { petPlay, bubbleCtl } = await setup(false)
    const handler = mock.handlers.get('monologue:test')

    const result = await handler?.({})
    expect(result.ok).toBe(true)
    expect(bubbleCtl.showBubble).toHaveBeenCalled()
    expect(petPlay).not.toHaveBeenCalled()
  })

  it('plays emote.mutter and saves to chat when automatic chatter fires', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-26T00:00:00Z'))
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const { ctl, petPlay, bubbleCtl, recordChatEntry } = await setup()

    ctl.scheduleChatter()
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

    expect(bubbleCtl.showBubble).toHaveBeenCalled()
    expect(petPlay).toHaveBeenCalledWith('emote.mutter', { silentBubble: true })
    expect(recordChatEntry).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'assistant', source: 'monologue' })
    )
  })

  it('stops proactive chatter after three unanswered messages until the user responds', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-26T00:00:00Z'))
    vi.spyOn(Math, 'random').mockReturnValue(0)
    mock.unanswered = 3
    const { ctl, bubbleCtl } = await setup()

    ctl.scheduleChatter()
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000)
    expect(bubbleCtl.showBubble).not.toHaveBeenCalled()

    mock.unanswered = 0
    ctl.noteUserEngagement()
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    expect(bubbleCtl.showBubble).toHaveBeenCalled()
  })

  it('uses a check-in line on the third unanswered proactive message', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-26T00:00:00Z'))
    vi.spyOn(Math, 'random').mockReturnValue(0)
    mock.unanswered = 2
    const { ctl, bubbleCtl } = await setup()

    ctl.scheduleChatter()
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

    const text = bubbleCtl.showBubble.mock.calls[0]?.[0]
    expect(['在吗…', '怎么一直不说话', '还在忙吗', '半天没动静了']).toContain(text)
  })

  it('keeps shared action bubbles free of persona-specific fish wording', async () => {
    const { ctl, bubbleCtl } = await setup()
    for (const sem of ['emote.fish', 'emote.whale', 'emote.bubble', 'emote.happy']) {
      bubbleCtl.showBubble.mockClear()
      ctl.maybeBubbleFor(sem, true, true)
      const text = bubbleCtl.showBubble.mock.calls[0]?.[0]
      expect(text).toBeTruthy()
      expect(text).not.toMatch(/鱼|钓|鲸|吐泡泡|游/)
    }
  })
})
