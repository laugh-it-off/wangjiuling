import { useEffect, useRef } from 'react'

export default function VideoThumb({ src }: { src?: string }) {
  const ref = useRef<HTMLVideoElement | null>(null)
  useEffect(() => {
    const video = ref.current
    if (!video || !src) return
    const seek = () => {
      try {
        if (video.readyState >= 2) video.currentTime = 0.05
      } catch {}
    }
    video.addEventListener('loadeddata', seek, { once: true })
    if (video.readyState >= 2) seek()
    return () => {
      try {
        video.removeEventListener('loadeddata', seek)
      } catch {}
    }
  }, [src])
  if (!src) return <div className="skin-video-no-preview" />
  return (
    <video
      ref={ref}
      className="skin-video-thumb"
      src={src}
      muted
      playsInline
      preload="metadata"
    />
  )
}
