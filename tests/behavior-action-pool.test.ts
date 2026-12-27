import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ screen: {} }))
vi.mock('../app/stores/mood.mjs', () => ({ mood: { energy: 100, mood: 50, bond: 50 } }))
vi.mock('../app/stores/schedule.mjs', () => ({ currentPhase: () => 'awake' }))

import { initBehavior } from '../app/features/behavior.mjs'

describe('autonomous behavior action pool', () => {
  it('does not pick emote.mutter while doing autonomous actions', () => {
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
          'emote.mutter': { file: 'mutter.webm', loop: false }
        }
      }),
      maybeBubbleFor: () => {},
      getActionFrequency: () => 1
    })

    ctl.getBehavior().nextAt = 0
    ctl.behaviorTick()

    expect(sent.some((item) => item?.semantic === 'emote.mutter')).toBe(false)
  })

  it('does not pick drag feedback while doing autonomous actions', () => {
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
          'emote.dragged': { file: '被鼠标拖拽悬空反馈.webm', loop: false }
        }
      }),
      maybeBubbleFor: () => {},
      getActionFrequency: () => 1
    })

    ctl.getBehavior().nextAt = 0
    ctl.behaviorTick()

    expect(sent.some((item) => item?.semantic === 'emote.dragged')).toBe(false)
  })

  it('does not pick click or collision responses while doing autonomous actions', () => {
    const feedback = [
      'emote.happy',
      'emote.shy',
      'emote.excited',
      'emote.laugh',
      'emote.angry',
      'emote.collide'
    ]
    for (const sem of feedback) {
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
            [sem]: { file: 'response.webm', loop: false }
          }
        }),
        maybeBubbleFor: () => {},
        getActionFrequency: () => 1
      })

      ctl.getBehavior().nextAt = 0
      ctl.behaviorTick()

      expect(sent.some((item) => item?.semantic === sem)).toBe(false)
    }
  })
})
