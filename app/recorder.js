let recorder = null
let displayStream = null
let micStream = null
let chunkChain = Promise.resolve()
let starting = false
let stopRequested = false

function cleanup() {
  const streams = [displayStream, micStream]
  displayStream = null
  micStream = null
  for (const stream of streams) {
    try {
      for (const track of stream ? stream.getTracks() : []) track.stop()
    } catch {}
  }
  recorder = null
}

function stopRecorder() {
  if (recorder && recorder.state !== 'inactive') {
    try {
      recorder.stop()
    } catch (e) {
      window.recorderApi.error(String(e && e.message ? e.message : e))
    }
    return
  }
  if (displayStream || micStream) {
    chunkChain.then(() => {
      cleanup()
      window.recorderApi.done({ ok: true })
    })
    return
  }
  window.recorderApi.done({ ok: true })
}

async function startRecorder(opts = {}) {
  if (starting || recorder) return
  starting = true
  stopRequested = false
  let warning = ''
  try {
    const systemAudio = opts.systemAudio !== false
    const microphone = opts.microphone === true
    const display = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 15, max: 20 } },
      audio: systemAudio
    })
    displayStream = display
    if (microphone) {
      try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true })
      } catch (e) {
        warning = '麦克风不可用，本次只录入了系统声音'
      }
    }
    const tracks = [...display.getVideoTracks()]
    if (systemAudio) tracks.push(...display.getAudioTracks())
    if (micStream) tracks.push(...micStream.getAudioTracks())
    const stream = new MediaStream(tracks)
    if (!stream.getVideoTracks().length) throw new Error('没有拿到视频轨')
    const hasAudio = stream.getAudioTracks().length > 0
    const candidates = hasAudio
      ? [
          'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
          'video/mp4;codecs=avc1,mp4a.40.2',
          'video/mp4'
        ]
      : ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4']
    const mime = candidates.find((item) => MediaRecorder.isTypeSupported(item))
    if (!mime) throw new Error('当前 Electron 不支持 MP4 录屏')
    const options = { videoBitsPerSecond: 1200000, mimeType: mime }
    if (hasAudio) options.audioBitsPerSecond = 96000
    const rec = new MediaRecorder(stream, options)
    recorder = rec
    rec.ondataavailable = (event) => {
      if (!event.data || !event.data.size) return
      chunkChain = chunkChain
        .then(async () => {
          const buf = await event.data.arrayBuffer()
          window.recorderApi.chunk(new Uint8Array(buf))
        })
        .catch((e) => window.recorderApi.error(String(e && e.message ? e.message : e)))
    }
    rec.onerror = (event) => {
      const detail = event && event.error && event.error.message ? event.error.message : 'MediaRecorder 出错'
      window.recorderApi.error(detail)
    }
    rec.onstop = () => {
      chunkChain
        .then(() => {
          cleanup()
          window.recorderApi.done({ ok: true, warning })
        })
        .catch((e) => {
          cleanup()
          window.recorderApi.done({ ok: false, error: String(e && e.message ? e.message : e), warning })
        })
    }
    rec.start(1000)
    starting = false
    window.recorderApi.started({
      ok: true,
      hasVideo: true,
      hasAudio,
      hasMic: !!micStream,
      mime: rec.mimeType || mime,
      warning
    })
    if (stopRequested) stopRecorder()
  } catch (e) {
    starting = false
    cleanup()
    window.recorderApi.started({ ok: false, error: String(e && e.message ? e.message : e) })
  }
}

window.recorderApi.onStart((opts) => {
  void startRecorder(opts)
})
window.recorderApi.onStop(() => {
  if (starting) {
    stopRequested = true
    return
  }
  stopRecorder()
})

// 由主进程用 executeJavaScript(userGesture=true) 调用，满足 getDisplayMedia 的瞬时手势要求。
window.__startRecorder = (opts) => startRecorder(opts || {})
