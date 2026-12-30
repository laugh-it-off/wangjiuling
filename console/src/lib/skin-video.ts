export function probeVideoSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    if (!url) {
      reject(new Error('缺少视频地址'))
      return
    }
    const video = document.createElement('video')
    let settled = false
    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('读取视频尺寸超时'))
    }, 4000)
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      fn()
    }
    video.preload = 'metadata'
    video.muted = true
    video.onloadedmetadata = () =>
      finish(() => resolve({ width: video.videoWidth || 0, height: video.videoHeight || 0 }))
    video.onerror = () => finish(() => reject(new Error('无法读取视频尺寸')))
    video.src = url
  })
}

export function captureFirstFrameDataUrl(url: string): Promise<string> {
  return new Promise((resolve) => {
    if (!url) {
      resolve('')
      return
    }
    const video = document.createElement('video')
    let settled = false
    const finish = (value = '') => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      try {
        video.pause()
      } catch {}
      try {
        video.removeAttribute('src')
        video.load()
      } catch {}
      resolve(value)
    }
    const timer = window.setTimeout(() => finish(''), 5000)
    video.preload = 'auto'
    video.muted = true
    video.playsInline = true
    video.onloadeddata = () => {
      let drawn = false
      const draw = () => {
        if (drawn) return
        drawn = true
        try {
          const width = video.videoWidth || 0
          const height = video.videoHeight || 0
          if (!width || !height) {
            finish('')
            return
          }
          const maxSide = 512
          const scale = Math.min(1, maxSide / Math.max(width, height))
          const canvas = document.createElement('canvas')
          canvas.width = Math.max(1, Math.round(width * scale))
          canvas.height = Math.max(1, Math.round(height * scale))
          const ctx = canvas.getContext('2d')
          if (!ctx) {
            finish('')
            return
          }
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
          const data = canvas.toDataURL('image/png')
          finish(data && data.startsWith('data:image/png;base64,') ? data : '')
        } catch {
          finish('')
        }
      }
      try {
        video.currentTime = 0.05
      } catch {
        draw()
        return
      }
      video.addEventListener('seeked', draw, { once: true })
      window.setTimeout(draw, 800)
    }
    video.onerror = () => finish('')
    video.src = url
  })
}
