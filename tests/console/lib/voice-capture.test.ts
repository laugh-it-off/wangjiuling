// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startVoiceCapture } from '../../../console/src/lib/voice-capture'

class FakeNode {
  connect = vi.fn()
  disconnect = vi.fn()
}

class FakeGain extends FakeNode {
  gain = { value: 1 }
}

class FakeScriptProcessor extends FakeNode {
  onaudioprocess: ((event: { inputBuffer: { getChannelData: (channel: number) => Float32Array } }) => void) | null =
    null
  constructor(
    public bufferSize: number,
    public inputChannels: number,
    public outputChannels: number
  ) {
    super()
  }
}

class FakeWorkletNode extends FakeNode {
  port = { onmessage: null as ((event: { data: any }) => void) | null }
  onprocessorerror: (() => void) | null = null
  constructor(
    public context: unknown,
    public name: string
  ) {
    super()
    workletNodes.push(this)
  }
}

let contexts: FakeAudioContext[] = []
let workletNodes: FakeWorkletNode[] = []
let workletAvailable = false
const stopTrack = vi.fn()

class FakeAudioContext {
  sampleRate = 48000
  state = 'running'
  destination = {}
  audioWorklet = {
    addModule: vi.fn(async () => {
      if (!workletAvailable) throw new Error('no worklet here')
    })
  }
  source = new FakeNode()
  processor: FakeScriptProcessor | null = null
  close = vi.fn(async () => {})
  resume = vi.fn(async () => {})
  createMediaStreamSource = vi.fn(() => this.source)
  createGain = vi.fn(() => new FakeGain())
  createScriptProcessor = vi.fn((size: number, input: number, output: number) => {
    this.processor = new FakeScriptProcessor(size, input, output)
    return this.processor
  })
  constructor() {
    contexts.push(this)
  }
}

let mediaDevicesDescriptor: PropertyDescriptor | undefined

beforeEach(() => {
  contexts = []
  workletNodes = []
  workletAvailable = false
  stopTrack.mockReset()
  mediaDevicesDescriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({
        getTracks: () => [{ stop: stopTrack }]
      }))
    }
  })
  vi.stubGlobal('AudioContext', FakeAudioContext)
  delete (window as any).AudioWorkletNode
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete (window as any).AudioWorkletNode
  if (mediaDevicesDescriptor) {
    Object.defineProperty(navigator, 'mediaDevices', mediaDevicesDescriptor)
  } else {
    delete (navigator as any).mediaDevices
  }
})

function feed(frames: Float32Array, processor: FakeScriptProcessor | null) {
  processor?.onaudioprocess?.({
    inputBuffer: { getChannelData: () => frames }
  })
}

describe('browser PCM capture', () => {
  it('falls back to ScriptProcessor and downsamples 48k to 16k chunks', async () => {
    const onChunk = vi.fn()
    const handle = await startVoiceCapture({ onChunk })
    const ctx = contexts[0]
    expect(ctx.createScriptProcessor).toHaveBeenCalledWith(4096, 1, 1)
    const frames = new Float32Array(4096).fill(0.5)
    feed(frames, ctx.processor)
    expect(onChunk).not.toHaveBeenCalled()
    feed(frames, ctx.processor)
    expect(onChunk).toHaveBeenCalledTimes(1)
    const chunk = onChunk.mock.calls[0][0]
    expect(chunk).toBeInstanceOf(Int16Array)
    expect(chunk.length).toBe(1600)
    expect(chunk[0]).toBe(16384)

    await handle.stop()
    expect(stopTrack).toHaveBeenCalled()
    expect(ctx.close).toHaveBeenCalled()
    await handle.stop()
    expect(stopTrack).toHaveBeenCalledTimes(1)
  })

  it('prefers AudioWorklet when available', async () => {
    workletAvailable = true
    vi.stubGlobal('AudioWorkletNode', FakeWorkletNode)
    const onChunk = vi.fn()
    const handle = await startVoiceCapture({ onChunk })
    const ctx = contexts[0]
    expect(ctx.audioWorklet.addModule).toHaveBeenCalled()
    expect(ctx.createScriptProcessor).not.toHaveBeenCalled()
    const node = workletNodes[0]
    expect(node).toBeTruthy()
    node.port.onmessage?.({ data: { samples: new Float32Array(8192).fill(0.25) } })
    expect(onChunk).toHaveBeenCalledTimes(1)
    expect(onChunk.mock.calls[0][0].length).toBe(1600)
    expect(onChunk.mock.calls[0][0][0]).toBe(8192)
    await handle.stop()
    expect(stopTrack).toHaveBeenCalled()
  })

  it('rethrows permission errors and stops tracks', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => {
          const error = new Error('NotAllowed')
          error.name = 'NotAllowedError'
          throw error
        })
      }
    })
    await expect(startVoiceCapture({ onChunk: vi.fn() })).rejects.toMatchObject({
      name: 'NotAllowedError'
    })
  })
})
