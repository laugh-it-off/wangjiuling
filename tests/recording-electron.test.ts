import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  windows: [] as any[],
  execCalls: [] as Array<{ code: string; userGesture: boolean }>,
  screenSource: { id: 'screen:1:0', name: 'Screen 1', display_id: '1' },
  windowSource: { id: 'window:299:0', name: '无标题 - 记事本', display_id: '' },
  startPayload: {
    ok: true,
    hasVideo: true,
    hasAudio: true,
    hasMic: false,
    mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2'
  } as any,
  displayHandler: null as null | ((request: any, callback: (streams: any) => void) => any),
  displayOptions: null as any
}))

vi.mock('electron', () => {
  const fakeSession = {
    setDisplayMediaRequestHandler(handler: any, opts: any) {
      mock.displayHandler = handler
      mock.displayOptions = opts
    },
    setPermissionRequestHandler() {},
    setPermissionCheckHandler() {}
  }
  class FakeBrowserWindow {
    destroyed = false
    closedHandler: (() => void) | null = null
    webContents: any
    constructor(_opts: any) {
      const self = this
      this.webContents = {
        send: (channel: string, _payload?: any) => {
          if (channel === 'recorder:stop') {
            setTimeout(() => {
              mock.handlers.get('recorder:done')?.({ sender: self.webContents }, { ok: true })
            }, 0)
          }
        },
        executeJavaScript: (code: string, userGesture?: boolean) => {
          mock.execCalls.push({ code, userGesture: userGesture === true })
          return new Promise((resolve) => {
            setTimeout(() => {
              if (code.includes('__startRecorder')) {
                mock.handlers.get('recorder:started')?.({ sender: self.webContents }, mock.startPayload)
              }
              resolve(undefined)
            }, 0)
          })
        }
      }
      mock.windows.push(this)
    }
    on(event: string, cb: () => void) {
      if (event === 'closed') this.closedHandler = cb
    }
    async loadFile() {}
    isDestroyed() {
      return this.destroyed
    }
    destroy() {
      this.destroyed = true
      this.closedHandler?.()
    }
  }
  return {
    BrowserWindow: FakeBrowserWindow,
    desktopCapturer: {
      getSources: async ({ types }: { types: string[] }) =>
        types.includes('screen') ? [mock.screenSource] : [mock.windowSource]
    },
    ipcMain: {
      handle: (name: string, fn: (...args: any[]) => any) => mock.handlers.set(name, fn),
      on: (name: string, fn: (...args: any[]) => any) => mock.handlers.set(name, fn),
      removeHandler: () => {}
    },
    screen: { getPrimaryDisplay: () => ({ id: 1 }) },
    session: { fromPartition: () => fakeSession }
  }
})

const notepad = {
  id: 'notepad',
  name: '记事本',
  aliases: ['notepad'],
  type: 'system',
  windows: ['记事本', 'Notepad']
}
const calc = {
  id: 'calc',
  name: '计算器',
  aliases: ['calc'],
  type: 'system',
  windows: ['计算器']
}

let recording: any
let recordingModule: any
const writeConfig = vi.fn()
const broadcast = vi.fn()
const tempDirs: string[] = []

