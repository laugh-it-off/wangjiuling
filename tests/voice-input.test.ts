import { describe, expect, it, vi } from 'vitest'
import {
  cleanTranscript,
  createVoiceSession,
  int16ChunksToFloat32,
  rmsFloat32,
  VOICE_SAMPLE_RATE
} from '../app/core/voice-input.mjs'

function voicedChunk(samples = 1600, amplitude = 0.4): Int16Array {
  const out = new Int16Array(samples)
  for (let i = 0; i < samples; i++) {
    out[i] = Math.round(Math.sin((i / VOICE_SAMPLE_RATE) * Math.PI * 2 * 220) * amplitude * 32767)
  }
  return out
}

function silentChunk(samples = 1600): Int16Array {
  return new Int16Array(samples)
}

describe('voice input core', () => {
  it('runs recording -> transcribing -> idle and clears the raw buffer', async () => {
    const calls: Array<{ samples: Float32Array; sampleRate: number }> = []
    const states: string[] = []
    const session = createVoiceSession({
      transcribe: async (samples: Float32Array, sampleRate: number) => {
        calls.push({ samples, sampleRate })
        return '<|zh|><|NEUTRAL|>你好，世界。'
      },
      onState: (state: { state: string }) => states.push(state.state)
    })

    expect(session.start().ok).toBe(true)
    expect(session.getState().state).toBe('recording')
    expect(session.pushChunk(voicedChunk())).toBe(true)
    expect(session.pushChunk(voicedChunk())).toBe(true)

    const result = await session.end()
    expect(result).toEqual({ ok: true, text: '你好，世界。' })
    expect(calls).toHaveLength(1)
    expect(calls[0].sampleRate).toBe(16000)
    expect(calls[0].samples.length).toBe(3200)
    expect(session.getState().state).toBe('idle')
    expect(states).toEqual(['recording', 'transcribing', 'idle'])
    expect(session.pushChunk(voicedChunk())).toBe(false)
    expect(await session.end()).toEqual({ ok: false, error: '没有在录音' })
  })

  it('refuses to start while TTS is playing, while recording, or without the model', () => {
    let tts = true
    let model = true
    const session = createVoiceSession({
      transcribe: async () => '不会调用',
      isTtsPlaying: () => tts,
      modelReady: () => model
    })
    expect(session.start()).toEqual({ ok: false, error: '正在朗读，等朗读结束再说话' })
    tts = false
    model = false
    expect(session.start()).toMatchObject({ ok: false, code: 'model-missing' })
    model = true
    expect(session.start().ok).toBe(true)
    expect(session.start()).toEqual({ ok: false, error: '正在录音' })
  })

  it('rejects too-short and silent recordings without calling ASR', async () => {
    const transcribe = vi.fn(async () => 'x')
    const session = createVoiceSession({ transcribe })
    session.start()
    session.pushChunk(voicedChunk())
    expect(await session.end()).toEqual({ ok: false, error: '说话时间太短' })

    session.start()
    session.pushChunk(silentChunk())
    session.pushChunk(silentChunk())
    expect(await session.end()).toEqual({ ok: false, error: '没有识别到说话内容' })
    expect(transcribe).not.toHaveBeenCalled()
    expect(session.getState().state).toBe('idle')
  })

  it('cancels a recording and discards its buffer', async () => {
    const transcribe = vi.fn(async () => 'x')
    const session = createVoiceSession({ transcribe })
    session.start()
    session.pushChunk(voicedChunk())
    expect(session.cancel()).toEqual({ ok: true })
    expect(session.getState().state).toBe('idle')
    expect(session.pushChunk(voicedChunk())).toBe(false)
    expect(await session.end()).toEqual({ ok: false, error: '没有在录音' })
    expect(transcribe).not.toHaveBeenCalled()
  })

  it('ignores a late transcription result after cancel', async () => {
    let resolveTranscribe: (value: string) => void = () => {}
    const session = createVoiceSession({
      transcribe: () =>
        new Promise<string>((resolve) => {
          resolveTranscribe = resolve
        })
    })
    session.start()
    session.pushChunk(voicedChunk())
    session.pushChunk(voicedChunk())
    const pending = session.end()
    await Promise.resolve()
    expect(session.getState().state).toBe('transcribing')
    session.cancel()
    resolveTranscribe('迟到的结果')
    expect(await pending).toEqual({ ok: false, canceled: true, error: '已取消' })
    expect(session.getState().state).toBe('idle')
  })

  it('returns a friendly error and returns to idle when ASR fails or times out', async () => {
    const failing = createVoiceSession({
      transcribe: async () => {
        throw new Error('模型加载失败')
      }
    })
    failing.start()
    failing.pushChunk(voicedChunk())
    failing.pushChunk(voicedChunk())
    expect(await failing.end()).toEqual({ ok: false, error: '模型加载失败' })
    expect(failing.getState().state).toBe('idle')

    const slow = createVoiceSession({
      transcribe: () => new Promise<string>(() => {}),
      transcribeTimeoutMs: 15
    })
    slow.start()
    slow.pushChunk(voicedChunk())
    slow.pushChunk(voicedChunk())
    expect(await slow.end()).toEqual({ ok: false, error: '语音识别超时，请重试' })
    expect(slow.getState().state).toBe('idle')
  })

  it('stops a recording that exceeds the maximum duration', async () => {
    let lastState: any = null
    const session = createVoiceSession({
      transcribe: async () => 'x',
      maxRecordingMs: 15,
      onState: (state: any) => {
        lastState = state
      }
    })
    session.start()
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(session.getState().state).toBe('idle')
    expect(String(lastState?.error)).toContain('录音超过')
    expect(session.pushChunk(voicedChunk())).toBe(false)
  })

  it('reports empty ASR output as no speech', async () => {
    const session = createVoiceSession({
      transcribe: async () => '<|zh|>。'
    })
    session.start()
    session.pushChunk(voicedChunk())
    session.pushChunk(voicedChunk())
    expect(await session.end()).toEqual({ ok: false, error: '没有识别到说话内容' })
  })

  it('emits partial transcripts while recording only when requested', async () => {
    vi.useFakeTimers()
    try {
      const partial = vi.fn(async () => '<|zh|>你好')
      const onPartial = vi.fn()
      const session = createVoiceSession({
        transcribe: async () => '最终结果',
        transcribePartial: partial,
        onPartial,
        partialIntervalMs: 50
      })
      session.start({ partial: true })
      session.pushChunk(voicedChunk(1600))
      await vi.advanceTimersByTimeAsync(50)
      expect(partial).not.toHaveBeenCalled()

      session.pushChunk(voicedChunk(1600))
      await vi.advanceTimersByTimeAsync(50)
      expect(partial).toHaveBeenCalledTimes(1)
      expect(onPartial).toHaveBeenLastCalledWith('你好')

      await vi.advanceTimersByTimeAsync(50)
      expect(partial).toHaveBeenCalledTimes(1)
      session.pushChunk(voicedChunk(1600))
      await vi.advanceTimersByTimeAsync(50)
      expect(partial).toHaveBeenCalledTimes(2)

      expect(await session.end()).toEqual({ ok: true, text: '最终结果' })
      await vi.advanceTimersByTimeAsync(100)
      expect(partial).toHaveBeenCalledTimes(2)
      expect(onPartial).toHaveBeenCalledWith('你好')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('voice pcm helpers', () => {
  it('converts int16 chunks to normalized float32 and computes RMS', () => {
    const pcm = int16ChunksToFloat32([new Int16Array([16384, -16384, 0])])
    expect(Array.from(pcm)).toEqual([0.5, -0.5, 0])
    expect(rmsFloat32(pcm)).toBeCloseTo(Math.sqrt((0.25 + 0.25) / 3), 5)
  })

  it('cleans SenseVoice tags and punctuation-only text', () => {
    expect(cleanTranscript('<|zh|><|NEUTRAL|><|Speech|>你好  世界')).toBe('你好 世界')
    expect(cleanTranscript('<|zh|>。！？')).toBe('')
    expect(cleanTranscript('')).toBe('')
  })
})
