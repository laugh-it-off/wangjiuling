import type { VoiceInputPhase, VoiceInputState } from '../api'
import { describeVoiceError, int16ToBase64, VOICE_SAMPLE_RATE } from './voice'
import type { VoiceCaptureHandle, VoiceCaptureOptions } from './voice-capture'

const MODEL_MISSING = '本地语音识别模型未安装，请先运行 npm run setup:models'

export interface VoiceInputClient {
  voiceStart: (options?: { partial?: boolean }) => Promise<{ ok: boolean; error?: string }>
  voiceChunk: (chunk: string) => void
  voiceEnd: () => Promise<{ ok: boolean; text?: string; error?: string; canceled?: boolean }>
  voiceCancel: () => Promise<{ ok: boolean; error?: string }>
  getVoiceState: () => Promise<VoiceInputState>
  onVoiceState: (cb: (state: VoiceInputState) => void) => (() => void) | void
  onVoicePartial?: (cb: (text: string) => void) => (() => void) | void
  stopSpeak?: () => void
}

export interface VoiceUiState {
  phase: VoiceInputPhase
  starting: boolean
  ttsPlaying: boolean
  modelReady: boolean
  status: string
}

export interface VoiceMessagePayload {
  text: string
  chunks: Int16Array[]
  durationMs: number
}

export interface VoiceControllerOptions {
  client: VoiceInputClient
  startCapture: (options: VoiceCaptureOptions) => Promise<VoiceCaptureHandle>
  mode?: 'text' | 'message'
  onTranscript?: (text: string) => void
  onPartial?: (text: string) => void
  onVoiceMessage?: (result: VoiceMessagePayload) => void
  onVoiceTranscript?: (result: { text: string }) => void
}

export interface VoiceController {
  init: () => void
  dispose: () => void
  subscribe: (listener: (state: VoiceUiState) => void) => () => void
  getState: () => VoiceUiState
  click: () => void
  finish: (action?: 'send' | 'transcribe') => void
  cancel: () => void
  setActive: (active: boolean) => void
}

