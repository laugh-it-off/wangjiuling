import { PcmResampler, VOICE_CHUNK_SAMPLES, VOICE_SAMPLE_RATE, float32ToInt16 } from './voice'

export interface VoiceCaptureOptions {
  onChunk: (chunk: Int16Array) => void
  onError?: (error: unknown) => void
}

export interface VoiceCaptureHandle {
  stop: () => Promise<void>
}

type AudioContextCtor = typeof AudioContext

function audioContextCtor(): AudioContextCtor | undefined {
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }
  return w.AudioContext || w.webkitAudioContext
}

function namedError(name: string, message: string): Error {
  const error = new Error(message)
  error.name = name
  return error
}

/**
 * 采集麦克风 PCM：优先 AudioWorklet，加载失败时回退 ScriptProcessor。
 * 分块重采样到 16kHz 单声道，攒够 100ms 才回调；停止时立刻释放轨道并关闭 AudioContext。
 */
export async function startVoiceCapture(options: VoiceCaptureOptions): Promise<VoiceCaptureHandle> {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    throw namedError('NotSupportedError', '当前环境不支持录音')
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    },
    video: false
  })
  let ctx: AudioContext | null = null
  let source: MediaStreamAudioSourceNode | null = null
  let node: AudioNode | null = null
  let stopped = false
  try {
    const Ctor = audioContextCtor()
    if (!Ctor) throw namedError('NotSupportedError', '当前环境不支持音频采集')
    ctx = new Ctor()
    source = ctx.createMediaStreamSource(stream)
    const resampler = new PcmResampler(ctx.sampleRate, VOICE_SAMPLE_RATE)
    let pending = new Float32Array(0)

    const push = (frames: Float32Array) => {
      if (stopped) return
      const down = resampler.process(frames)
      if (!down.length) return
      const merged = new Float32Array(pending.length + down.length)
      merged.set(pending)
      merged.set(down, pending.length)
      let offset = 0
      while (merged.length - offset >= VOICE_CHUNK_SAMPLES) {
        options.onChunk(float32ToInt16(merged.subarray(offset, offset + VOICE_CHUNK_SAMPLES)))
        offset += VOICE_CHUNK_SAMPLES
      }
      pending = merged.slice(offset)
    }

    if (ctx.audioWorklet && typeof window.AudioWorkletNode === 'function') {
      try {
        const url = new URL('pcm-capture-worklet.js', document.baseURI).href
        await ctx.audioWorklet.addModule(url)
        const worklet = new window.AudioWorkletNode(ctx, 'pcm-capture')
        worklet.port.onmessage = (event: MessageEvent) => {
          const samples = event.data?.samples
          if (samples instanceof Float32Array) push(samples)
        }
        worklet.onprocessorerror = () => options.onError?.(new Error('音频采集处理失败'))
        const sink = ctx.createGain()
        sink.gain.value = 0
        source.connect(worklet)
        worklet.connect(sink)
        sink.connect(ctx.destination)
        node = worklet
      } catch {
        // file:// 下 AudioWorklet 模块加载失败时回退 ScriptProcessor
      }
    }

    if (!node) {
      const processor = ctx.createScriptProcessor(4096, 1, 1)
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0)
        push(new Float32Array(input))
      }
      const sink = ctx.createGain()
      sink.gain.value = 0
      source.connect(processor)
      processor.connect(sink)
      sink.connect(ctx.destination)
      node = processor
    }

    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {})
    }

    const stop = async () => {
      if (stopped) return
      stopped = true
      const activeNode = node
      node = null
      try {
        activeNode?.disconnect()
      } catch {}
      try {
        source?.disconnect()
      } catch {}
      source = null
      try {
        for (const track of stream.getTracks()) track.stop()
      } catch {}
      try {
        await ctx?.close()
      } catch {}
      ctx = null
    }
    return { stop }
  } catch (error) {
    stopped = true
    try {
      node?.disconnect()
    } catch {}
    try {
      source?.disconnect()
    } catch {}
    try {
      for (const track of stream.getTracks()) track.stop()
    } catch {}
    try {
      await ctx?.close()
    } catch {}
    throw error
  }
}
