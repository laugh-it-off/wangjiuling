import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcMain: {
    on: () => {},
    handle: () => {}
  }
}))
vi.mock('../app/stores/mood.mjs', () => ({ mood: { energy: 80, mood: 80, bond: 50 } }))
vi.mock('../app/stores/schedule.mjs', () => ({ currentNightClock: () => false }))
const { actionRuns } = vi.hoisted(() => ({ actionRuns: [] as any[] }))

vi.mock('../app/stores/run-files.mjs', () => ({
  writeMonologueRun: () => '',
  writeActionLinesRun: (data: any) => {
    actionRuns.push(data)
    return ''
  }
}))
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

async function makeMonologue(extra: Record<string, any> = {}) {
  const { initMonologue } = await import('../app/features/monologue.mjs')
  const bubbleCtl = { showBubble: vi.fn() }
  const ctl = initMonologue({
    log: () => {},
    chat: {},
    bubbleCtl,
    behavior: { busy: false, sleeping: false, animBusy: false },
    petPlay: () => {},
    hasAnim: () => false,
    getInteractionModelEnabled: () => true,
    consoleCtl: { broadcastConsoleState: () => {} },
    ...extra
  })
  return { ctl, bubbleCtl }
}

describe('action line files', () => {
  it('uses generated lines for the current action before static fallback lines', async () => {
    const { ctl, bubbleCtl } = await makeMonologue({
      getActionLines: () => ({ 'custom.abc': ['吃月饼啦'] })
    })
    ctl.maybeBubbleFor('custom.abc', true, true)
    expect(bubbleCtl.showBubble).toHaveBeenCalledWith('吃月饼啦', 2600, false, 2)
  })

  it('uses generated lines for click, drag and sleep before their static fallback lines', async () => {
    const { ctl, bubbleCtl } = await makeMonologue({
      getActionLines: () => ({
        'click.abc': ['点我干嘛'],
        'emote.dragged': ['别拎我'],
        'state.sleep': ['困了，晚安'],
        'state.sleep.end': ['睡醒啦']
      })
    })
    ctl.maybeBubbleFor('click.abc', true, true)
    ctl.maybeBubbleFor('emote.dragged', true, true)
    ctl.maybeBubbleFor('state.sleep', true, true)
    ctl.maybeBubbleFor('state.sleep.end', true, true)
    expect(bubbleCtl.showBubble.mock.calls.map((call: any[]) => call[0])).toEqual([
      '点我干嘛',
      '别拎我',
      '困了，晚安',
      '睡醒啦'
    ])
  })

  it('generates action lines with the chat model and parses JSON', async () => {
    const callModel = vi.fn(async () => ({
      ok: true,
      content: JSON.stringify([
        { semantic: 'custom.abc', lines: ['吃月饼啦', '真香'] }
      ])
    }))
    const { ctl } = await makeMonologue({
      chat: { getModelEnabled: () => true, callModel },
      personaPrompt: () => '是一位安静的桌宠。'
    })
    const result = await ctl.generateActionLines([
      { semantic: 'custom.abc', name: '吃月饼', pools: ['festival'], holidays: ['中秋节'] }
    ], { skinId: 'demo', skinName: '演示形象' })
    expect(result).toMatchObject({ ok: true, generated: 1, total: 1 })
    expect(result.lines['custom.abc']).toEqual(['吃月饼啦', '真香'])
    expect(callModel).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ route: 'chat' })
    )
    const run = actionRuns[actionRuns.length - 1]
    expect(run).toMatchObject({
      skinId: 'demo',
      skinName: '演示形象',
      ok: true,
      totalActions: 1,
      generated: 1,
      attemptCount: 1
    })
    expect(run.calls).toHaveLength(1)
    expect(run.calls[0]).toMatchObject({ batch: 1, ok: true })
    expect(run.calls[0].response).toContain('吃月饼啦')
    expect(run.calls[0].prompt.system).toContain('动作台词生成器')
  })
})
