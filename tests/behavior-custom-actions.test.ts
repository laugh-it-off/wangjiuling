import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ screen: {} }))
vi.mock('../app/stores/mood.mjs', () => ({ mood: { energy: 100, mood: 50, bond: 50 } }))
vi.mock('../app/stores/schedule.mjs', () => ({ currentPhase: () => 'awake' }))

import { initBehavior } from '../app/features/behavior.mjs'

function makeWin() {
  const sent: any[] = []
  return {
    sent,
    win: {
      isDestroyed: () => false,
      webContents: { send: (_channel: string, payload: any) => sent.push(payload) }
    }
  }
}

describe('custom action pool wiring', () => {
  it('can pick a custom autonomous action from the current skin', () => {
    const { sent, win } = makeWin()
    const skin: any = {
      id: 'demo',
      anims: {
        'state.idle': { file: 'idle.webm', loop: true },
        'custom.wave': { file: 'wave.webm', loop: false }
      },
      actions: {
        core: { idle: ['state.idle'], click: [] },
        customActions: [
          {
            id: 'wave',
            semantic: 'custom.wave',
            enabled: true,
            autoTriggers: [{ weight: 1, minEnergy: 0, moodBias: 0, social: false }],
            festivalTriggers: []
          }
        ]
      }
    }
    const ctl: any = initBehavior({
      log: () => {},
      getWin: () => win,
      trayCtl: { scheduleTrayMenu: () => {}, buildTrayMenu: () => {} },
      getCurrentSkin: () => skin,
      maybeBubbleFor: () => {},
      getActionFrequency: () => 1
    })
    ctl.getBehavior().nextAt = 0
    ctl.behaviorTick()
    expect(sent).toEqual(
      expect.arrayContaining([expect.objectContaining({ semantic: 'custom.wave' })])
    )
  })

  it('triggers a festival action once for the occurrence and persists the fired state', () => {
    const { sent, win } = makeWin()
    const fired = new Set<string>()
    const festivalState = {
      hasFired: (key: string) => fired.has(key),
      markFired: (key: string) => fired.add(key)
    }
    const skin: any = {
      id: 'demo',
      anims: {
        'state.idle': { file: 'idle.webm', loop: true },
        'custom.moon': { file: 'moon.webm', loop: false }
      },
      actions: {
        core: { idle: ['state.idle'], click: [] },
        customActions: [
          {
            id: 'moon',
            semantic: 'custom.moon',
            enabled: true,
            autoTriggers: [],
            festivalTriggers: [{ holiday: 'mid-autumn', oncePerOccurrence: true }]
          }
        ]
      }
    }
    const ctl: any = initBehavior({
      log: () => {},
      getWin: () => win,
      trayCtl: { scheduleTrayMenu: () => {}, buildTrayMenu: () => {} },
      getCurrentSkin: () => skin,
      maybeBubbleFor: () => {},
      getActionFrequency: () => 1,
      festivalState,
      getActiveFestivals: () => [{ id: 'mid-autumn', name: '中秋节' }],
      localDateKey: () => '2026-09-25'
    })

    ctl.getBehavior().nextAt = 0
    ctl.behaviorTick()
    expect(sent.some((item) => item?.semantic === 'custom.moon')).toBe(true)
    expect([...fired]).toEqual(['demo:custom.moon:mid-autumn:2026-09-25'])

    sent.length = 0
    ctl.getBehavior().nextAt = 0
    ctl.behaviorTick()
    expect(sent.some((item) => item?.semantic === 'custom.moon')).toBe(false)
  })

  it('does not put a custom action without an auto trigger into the normal pool', () => {
    const { sent, win } = makeWin()
    const skin: any = {
      id: 'demo',
      anims: {
        'state.idle': { file: 'idle.webm', loop: true },
        'custom.manual': { file: 'manual.webm', loop: false }
      },
      actions: {
        core: { idle: ['state.idle'], click: [] },
        customActions: [
          {
            id: 'manual',
            semantic: 'custom.manual',
            enabled: true,
            autoTriggers: [],
            festivalTriggers: []
          }
        ]
      }
    }
    const ctl: any = initBehavior({
      log: () => {},
      getWin: () => win,
      trayCtl: { scheduleTrayMenu: () => {}, buildTrayMenu: () => {} },
      getCurrentSkin: () => skin,
      maybeBubbleFor: () => {},
      getActionFrequency: () => 1
    })
    ctl.getBehavior().nextAt = 0
    ctl.behaviorTick()
    expect(sent.some((item) => item?.semantic === 'custom.manual')).toBe(false)
  })

  it('keeps a custom action until its full video duration before returning to idle', () => {
    vi.useFakeTimers()
    try {
      const { sent, win } = makeWin()
      const skin: any = {
        id: 'demo',
        anims: {
          'state.idle': { file: 'idle.webm', loop: true },
          'custom.long': { file: 'long.webm', loop: false }
        },
        actions: {
          core: { idle: ['state.idle'], click: [] },
          animations: {
            'custom.long': { file: 'long.webm', loop: false, duration: 12 }
          },
          customActions: [
            {
              id: 'long',
              semantic: 'custom.long',
              enabled: true,
              autoTriggers: [{ weight: 1, minEnergy: 0, moodBias: 0, social: false }],
              festivalTriggers: []
            }
          ]
        }
      }
      const ctl: any = initBehavior({
        log: () => {},
        getWin: () => win,
        trayCtl: { scheduleTrayMenu: () => {}, buildTrayMenu: () => {} },
        getCurrentSkin: () => skin,
        maybeBubbleFor: () => {},
        getActionFrequency: () => 1
      })
      ctl.getBehavior().nextAt = 0
      ctl.behaviorTick()
      expect(sent.some((item) => item?.semantic === 'custom.long')).toBe(true)
      sent.length = 0
      vi.advanceTimersByTime(8000)
      expect(sent.some((item) => item?.semantic === 'state.idle')).toBe(false)
      vi.advanceTimersByTime(7250)
      expect(sent.some((item) => item?.semantic === 'state.idle')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not interrupt dragging with the previous action fallback timer', () => {
    vi.useFakeTimers()
    try {
      const { sent, win } = makeWin()
      let dragging = false
      const skin: any = {
        id: 'demo',
        anims: {
          'state.idle': { file: 'idle.webm', loop: true },
          'custom.long': { file: 'long.webm', loop: false }
        },
        actions: {
          core: { idle: ['state.idle'], click: [] },
          animations: {
            'custom.long': { file: 'long.webm', loop: false, duration: 12 }
          },
          customActions: [
            {
              id: 'long',
              semantic: 'custom.long',
              enabled: true,
              autoTriggers: [{ weight: 1, minEnergy: 0, moodBias: 0, social: false }],
              festivalTriggers: []
            }
          ]
        }
      }
      const ctl: any = initBehavior({
        log: () => {},
        getWin: () => win,
        trayCtl: { scheduleTrayMenu: () => {}, buildTrayMenu: () => {} },
        getCurrentSkin: () => skin,
        maybeBubbleFor: () => {},
        getActionFrequency: () => 1,
        isUserDragging: () => dragging
      })
      ctl.getBehavior().nextAt = 0
      ctl.behaviorTick()
      expect(sent.some((item) => item?.semantic === 'custom.long')).toBe(true)
      sent.length = 0
      dragging = true
      ctl.petPlay('emote.dragged', {
        manual: true,
        loop: true,
        hold: true,
        silentBubble: true
      })
      vi.advanceTimersByTime(16000)
      expect(sent.some((item) => item?.semantic === 'state.idle')).toBe(false)
      expect(sent.some((item) => item?.semantic === 'emote.dragged')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not send another idle after the renderer already returned to idle', () => {
    vi.useFakeTimers()
    try {
      const { sent, win } = makeWin()
      const skin: any = {
        id: 'demo',
        anims: {
          'state.idle': { file: 'idle.webm', loop: true },
          'custom.short': { file: 'short.webm', loop: false }
        },
        actions: {
          core: { idle: ['state.idle'], click: [] },
          animations: {
            'custom.short': { file: 'short.webm', loop: false, duration: 5 }
          },
          customActions: [
            {
              id: 'short',
              semantic: 'custom.short',
              enabled: true,
              autoTriggers: [{ weight: 1, minEnergy: 0, moodBias: 0, social: false }],
              festivalTriggers: []
            }
          ]
        }
      }
      const ctl: any = initBehavior({
        log: () => {},
        getWin: () => win,
        trayCtl: { scheduleTrayMenu: () => {}, buildTrayMenu: () => {} },
        getCurrentSkin: () => skin,
        maybeBubbleFor: () => {},
        getActionFrequency: () => 1
      })
      ctl.getBehavior().nextAt = 0
      ctl.behaviorTick()
      sent.length = 0
      ctl.setCurrentSem('state.idle')
      vi.advanceTimersByTime(6000)
      expect(sent.some((item) => item?.semantic === 'state.idle')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
