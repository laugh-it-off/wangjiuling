import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const code = fs.readFileSync(path.join(process.cwd(), 'app', 'recorder.js'), 'utf8')

function track(kind: 'video' | 'audio') {
  return { kind, stop: vi.fn() }
}

function stream(tracks: any[]) {
  return {
    getTracks: () => tracks,
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio')
  }
}

function harness(overrides: { getDisplayMedia?: any; getUserMedia?: any; mediaRecorder?: any } = {}) {
  const started: any[] = []
  const chunks: any[] = []
  const dones: any[] = []
  const errors: string[] = []
  const stopCallbacks: Array<() => void> = []
  const stopCb = vi.fn()
  const api = {
    onStart: vi.fn(),
    onStop: (cb: () => void) => stopCallbacks.push(cb),
    started: (payload: any) => started.push(payload),
    chunk: (data: any) => chunks.push(data),
    done: (payload: any) => dones.push(payload),
    error: (message: string) => errors.push(message)
  }
  const getDisplayMedia = overrides.getDisplayMedia || vi.fn()
  const getUserMedia = overrides.getUserMedia || vi.fn()
  const MediaRecorder =
    overrides.mediaRecorder ||
    class FakeMediaRecorder {
      static isTypeSupported = () => true
      static instances: any[] = []
      state = 'inactive'
      mimeType = 'video/mp4'
      stream: any
      options: any
      ondataavailable: any
      onstop: any
      onerror: any
      constructor(s: any, options: any = {}) {
        this.stream = s
        this.options = options
        this.mimeType = options.mimeType || 'video/mp4'
        FakeMediaRecorder.instances.push(this)
      }
      start() {
        this.state = 'recording'
      }
      stop() {
        this.state = 'inactive'
        this.ondataavailable?.({
          data: { size: 3, arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer }
        })
        this.onstop?.()
      }
    }
  const ctx: any = {
    window: { recorderApi: api },
    navigator: { mediaDevices: { getDisplayMedia, getUserMedia } },
    MediaRecorder,
    MediaStream: function FakeMediaStream(tracks: any[]) {
      const s = stream(tracks)
      return s
    }
  }
  vm.runInNewContext(code, ctx)
  return { ctx, api, started, chunks, dones, errors, stopCallbacks, getDisplayMedia, getUserMedia, MediaRecorder }
}

async function waitTicks() {
  await new Promise((resolve) => setTimeout(resolve, 10))
}

describe('recorder renderer', () => {
  it('starts capture, streams chunks through IPC, and finishes on stop', async () => {
    const video = track('video')
    const audio = track('audio')
    const display = stream([video, audio])
    const getDisplayMedia = vi.fn().mockResolvedValue(display)
    const h = harness({ getDisplayMedia, getUserMedia: vi.fn() })

    await h.ctx.window.__startRecorder({ systemAudio: true, microphone: false })
    expect(getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: true }))
    expect(h.started[0]).toMatchObject({ ok: true, hasAudio: true, hasMic: false })
    expect(h.MediaRecorder.instances[0].options.mimeType).toBe(
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2'
    )

    h.stopCallbacks[0]()
    await waitTicks()
    expect(h.chunks).toHaveLength(1)
    expect(Array.from(h.chunks[0])).toEqual([1, 2, 3])
    expect(h.dones).toEqual([expect.objectContaining({ ok: true })])
    expect(video.stop).toHaveBeenCalled()
    expect(audio.stop).toHaveBeenCalled()
  })

  it('adds the microphone track when enabled and reports missing microphone as a warning', async () => {
    const video = track('video')
    const displayAudio = track('audio')
    const mic = track('audio')
    const display = stream([video, displayAudio])
    const microphone = stream([mic])
    const getDisplayMedia = vi.fn().mockResolvedValue(display)
    const getUserMedia = vi.fn().mockResolvedValue(microphone)
    const h = harness({ getDisplayMedia, getUserMedia })

    await h.ctx.window.__startRecorder({ systemAudio: false, microphone: true })
    expect(getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }))
    expect(h.started[0]).toMatchObject({ ok: true, hasAudio: true, hasMic: true })
    expect(h.MediaRecorder.instances[0].stream.getAudioTracks()).toHaveLength(1)
    h.stopCallbacks[0]()
    await waitTicks()

    const deniedMic = harness({
      getDisplayMedia: vi.fn().mockResolvedValue(display),
      getUserMedia: vi.fn().mockRejectedValue(new Error('denied'))
    })
    await deniedMic.ctx.window.__startRecorder({ systemAudio: true, microphone: true })
    expect(deniedMic.started[0].ok).toBe(true)
    expect(deniedMic.started[0].hasMic).toBe(false)
    expect(deniedMic.started[0].warning).toContain('麦克风')
    deniedMic.stopCallbacks[0]()
    await waitTicks()
  })

  it('reports capture and empty-video errors through started(false)', async () => {
    const denied = harness({ getDisplayMedia: vi.fn().mockRejectedValue(new Error('permission denied')) })
    await denied.ctx.window.__startRecorder({ systemAudio: true })
    expect(denied.started[0]).toMatchObject({ ok: false })
    expect(denied.started[0].error).toContain('permission denied')
    expect(denied.dones).toHaveLength(0)

    const onlyAudio = stream([track('audio')])
    const noVideo = harness({ getDisplayMedia: vi.fn().mockResolvedValue(onlyAudio) })
    await noVideo.ctx.window.__startRecorder({ systemAudio: true })
    expect(noVideo.started[0]).toMatchObject({ ok: false })
    expect(noVideo.started[0].error).toContain('没有拿到视频轨')
  })

  it('fails clearly instead of writing WebM bytes into an MP4 file', async () => {
    class NoMp4Recorder {
      static isTypeSupported = () => false
    }
    const h = harness({
      getDisplayMedia: vi.fn().mockResolvedValue(stream([track('video'), track('audio')])),
      getUserMedia: vi.fn(),
      mediaRecorder: NoMp4Recorder
    })
    await h.ctx.window.__startRecorder({ systemAudio: true, microphone: false })
    expect(h.started[0]).toMatchObject({ ok: false })
    expect(h.started[0].error).toContain('MP4')
    expect(h.dones).toHaveLength(0)
  })
})
