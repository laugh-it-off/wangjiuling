import { afterEach, describe, expect, it, vi } from 'vitest'

const ipcHandlers = new Map<string, (...args: any[]) => any>()
const consoleHandlers = new Map<string, (...args: any[]) => any>()

vi.mock('electron', () => ({
  ipcMain: {
    on: (name: string, handler: (...args: any[]) => any) => ipcHandlers.set(name, handler),
    handle: (name: string, handler: (...args: any[]) => any) =>
      consoleHandlers.set(name, handler)
  },
  screen: {
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 720 } })
  }
}))

import { mood } from '../app/stores/mood.mjs'
import { initBehavior } from '../app/features/behavior.mjs'
import { initSettings } from '../app/features/settings.mjs'

describe('action frequency wiring', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    ipcHandlers.clear()
    consoleHandlers.clear()
  })

  it('reschedules the next autonomous action immediately from the new frequency', () => {
    vi.useFakeTimers()
    const now = Date.parse('2026-12-21T00:00:00Z')
    vi.setSystemTime(now)
    vi.spyOn(Math, 'random').mockReturnValue(0)
    mood.energy = 100
    mood.mood = 50
    mood.bond = 50
    const frequency = { value: 1 }
    const behaviorCtl = initBehavior({
      log: () => {},
      getWin: () => null,
      getCurrentSkin: () => null,
      maybeBubbleFor: () => {},
      getActionFrequency: () => frequency.value,
      trayCtl: { scheduleTrayMenu: () => {}, buildTrayMenu: () => {} }
    })

    behaviorCtl.rescheduleNextAction()
    expect(behaviorCtl.getBehavior().nextAt).toBe(now + 240000)

    frequency.value = 5
    behaviorCtl.rescheduleNextAction()
    expect(behaviorCtl.getBehavior().nextAt).toBe(now + 48000)
  })

  it('calls the reschedule hook only when the selected frequency changes', () => {
    const writes: any[] = []
    const changes: number[] = []
    const ctl = initSettings({
      log: () => {},
      getWin: () => null,
      consoleCtl: { broadcastConsoleState: () => {} },
      writeConfig: (patch: any) => writes.push(patch),
      onActionFrequencyChange: (frequency: number) => changes.push(frequency)
    })
    const handler = ipcHandlers.get('action:frequency')
    expect(handler).toBeTruthy()

    handler!(null, 5)
    handler!(null, 5)
    handler!(null, 0.5)
    expect(writes).toEqual([{ actionFrequency: 5 }, { actionFrequency: 5 }, { actionFrequency: 0.5 }])
    expect(changes).toEqual([5, 0.5])
    expect(ctl.getState().actionFrequency).toBe(0.5)
  })

  it('starts with TTS volume at 50 percent', () => {
    const ctl = initSettings({
      log: () => {},
      getWin: () => null,
      consoleCtl: { broadcastConsoleState: () => {} },
      writeConfig: () => {},
      onActionFrequencyChange: () => {}
    })
    expect(ctl.getState().ttsVolume).toBe(50)
  })
})
