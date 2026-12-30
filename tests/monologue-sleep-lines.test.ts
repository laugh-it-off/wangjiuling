import { describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  mood: { energy: 80, mood: 80, bond: 100 }
}))

vi.mock('electron', () => ({
  ipcMain: {
    on: () => {},
    handle: () => {}
  }
}))

vi.mock('../app/stores/mood.mjs', () => ({ mood: mock.mood }))
vi.mock('../app/stores/schedule.mjs', () => ({ currentNightClock: () => false }))
vi.mock('../app/stores/run-files.mjs', () => ({ writeMonologueRun: () => '', writeActionLinesRun: () => '' }))
vi.mock('../app/stores/memory-store.mjs', () => ({
  buildMemoryContext: () => '',
  latestDailySummary: () => null,
  recentChatMessages: () => [],
  countUnansweredProactiveMessages: () => 0
}))
vi.mock('../app/core/time-context.mjs', () => ({ timeContextLine: () => '' }))
vi.mock('../app/core/prompt-store.mjs', () => ({ getPrompts: () => ({ monologue: '' }) }))
vi.mock('../app/core/prompt-defaults.mjs', () => ({
  DEFAULT_INTERACTION_PROMPT: '',
  DEFAULT_MONOLOGUE_PROMPT: ''
}))

async function setup(kind: 'nap' | 'night') {
  vi.resetModules()
  const { initMonologue } = await import('../app/features/monologue.mjs')
  const bubbleCtl = { showBubble: vi.fn() }
  const ctl = initMonologue({
    log: () => {},
    chat: {},
    bubbleCtl,
    getSleepKind: () => kind,
    behavior: { busy: false, sleeping: false, animBusy: false },
    getInteractionModelEnabled: () => true,
    consoleCtl: { broadcastConsoleState: () => {} }
  })
  return { ctl, bubbleCtl }
}

describe('sleep bubble lines', () => {
  it('does not say 晚安 during a nap', async () => {
    const { ctl, bubbleCtl } = await setup('nap')

    ctl.maybeBubbleFor('state.sleep', true, true)

    const text = bubbleCtl.showBubble.mock.calls[0]?.[0]
    expect(text).toBeTruthy()
    expect(text).not.toContain('晚安')
  })

  it('says 晚安 during night sleep', async () => {
    const { ctl, bubbleCtl } = await setup('night')

    ctl.maybeBubbleFor('state.sleep', true, true)

    const text = bubbleCtl.showBubble.mock.calls[0]?.[0]
    expect(text).toContain('晚安')
  })
})
