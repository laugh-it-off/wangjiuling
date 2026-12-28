export const VOICE_SAMPLE_RATE = 16000
export const MAX_RECORDING_MS = 60000
export const MIN_RECORDING_MS = 200
export const MIN_VOICE_RMS = 0.002
export const TRANSCRIBE_TIMEOUT_MS = 60000
export const PARTIAL_INTERVAL_MS = 800

/**
 * 把 16-bit PCM 分片拼成 [-1, 1] 的 Float32 样本。
 * 只在内存里处理，不写文件。
 */
export function int16ChunksToFloat32(chunks) {
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const samples = new Float32Array(total)
  let offset = 0
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      samples[offset + i] = chunk[i] / 32768
    }
    offset += chunk.length
  }
  return samples
}

export function rmsFloat32(samples) {
  if (!samples || !samples.length) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / samples.length)
}

/** 去掉 SenseVoice 的 <|zh|> 之类标签和首尾空白；只有标点/空内容按空结果处理。 */
export function cleanTranscript(raw) {
  const text = String(raw ?? '')
    .replace(/<\|[^|]*\|>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return ''
  if (!/[\p{L}\p{N}]/u.test(text)) return ''
  return text
}

/**
 * P5 半双工语音输入状态机：录音 → 本地 ASR → 文本。
 * 这里不碰 Electron/文件系统；音频只保存在内存数组里，转换后立即释放分片。
 */
export function createVoiceSession(options = {}) {
  const transcribe = options.transcribe
  if (typeof transcribe !== 'function') throw new Error('transcribe 必须是函数')
  const transcribePartial =
    typeof options.transcribePartial === 'function' ? options.transcribePartial : null
  const onPartial = options.onPartial || (() => {})
  const isTtsPlaying = options.isTtsPlaying || (() => false)
  const getModelReady = options.modelReady || (() => true)
  const onState = options.onState || (() => {})
  const maxRecordingMs = options.maxRecordingMs ?? MAX_RECORDING_MS
  const minRecordingMs = options.minRecordingMs ?? MIN_RECORDING_MS
  const minRms = options.minRms ?? MIN_VOICE_RMS
  const transcribeTimeoutMs = options.transcribeTimeoutMs ?? TRANSCRIBE_TIMEOUT_MS
  const partialIntervalMs = Math.max(100, Number(options.partialIntervalMs) || PARTIAL_INTERVAL_MS)

  let state = 'idle'
  let chunks = []
  let totalSamples = 0
  let generation = 0
  let recordTimer = null
  let transcribeTimer = null
  let partialTimer = null
  let partialBusy = false
  let lastPartialSamples = 0
  let lastPartialText = ''

  function snapshot(extra) {
    return {
      state,
      ttsPlaying: !!isTtsPlaying(),
      modelReady: !!getModelReady(),
      ...(extra || {})
    }
  }

  function emit(extra) {
    try {
      onState(snapshot(extra))
    } catch {}
  }

  function resetBuffer() {
    chunks = []
    totalSamples = 0
  }

  function clearRecordTimer() {
    if (recordTimer) {
      clearTimeout(recordTimer)
      recordTimer = null
    }
  }

  function clearPartialTimer() {
    if (partialTimer) {
      clearInterval(partialTimer)
      partialTimer = null
    }
  }

  async function runPartial(token) {
    if (state !== 'recording' || token !== generation || partialBusy) return
    if (!transcribePartial) return
    if (totalSamples < Math.floor(VOICE_SAMPLE_RATE * 0.2) || totalSamples === lastPartialSamples) return
    const snapshotSamples = totalSamples
    const pcm = int16ChunksToFloat32(chunks)
    partialBusy = true
    try {
      const raw = await Promise.resolve(transcribePartial(pcm, VOICE_SAMPLE_RATE))
      if (state !== 'recording' || token !== generation) return
      lastPartialSamples = snapshotSamples
      const text = cleanTranscript(raw)
      if (!text || text === lastPartialText) return
      lastPartialText = text
      try {
        onPartial(text)
      } catch {}
    } catch {
      // 准实时子结果失败不打断录音；停止时仍会做完整识别。
    } finally {
      partialBusy = false
    }
  }

  function start(options = {}) {
    if (state === 'recording') return { ok: false, error: '正在录音' }
    if (state === 'transcribing') return { ok: false, error: '正在转写，请稍候' }
    if (isTtsPlaying()) return { ok: false, error: '正在朗读，等朗读结束再说话' }
    if (!getModelReady()) return { ok: false, error: '本地语音识别模型未安装', code: 'model-missing' }
    resetBuffer()
    clearPartialTimer()
    lastPartialSamples = 0
    lastPartialText = ''
    generation += 1
    const token = generation
    state = 'recording'
    if (maxRecordingMs > 0) {
      recordTimer = setTimeout(() => {
        recordTimer = null
        if (state !== 'recording' || token !== generation) return
        generation += 1
        clearPartialTimer()
        resetBuffer()
        state = 'idle'
        emit({ error: `录音超过 ${Math.round(maxRecordingMs / 1000)} 秒，已停止` })
      }, maxRecordingMs)
      recordTimer.unref?.()
    }
    if (options?.partial === true && transcribePartial) {
      partialTimer = setInterval(() => {
        void runPartial(token)
      }, partialIntervalMs)
      partialTimer.unref?.()
    }
    emit()
    return { ok: true }
  }

  function pushChunk(int16) {
    if (state !== 'recording') return false
    let arr
    if (int16 instanceof Int16Array) arr = int16
    else if (int16 && typeof int16.length === 'number') arr = Int16Array.from(int16)
    else return false
    if (!arr.length) return true
    const maxSamples = Math.ceil((maxRecordingMs / 1000) * VOICE_SAMPLE_RATE) + VOICE_SAMPLE_RATE
    if (totalSamples + arr.length > maxSamples) return false
    chunks.push(new Int16Array(arr))
    totalSamples += arr.length
    return true
  }

  async function end() {
    if (state === 'transcribing') return { ok: false, error: '正在转写，请稍候' }
    if (state !== 'recording') return { ok: false, error: '没有在录音' }
    clearRecordTimer()
    clearPartialTimer()
    const token = generation
    const durationMs = (totalSamples / VOICE_SAMPLE_RATE) * 1000
    if (durationMs < minRecordingMs) {
      resetBuffer()
      state = 'idle'
      emit({ error: '说话时间太短' })
      return { ok: false, error: '说话时间太短' }
    }
    const pcm = int16ChunksToFloat32(chunks)
    resetBuffer()
    if (rmsFloat32(pcm) < minRms) {
      state = 'idle'
      emit({ error: '没有识别到说话内容' })
      return { ok: false, error: '没有识别到说话内容' }
    }
    state = 'transcribing'
    emit()
    try {
      const raw = await new Promise((resolve, reject) => {
        let settled = false
        const timer = setTimeout(() => {
          if (transcribeTimer === timer) transcribeTimer = null
          if (settled) return
          settled = true
          reject(new Error('语音识别超时，请重试'))
        }, transcribeTimeoutMs)
        timer.unref?.()
        transcribeTimer = timer
        Promise.resolve()
          .then(() => transcribe(pcm, VOICE_SAMPLE_RATE))
          .then(
            (value) => {
              if (settled) return
              settled = true
              clearTimeout(timer)
              if (transcribeTimer === timer) transcribeTimer = null
              resolve(value)
            },
            (error) => {
              if (settled) return
              settled = true
              clearTimeout(timer)
              if (transcribeTimer === timer) transcribeTimer = null
              reject(error)
            }
          )
      })
      if (token !== generation) return { ok: false, canceled: true, error: '已取消' }
      const text = cleanTranscript(raw)
      state = 'idle'
      if (!text) {
        emit({ error: '没有识别到说话内容' })
        return { ok: false, error: '没有识别到说话内容' }
      }
      emit()
      return { ok: true, text }
    } catch (error) {
      if (token !== generation) return { ok: false, canceled: true, error: '已取消' }
      const message = error && error.message ? error.message : String(error || '语音识别失败')
      state = 'idle'
      emit({ error: message })
      return { ok: false, error: message }
    }
  }

  function cancel(reason = '') {
    const wasActive = state !== 'idle'
    clearRecordTimer()
    clearPartialTimer()
    generation += 1
    resetBuffer()
    state = 'idle'
    if (wasActive || reason) emit(reason ? { error: reason } : {})
    return { ok: true }
  }

  return {
    start,
    pushChunk,
    end,
    cancel,
    getState: () => snapshot(),
    isRecording: () => state === 'recording'
  }
}
