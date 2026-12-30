import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ screen: {} }))
vi.mock('../app/stores/mood.mjs', () => ({ mood: { energy: 80, mood: 50, bond: 50 } }))
vi.mock('../app/stores/schedule.mjs', () => ({ currentPhase: () => 'awake' }))

import { initBehavior } from '../app/features/behavior.mjs'

function setup(hasMutter = true) {
  const sent: any[] = []
  const win = {
    isDestroyed: () => false,
    webContents: { send: (_channel: string, payload: any) => sent.push(payload) }
  }
  const ctl: any = initBehavior({
    log: () => {},
    getWin: () => win,
    trayCtl: { scheduleTrayMenu: () => {}, buildTrayMenu: () => {} },
    getCurrentSkin: () => ({
      anims: {
        'state.idle': { file: 'idle.webm', loop: true },
        ...(hasMutter ? { 'emote.mutter': { file: 'talk.webm', loop: false } } : {})
      },
      actions: { core: { mutter: hasMutter ? ['emote.mutter'] : [] } }
    }),
    getActionFrequency: () => 1
  })
  return { ctl, sent }
}

describe('speaking animation', () => {
  it('loops the speaking action while speech is active and returns to idle afterwards', () => {
    const { ctl, sent } = setup()
    ctl.startSpeaking()
    expect(sent.at(-1)).toMatchObject({
      op: 'play',
      semantic: 'emote.mutter',
      loop: true,
      hold: true
    })
    ctl.stopSpeaking()
    expect(sent.at(-1)).toMatchObject({ op: 'play', semantic: 'state.idle' })
  })

  it('does nothing when the current skin has no speaking action', () => {
    const { ctl, sent } = setup(false)
    ctl.startSpeaking()
    expect(sent).toHaveLength(0)
  })

  it('skips the speaking animation when another action is already playing', () => {
    const { ctl, sent } = setup()
    ctl.setAnimBusy(true)
    ctl.startSpeaking()
    expect(sent).toHaveLength(0)
    ctl.setAnimBusy(false)
    expect(sent).toHaveLength(0)
  })

  it('replaces the monologue one-shot with the looping speaking action', () => {
    const { ctl, sent } = setup()
    ctl.setCurrentSem('emote.mutter')
    ctl.setAnimBusy(true)
    ctl.startSpeaking()
    expect(sent.at(-1)).toMatchObject({
      op: 'play',
      semantic: 'emote.mutter',
      loop: true,
      hold: true
    })
  })
})
