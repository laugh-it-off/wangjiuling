export const VOICE_SAMPLE_RATE = 16000
export const VOICE_CHUNK_SAMPLES = 1600
export const VOICE_SILENCE_MS = 700
export const VOICE_NO_SPEECH_MS = 8000
export const VOICE_SPEECH_RMS = 0.012

export function float32ToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i] || 0))
    out[i] = value < 0 ? Math.round(value * 32768) : Math.round(value * 32767)
  }
  return out
}

export function rmsOfInt16(samples: Int16Array): number {
  if (!samples.length) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i] / 32768
    sum += value * value
  }
  return Math.sqrt(sum / samples.length)
}

export function int16ToBase64(samples: Int16Array): string {
  return bytesToBase64(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength))
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(binary)
}

/** 把 16kHz 单声道 Int16 分片编码成标准 WAV，再转 base64 交给主进程落盘。 */
export function encodeWavBase64(chunks: Int16Array[], sampleRate = VOICE_SAMPLE_RATE): string {
  let samples = 0
  for (const chunk of chunks) samples += chunk.length
  const dataSize = samples * 2
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  writeText(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeText(8, 'WAVE')
  writeText(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(36, 'data')
  view.setUint32(40, dataSize, true)
  let offset = 44
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      view.setInt16(offset, chunk[i], true)
      offset += 2
    }
  }
  return bytesToBase64(new Uint8Array(buffer))
}

/**
 * 流式线性重采样：浏览器 AudioContext 常用 48kHz，ASR 需要 16kHz 单声道。
 * 保留上一块的尾巴，保证分块之间连续。
 */
export class PcmResampler {
  private readonly ratio: number
  private buffer = new Float32Array(0)
  private position = 0

  constructor(inputRate: number, outputRate: number = VOICE_SAMPLE_RATE) {
    if (!(inputRate > 0) || !(outputRate > 0)) throw new Error('采样率必须大于 0')
    this.ratio = inputRate / outputRate
  }

  process(input: Float32Array): Float32Array {
    if (!input.length) return new Float32Array(0)
    if (Math.abs(this.ratio - 1) < 1e-6) return new Float32Array(input)
    const data = new Float32Array(this.buffer.length + input.length)
    data.set(this.buffer)
    data.set(input, this.buffer.length)
    const out: number[] = []
    let position = this.position
    while (Math.floor(position) + 1 < data.length) {
      const index = Math.floor(position)
      const fraction = position - index
      out.push(data[index] * (1 - fraction) + data[index + 1] * fraction)
      position += this.ratio
    }
    // 保留最后一个样本，下一块才能从正确的位置继续插值，不能把尾部整段丢掉。
    const consume = Math.min(Math.floor(position), data.length - 1)
    this.buffer = data.slice(consume)
    this.position = position - consume
    return Float32Array.from(out)
  }

  reset() {
    this.buffer = new Float32Array(0)
    this.position = 0
  }
}

/** 已有文字时不覆盖，把转写追加到末尾；中英文边界需要空格时补一个。 */
export function appendTranscript(existing: string, transcript: string): string {
  const right = String(transcript || '').trim()
  if (!right) return existing
  const left = String(existing || '')
  if (!left) return right
  const needSpace = /[A-Za-z0-9]$/.test(left) && /^[A-Za-z0-9]/.test(right)
  return left + (needSpace ? ' ' : '') + right
}

export function describeVoiceError(error: unknown): string {
  const name = (error as { name?: string } | null)?.name || ''
  const message = error instanceof Error ? error.message : String(error || '')
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return '麦克风权限被拒绝，请在 Windows 隐私设置里允许麦克风，或改用打字'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return '没有检测到麦克风，改用打字也可以'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return '麦克风被其他程序占用，稍后再试或改用打字'
  }
  if (name === 'OverconstrainedError') {
    return '麦克风不支持当前录音参数，改用打字也可以'
  }
  if (message) return message
  return '语音输入不可用，改用打字也可以'
}

export type SilenceStopReason = 'silence' | 'no-speech'

export interface SilenceGateOptions {
  silenceMs?: number
  noSpeechMs?: number
  rmsThreshold?: number
  onStop?: (reason: SilenceStopReason) => void
}

/** 点击模式下说过话之后静音 0.7 秒自动结束；一直没说话则 8 秒后结束。 */
export function createSilenceGate(options: SilenceGateOptions = {}) {
  const silenceMs = options.silenceMs ?? VOICE_SILENCE_MS
  const noSpeechMs = options.noSpeechMs ?? VOICE_NO_SPEECH_MS
  const rmsThreshold = options.rmsThreshold ?? VOICE_SPEECH_RMS
  let spoke = false
  let silence = 0
  let quiet = 0
  let stopped = false

  return {
    feed(rms: number, durationMs: number) {
      if (stopped) return
      if (rms >= rmsThreshold) {
        spoke = true
        silence = 0
        quiet = 0
        return
      }
      if (spoke) {
        silence += durationMs
        if (silence >= silenceMs) {
          stopped = true
          options.onStop?.('silence')
        }
      } else {
        quiet += durationMs
        if (quiet >= noSpeechMs) {
          stopped = true
          options.onStop?.('no-speech')
        }
      }
    },
    reset() {
      spoke = false
      silence = 0
      quiet = 0
      stopped = false
    },
    get stopped() {
      return stopped
    }
  }
}