export function createVoiceController(options: VoiceControllerOptions): VoiceController {
  const { client, startCapture } = options
  const mode = options.mode || 'text'
  const onTranscript = options.onTranscript || (() => {})
  const onPartial = options.onPartial || (() => {})
  const onVoiceMessage = options.onVoiceMessage || (() => {})
  const onVoiceTranscript = options.onVoiceTranscript || (() => {})
  let state: VoiceUiState = {
    phase: 'idle',
    starting: false,
    ttsPlaying: false,
    modelReady: true,
    status: ''
  }
  const listeners = new Set<(state: VoiceUiState) => void>()
  let capture: VoiceCaptureHandle | null = null
  let audioChunks: Int16Array[] = []
  let audioSamples = 0
  let startToken = 0
  let finishing = false
  let upload = false
  let remoteRecording = false
  let disposed = false
  let initialized = false
  let unsubscribe: (() => void) | null = null
  let unsubscribePartial: (() => void) | null = null

  function emit(patch?: Partial<VoiceUiState>) {
    if (patch) state = { ...state, ...patch }
    if (disposed) return
    for (const listener of [...listeners]) {
      try {
        listener({ ...state })
      } catch {}
    }
  }

  function applyRemote(next: VoiceInputState, initial: boolean) {
    if (!next || typeof next !== 'object') return
    emit({ ttsPlaying: !!next.ttsPlaying, modelReady: !!next.modelReady })
    if (initial) {
      if (!next.modelReady && !state.status) emit({ status: MODEL_MISSING })
      return
    }
    if (next.state === 'recording') {
      remoteRecording = true
      return
    }
    if (next.state === 'transcribing') {
      remoteRecording = false
      return
    }
    if (next.state === 'idle') {
      const wasRecording = remoteRecording
      remoteRecording = false
      // 朗读被打断、TTS 状态广播期间主进程可能短暂是 idle；只有在主进程已确认录音、
      // 且本地仍认为在录音时，idle 才是真正的远程停止（如超时自动取消）。
      if (finishing || !wasRecording || state.phase !== 'recording') return
      startToken += 1
      upload = false
      clearAudio()
      const cap = capture
      capture = null
      if (cap) void Promise.resolve(cap.stop()).catch(() => {})
      emit({
        phase: 'idle',
        starting: false,
        status: next.error || ''
      })
    }
  }

  function handleChunk(chunk: Int16Array) {
    if (!upload) return
    if (mode === 'message') {
      audioChunks.push(new Int16Array(chunk))
      audioSamples += chunk.length
    }
    try {
      client.voiceChunk(int16ToBase64(chunk))
    } catch {}
  }

  function clearAudio() {
    audioChunks = []
    audioSamples = 0
  }

  async function releaseCapture() {
    upload = false
    const cap = capture
    capture = null
    if (cap) {
      try {
        await cap.stop()
      } catch {}
    }
  }

  async function begin() {
    if (disposed || state.phase !== 'idle' || state.starting || finishing) return
    if (!state.modelReady) {
      emit({ status: MODEL_MISSING })
      return
    }
    // 按下语音图标立刻停掉当前/排队中的朗读；录音开始后主进程会抑制新的 TTS。
    try {
      client.stopSpeak?.()
    } catch {}
    const token = ++startToken
    remoteRecording = false
    upload = false
    clearAudio()
    emit({ starting: true, status: '' })
    let cap: VoiceCaptureHandle | null = null
    try {
      cap = await startCapture({
        onChunk: handleChunk,
        onError: (error) => {
          if (token === startToken && !finishing) emit({ status: describeVoiceError(error) })
        }
      })
      if (token !== startToken || disposed) {
        await cap.stop().catch(() => {})
        return
      }
      capture = cap
      const result = await client.voiceStart({ partial: mode === 'text' })
      if (token !== startToken || disposed) {
        // 取消动作已经通知主进程；这里只清理本次采集，不能误取消之后新开的会话。
        if (capture === cap) await releaseCapture()
        else await cap.stop().catch(() => {})
        return
      }
      if (!result?.ok) {
        await releaseCapture()
        clearAudio()
        emit({ starting: false, phase: 'idle', status: result?.error || '无法开始录音' })
        return
      }
      upload = true
      emit({ starting: false, phase: 'recording' })
    } catch (error) {
      if (token === startToken && !disposed) {
        await releaseCapture()
        clearAudio()
        try {
          await client.voiceCancel()
        } catch {}
        emit({ starting: false, phase: 'idle', status: describeVoiceError(error) })
      } else if (cap) {
        if (capture === cap) await releaseCapture()
        else await cap.stop().catch(() => {})
      }
    }
  }

  async function finish(action: 'send' | 'transcribe' = 'send') {
    if (disposed || finishing) return
    if (state.phase !== 'recording') return
    finishing = true
    upload = false
    await releaseCapture()
    if (state.phase !== 'recording') {
      finishing = false
      return
    }
    emit({ phase: 'transcribing', starting: false })
    let next: Partial<VoiceUiState> | null = null
    try {
      const result = await client.voiceEnd()
      if (result?.ok && result.text) {
        if (mode === 'message') {
          const chunks = audioChunks
          const durationMs = Math.round((audioSamples / VOICE_SAMPLE_RATE) * 1000)
          clearAudio()
          if (action === 'transcribe') {
            try {
              onVoiceTranscript({ text: result.text })
            } catch {}
          } else {
            try {
              onVoiceMessage({ text: result.text, chunks, durationMs })
            } catch {}
          }
        } else {
          try {
            onTranscript(result.text)
          } catch {}
        }
        next = { phase: 'idle', starting: false, status: '' }
      } else if (result?.canceled) {
        clearAudio()
        next = { phase: 'idle', starting: false, status: '' }
      } else {
        clearAudio()
        next = {
          phase: 'idle',
          starting: false,
          status: result?.error || '语音识别失败，可以改用打字'
        }
      }
    } catch (error) {
      clearAudio()
      next = { phase: 'idle', starting: false, status: describeVoiceError(error) }
    } finally {
      finishing = false
    }
    if (next && !disposed) emit(next)
  }

  function click() {
    if (finishing) return
    if (state.phase === 'recording') {
      void finish('send')
      return
    }
    if (state.phase === 'idle' && !state.starting) void begin()
  }

  function cancel() {
    if (state.phase === 'transcribing' || finishing) return
    if (state.phase === 'idle' && !state.starting && !state.status) return
    startToken += 1
    remoteRecording = false
    upload = false
    clearAudio()
    const cap = capture
    capture = null
    if (cap) void Promise.resolve(cap.stop()).catch(() => {})
    try {
      void client.voiceCancel()
    } catch {}
    if (state.phase !== 'idle' || state.starting || state.status) {
      emit({ phase: 'idle', starting: false, status: '' })
    }
  }

  function setActive(active: boolean) {
    if (active) return
    if (state.phase === 'recording' || state.starting) cancel()
  }

  function init() {
    if (initialized || disposed) return
    initialized = true
    if (typeof client.onVoiceState === 'function') {
      try {
        const off = client.onVoiceState((next) => applyRemote(next, false))
        unsubscribe = typeof off === 'function' ? off : null
      } catch {}
    }
    if (mode === 'text' && typeof client.onVoicePartial === 'function') {
      try {
        const off = client.onVoicePartial((text) => {
          if (disposed || state.phase !== 'recording' || !upload) return
          const clean = String(text || '').trim()
          if (!clean) return
          try {
            onPartial(clean)
          } catch {}
        })
        unsubscribePartial = typeof off === 'function' ? off : null
      } catch {}
    }
    if (typeof client.getVoiceState === 'function') {
      Promise.resolve()
        .then(() => client.getVoiceState())
        .then((next) => {
          if (disposed) return
          applyRemote(next, true)
          // 页面刷新后主进程可能还留着上一次录音/转写会话，直接取消，避免麦克风状态悬挂。
          if (next && next.state !== 'idle') {
            void Promise.resolve(client.voiceCancel()).catch(() => {})
          }
        })
        .catch(() => {})
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    startToken += 1
    remoteRecording = false
    upload = false
    clearAudio()
    const cap = capture
    capture = null
    if (cap) void Promise.resolve(cap.stop()).catch(() => {})
    try {
      void client.voiceCancel?.()
    } catch {}
    try {
      unsubscribe?.()
    } catch {}
    unsubscribe = null
    try {
      unsubscribePartial?.()
    } catch {}
    unsubscribePartial = null
    listeners.clear()
  }

  return {
    init,
    dispose,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getState: () => ({ ...state }),
    click,
    finish: (action = 'send') => {
      void finish(action)
    },
    cancel,
    setActive
  }
}
