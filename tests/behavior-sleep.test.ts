import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ screen: {} }))

vi.mock('../app/stores/mood.mjs', () => ({
  mood: { energy: 5, mood: 50, bond: 10 }
}))

vi.mock('../app/stores/schedule.mjs', () => ({
  currentPhase: () => 'awake',
  getSchedule: () => ({})
}))

import { initBehavior } from '../app/features/behavior.mjs'

describe('behavior sleep fallback', () => {
  it('enters sleep and reports state.sleep even without a sleep animation', () => {
    const sent: any[] = []
    const win = {
      isDestroyed: () => false,
      webContents: { send: (_channel: string, payload: any) => sent.push(payload) }
    }
    const ctl: any = initBehavior({
      log: () => {},
      getWin: () => win,
      trayCtl: { scheduleTrayMenu: () => {}, buildTrayMenu: () => {} },
      getCurrentSkin: () => ({ anims: { 'state.idle': { file: 'idle.webm', loop: true } } }),
      maybeBubbleFor: () => {},
      getActionFrequency: () => 1
    })
    ctl.behaviorTick()
    expect(ctl.getBehavior().sleeping).toBe(true)
    expect(sent.some((item) => item?.semantic === 'state.sleep')).toBe(true)
  })

  it('waits for the wake animation before answering speech', async () => {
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
          'state.sleep': { file: 'sleep.webm', loop: true },
          'state.sleep.end': { file: 'wake.webm', loop: false }
        }
      }),
      maybeBubbleFor: () => {},
      getActionFrequency: () => 1
    })
    ctl.behaviorTick()
    expect(ctl.isBehaviorSleeping()).toBe(true)
    ctl.setAnimBusy(true)

    let answered = false
    const ready = ctl.wakeForSpeech().then(() => {
      answered = true
    })
    expect(ctl.getCurrentSem()).toBe('state.sleep.end')
    await Promise.resolve()
    expect(answered).toBe(false)

    ctl.setAnimBusy(false)
    await ready
    expect(answered).toBe(true)
  })

  it('answers immediately when the skin has no separate wake animation', async () => {
    const win = {
      isDestroyed: () => false,
      webContents: { send: () => {} }
    }
    const ctl: any = initBehavior({
      log: () => {},
      getWin: () => win,
      trayCtl: { scheduleTrayMenu: () => {}, buildTrayMenu: () => {} },
      getCurrentSkin: () => ({
        anims: {
          'state.idle': { file: 'idle.webm', loop: true },
          'state.sleep': { file: 'sleep.webm', loop: true }
        }
      }),
      maybeBubbleFor: () => {},
      getActionFrequency: () => 1
    })
    ctl.behaviorTick()
    ctl.setAnimBusy(true)

    await expect(ctl.wakeForSpeech()).resolves.toBeUndefined()
    expect(ctl.getCurrentSem()).toBe('state.idle')
  })

  it('lets speech start before a long wake animation fully ends', async () => {
    vi.useFakeTimers()
    try {
      const win = {
        isDestroyed: () => false,
        webContents: { send: () => {} }
      }
      const ctl: any = initBehavior({
        log: () => {},
        getWin: () => win,
        trayCtl: { scheduleTrayMenu: () => {}, buildTrayMenu: () => {} },
        getCurrentSkin: () => ({
          anims: {
            'state.idle': { file: 'idle.webm', loop: true },
            'state.sleep': { file: 'sleep.webm', loop: true },
            'state.sleep.end': { file: 'wake.webm', loop: false }
          }
        }),
        maybeBubbleFor: () => {},
        getActionFrequency: () => 1
      })
      ctl.behaviorTick()
      ctl.setAnimBusy(true)

      let answered = false
      const ready = ctl.wakeForSpeech().then(() => {
        answered = true
      })
      await vi.advanceTimersByTimeAsync(7999)
      expect(answered).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(answered).toBe(true)
      await ready
    } finally {
      vi.useRealTimers()
    }
  })
})