function tempRuns(): string {
  const dir = path.join(process.cwd(), '.tmp', `test-recording-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  fs.mkdirSync(dir, { recursive: true })
  tempDirs.push(dir)
  return dir
}

beforeAll(async () => {
  recordingModule = await import('../app/features/recording.mjs')
  recording = recordingModule.initRecording({
    log: () => {},
    consoleCtl: { broadcastConsoleState: broadcast },
    writeConfig
  })
})

beforeEach(() => {
  recording.applyConfig({})
  writeConfig.mockClear()
  broadcast.mockClear()
  mock.windows.length = 0
  mock.execCalls.length = 0
  mock.windowSource.name = '无标题 - 记事本'
  mock.startPayload = {
    ok: true,
    hasVideo: true,
    hasAudio: true,
    hasMic: false,
    mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2'
  }
})

afterEach(async () => {
  if (recording?.isActive?.()) {
    mock.startPayload = { ok: true, hasVideo: true, hasAudio: false, hasMic: false, mime: 'video/mp4' }
    await recording.stopForTask().catch(() => {})
  }
  for (const dir of tempDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  }
})

describe('automatic recording main-process flow', () => {
  it('starts disabled and persists settings changes', () => {
    expect(recording.getState()).toMatchObject({
      enabled: false,
      mode: 'screen',
      systemAudio: true,
      microphone: false,
      active: null
    })
    const r = recording.setConfig({ enabled: true })
    expect(r.ok).toBe(true)
    expect(r.recording).toMatchObject({ enabled: true })
    expect(writeConfig).toHaveBeenCalledWith({
      recording: expect.objectContaining({ enabled: true })
    })
    expect(broadcast).toHaveBeenCalled()
  })

  it('does not create a recording when disabled', async () => {
    const dir = tempRuns()
    const disabled = await recording.startForTask({ taskId: 't1', runsDir: dir, targets: [notepad] })
    expect(disabled.started).toBe(false)
    expect(disabled.reason).toContain('自动录屏已关闭')
    expect(mock.windows.length).toBe(0)
  })

  it('starts through the hidden renderer, appends chunks, and stops with metadata', async () => {
    recording.setConfig({
      enabled: true,
      mode: 'screen',
      systemAudio: true,
      microphone: false
    })
    const dir = tempRuns()
    const started = await recording.startForTask({ taskId: 't3', runsDir: dir, targets: [notepad] })
    expect(started.started).toBe(true)
    expect(mock.execCalls.at(-1)?.userGesture).toBe(true)
    expect(mock.execCalls.at(-1)?.code).toContain('__startRecorder')
    expect(recording.getState().active).not.toBeNull()
    expect(mock.displayOptions).toMatchObject({ useSystemPicker: false })

    const streams = await new Promise<any>((resolve) => {
      mock.displayHandler?.({ videoRequested: true, audioRequested: true }, resolve)
    })
    expect(streams.video.id).toBe(mock.screenSource.id)
    expect(streams.audio).toBe('loopback')

    const win = mock.windows.at(-1)
    mock.handlers.get('recorder:chunk')?.({ sender: win.webContents }, Uint8Array.from([1, 2, 3, 4]))
    const stopped = await recording.stopForTask()
    expect(stopped).toMatchObject({ ok: true, relativeFile: 'screen.mp4', size: 4, mode: 'screen' })
    expect(fs.readFileSync(path.join(dir, 'screen.mp4')).length).toBe(4)
    expect(recording.getState().active).toBeNull()
  })

  it('omits loopback audio when system audio is off', async () => {
    recording.setConfig({
      enabled: true,
      mode: 'screen',
      systemAudio: false,
      microphone: false
    })
    const dir = tempRuns()
    const started = await recording.startForTask({ taskId: 't4', runsDir: dir, targets: [notepad] })
    expect(started.started).toBe(true)
    const streams = await new Promise<any>((resolve) => {
      mock.displayHandler?.({ videoRequested: true, audioRequested: false }, resolve)
    })
    expect(streams.video.id).toBe(mock.screenSource.id)
    expect(streams.audio).toBeUndefined()
    await recording.stopForTask()
  })

  it('selects the target window in target-GUI mode and refuses when it is not open', async () => {
    recording.setConfig({
      enabled: true,
      mode: 'target',
      systemAudio: true
    })
    const dir = tempRuns()
    const started = await recording.startForTask({ taskId: 't5', runsDir: dir, targets: [notepad] })
    expect(started.started).toBe(true)
    const streams = await new Promise<any>((resolve) => {
      mock.displayHandler?.({ videoRequested: true, audioRequested: true }, resolve)
    })
    expect(streams.video.id).toBe(mock.windowSource.id)
    expect(streams.audio).toBe('loopback')
    await recording.stopForTask()

    mock.windowSource.name = '其他窗口'
    const missing = await recording.startForTask({ taskId: 't6', runsDir: dir, targets: [notepad] })
    expect(missing.started).toBe(false)
    expect(missing.reason).toContain('目标窗口未找到')
  })

  it('matches the target window by hwnd even when the capture source name has no app token', async () => {
    recording.setConfig({
      enabled: true,
      mode: 'target',
      systemAudio: false
    })
    mock.windowSource.name = '无标题'
    const dir = tempRuns()
    const started = await recording.startForTask({
      taskId: 't8',
      runsDir: dir,
      targets: [notepad],
      targetHwnd: 299
    })
    expect(started.started).toBe(true)
    const streams = await new Promise<any>((resolve) => {
      mock.displayHandler?.({ videoRequested: true, audioRequested: false }, resolve)
    })
    expect(streams.video.id).toBe(mock.windowSource.id)
    await recording.stopForTask()
  })

  it('cleans up the file and state when the renderer reports a start failure', async () => {
    mock.startPayload = { ok: false, error: '模拟录屏启动失败' }
    recording.setConfig({
      enabled: true,
      mode: 'screen'
    })
    const dir = tempRuns()
    const failed = await recording.startForTask({ taskId: 't7', runsDir: dir, targets: [notepad] })
    expect(failed.started).toBe(false)
    expect(failed.reason).toContain('模拟录屏启动失败')
    expect(recording.getState().active).toBeNull()
    expect(fs.existsSync(path.join(dir, 'screen.mp4'))).toBe(false)
  })
})
