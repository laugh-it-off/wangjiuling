import { describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>()
}))

vi.mock('electron', () => ({
  ipcMain: {
    on: (name: string, fn: (...args: any[]) => any) => mock.handlers.set(name, fn)
  }
}))

vi.mock('../app/stores/mood.mjs', () => ({
  bumpMood: () => {},
  touchCare: () => {},
  recordCare: () => 0,
  nextTouchMoodGain: () => 0
}))

import { initInteraction } from '../app/features/interaction.mjs'

describe('pet interaction replies', () => {
  it('still answers clicks when a sprite has no click face animations', async () => {
    const petPlay = vi.fn()
    const generateInteractionReply = vi.fn(async () => '嗯？')
    const maybeBubbleFor = vi.fn()
    const showBubble = vi.fn()
    initInteraction({
      behaviorCtl: {
        hasAnim: () => false,
        isAnimBusy: () => false,
        wakeUp: () => {},
        petPlay
      },
      monologueCtl: { generateInteractionReply, maybeBubbleFor },
      skinCtl: {
        getCurrentSkin: () => ({ renderer: 'sprite', anims: { 'state.idle': {} } })
      },
      bubbleCtl: { showBubble },
      settingsCtl: { getInteractionModelEnabled: () => true }
    })
    const handler = mock.handlers.get('pet:interact')
    expect(handler).toBeTypeOf('function')
    await handler?.({})
    await Promise.resolve()
    expect(generateInteractionReply).toHaveBeenCalledWith('click', '')
    expect(showBubble).toHaveBeenCalledWith('嗯？', 3200, false, 2)
    expect(petPlay).not.toHaveBeenCalled()
  })

  it('uses the offline click bubble when no model reply is available', async () => {
    const petPlay = vi.fn()
    const generateInteractionReply = vi.fn(async () => null)
    const maybeBubbleFor = vi.fn(() => '嗯？')
    const showBubble = vi.fn()
    initInteraction({
      behaviorCtl: {
        hasAnim: () => false,
        isAnimBusy: () => false,
        wakeUp: () => {},
        petPlay
      },
      monologueCtl: { generateInteractionReply, maybeBubbleFor },
      skinCtl: {
        getCurrentSkin: () => ({
          renderer: 'sprite',
          anims: { 'state.idle': {} },
          actions: { core: { click: [] } }
        })
      },
      bubbleCtl: { showBubble },
      settingsCtl: { getInteractionModelEnabled: () => false }
    })
    const handler = mock.handlers.get('pet:interact')
    await handler?.({})
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(maybeBubbleFor).toHaveBeenCalledWith('interaction.click', true)
  })

  it('passes the selected click animation label to the interaction model', async () => {
    const petPlay = vi.fn()
    const generateInteractionReply = vi.fn(async () => '推一下眼镜……你点我干嘛')
    const maybeBubbleFor = vi.fn()
    const showBubble = vi.fn()
    initInteraction({
      behaviorCtl: {
        hasAnim: (sem: string) => sem === 'click.glasses',
        isAnimBusy: () => false,
        wakeUp: () => {},
        petPlay
      },
      monologueCtl: { generateInteractionReply, maybeBubbleFor },
      skinCtl: {
        getCurrentSkin: () => ({
          renderer: 'sprite',
          anims: {
            'state.idle': {},
            'click.glasses': {
              file: 'webm/点击回应-推眼镜浅笑.webm',
              label: '推眼镜浅笑'
            }
          },
          actions: { core: { click: ['click.glasses'] } }
        })
      },
      bubbleCtl: { showBubble },
      settingsCtl: { getInteractionModelEnabled: () => true }
    })
    const handler = mock.handlers.get('pet:interact')
    await handler?.({})
    await Promise.resolve()
    expect(petPlay).toHaveBeenCalledWith(
      'click.glasses',
      expect.objectContaining({ silentBubble: true })
    )
    expect(generateInteractionReply).toHaveBeenCalledWith('click', '推眼镜浅笑')
  })

  it('records the click action and reply into chat history', async () => {
    const petPlay = vi.fn()
    const generateInteractionReply = vi.fn(async () => '戳我干嘛呀')
    const maybeBubbleFor = vi.fn()
    const showBubble = vi.fn()
    const recordChatEntry = vi.fn(() => ({ ok: true, id: 77 }))
    const onUserEngagement = vi.fn()
    initInteraction({
      behaviorCtl: {
        hasAnim: () => false,
        isAnimBusy: () => false,
        wakeUp: () => {},
        petPlay
      },
      monologueCtl: { generateInteractionReply, maybeBubbleFor },
      skinCtl: {
        getCurrentSkin: () => ({ renderer: 'sprite', anims: { 'state.idle': {} } })
      },
      bubbleCtl: { showBubble },
      settingsCtl: { getInteractionModelEnabled: () => true },
      recordChatEntry,
      onUserEngagement
    })
    const handler = mock.handlers.get('pet:interact')
    await handler?.({})
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(generateInteractionReply).toHaveBeenCalledWith('click', '', { excludeMessageId: 77 })
    expect(recordChatEntry).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ role: 'user', content: '（戳了戳你）', source: 'interaction' })
    )
    expect(recordChatEntry).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ role: 'assistant', content: '戳我干嘛呀', source: 'interaction' })
    )
    expect(onUserEngagement).toHaveBeenCalled()
  })

  it('uses the configured click group instead of the legacy click list', async () => {
    const petPlay = vi.fn()
    const generateInteractionReply = vi.fn(async () => '好呀')
    const maybeBubbleFor = vi.fn()
    const showBubble = vi.fn()
    initInteraction({
      behaviorCtl: {
        hasAnim: (sem: string) => sem === 'click.wave',
        isAnimBusy: () => false,
        wakeUp: () => {},
        petPlay
      },
      monologueCtl: { generateInteractionReply, maybeBubbleFor },
      skinCtl: {
        getCurrentSkin: () => ({
          renderer: 'sprite',
          anims: {
            'state.idle': { file: 'actions/idle.webm' },
            'click.wave': { file: 'actions/wave.webm', label: '挥手' }
          },
          actions: { core: { click: ['click.wave'] }, customActions: [] }
        })
      },
      bubbleCtl: { showBubble },
      settingsCtl: { getInteractionModelEnabled: () => true }
    })
    const handler = mock.handlers.get('pet:interact')
    await handler?.({})
    await Promise.resolve()

    expect(petPlay).toHaveBeenCalledWith('click.wave', expect.objectContaining({ silentBubble: true }))
    expect(generateInteractionReply).toHaveBeenCalledWith('click', '挥手')
  })
})
