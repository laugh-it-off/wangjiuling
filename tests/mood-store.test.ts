import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const TEST_BASE = path.join(process.cwd(), '.tmp', '阶段2知识库测试')
const previousDataDir = process.env.WANGJIULING_DATA_DIR

function writeMood(dir: string, mood: Record<string, unknown>): void {
  fs.mkdirSync(path.join(dir, 'persona'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'persona', 'mood.json'), JSON.stringify(mood), 'utf8')
}

function baseMood(now: number, prev = now): Record<string, unknown> {
  return {
    energy: 50,
    mood: 50,
    bond: 10,
    schemaVersion: 2,
    updatedAt: prev,
    lastCareAt: prev,
    daily: {
      date: '2026-12-19',
      clicks: 0,
      chats: 0,
      tasks: 0,
      bondClick: 0,
      bondChat: 0,
      bondTask: 0
    }
  }
}

async function bootMood(dir: string, now: number) {
  process.env.WANGJIULING_DATA_DIR = dir
  vi.resetModules()
  vi.useFakeTimers()
  vi.setSystemTime(now)
  const scheduleStore = await import('../app/stores/schedule.mjs')
  scheduleStore.applyScheduleConfig({
    nightSleepStart: '22:00',
    nightSleepEnd: '08:00',
    napStart: '12:00',
    napEnd: '13:00',
    nightSleepEnabled: true,
    napEnabled: true
  })
  const moodStore = await import('../app/stores/mood.mjs')
  const logs: string[] = []
  const timer = moodStore.initMood({
    isSleeping: () => false,
    getSleepKind: () => null,
    getSleepLabel: () => '清醒',
    log: (message: string) => logs.push(message)
  })
  moodStore.saveMoodNow()
  return { scheduleStore, moodStore, timer, logs }
}

function cleanup(dir: string, timer: NodeJS.Timeout): void {
  clearInterval(timer)
  vi.useRealTimers()
  if (previousDataDir === undefined) delete process.env.WANGJIULING_DATA_DIR
  else process.env.WANGJIULING_DATA_DIR = previousDataDir
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {}
}

describe('mood store integration', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('offline simulation applies protection, sleep recovery, and awake decay', async () => {
    fs.mkdirSync(TEST_BASE, { recursive: true })
    const dir = fs.mkdtempSync(path.join(TEST_BASE, 'mood-sim-'))
    const now = new Date(2026, 11, 20, 18, 0, 0).getTime()
    const prev = now - 24 * 60 * 60 * 1000
    writeMood(dir, baseMood(now, prev))
    const { moodStore, timer, logs } = await bootMood(dir, now)
    try {
      // 24h：夜睡10h + 午睡1h；清醒时先保护30分钟。
      // 50 - (3.5h+4h+5h)*1.8 + 11 = 38.5
      expect(moodStore.mood.mood).toBeCloseTo(38.5, 2)
      expect(logs.some((line) => line.includes('offline sim') && line.includes('mood=38.50'))).toBe(true)
    } finally {
      cleanup(dir, timer)
    }
  })

  it('online tick does not decay mood during the 30-minute protection window', async () => {
    fs.mkdirSync(TEST_BASE, { recursive: true })
    const dir = fs.mkdtempSync(path.join(TEST_BASE, 'mood-online-'))
    const now = new Date(2026, 11, 20, 18, 0, 0).getTime()
    writeMood(dir, baseMood(now, now))
    const { moodStore, timer } = await bootMood(dir, now)
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5)
    try {
      expect(moodStore.mood.mood).toBe(50)
      vi.setSystemTime(now + 10 * 60 * 1000)
      moodStore.moodTick()
      expect(moodStore.mood.mood).toBe(50)
      vi.setSystemTime(now + 50 * 60 * 1000)
      moodStore.moodTick()
      expect(moodStore.mood.mood).toBeCloseTo(49.4, 2)
    } finally {
      random.mockRestore()
      cleanup(dir, timer)
    }
  })
})
