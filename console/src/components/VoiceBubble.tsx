import { useEffect, useRef, useState } from 'react'
import { api, type VoiceAudioMeta } from '../api'

function durationLabel(ms: number): string {
  const seconds = Math.max(1, Math.round(Number(ms) / 1000))
  if (seconds >= 60) {
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  }
  return `${seconds}″`
}

export default function VoiceBubble({
  audio,
  transcript
}: {
  audio: VoiceAudioMeta
  transcript?: string
}) {
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle')
  const [error, setError] = useState('')
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const urlRef = useRef('')

  useEffect(() => {
    return () => {
      try {
        audioRef.current?.pause()
      } catch {}
      if (urlRef.current) {
        try {
          URL.revokeObjectURL(urlRef.current)
        } catch {}
      }
    }
  }, [])

  async function toggle() {
    if (state === 'playing') {
      try {
        audioRef.current?.pause()
      } catch {}
      setState('idle')
      return
    }
    if (state === 'loading') return
    try {
      let player = audioRef.current
      if (!player) {
        setState('loading')
        setError('')
        const result = await api.getVoiceMessage(audio.id)
        if (!result.ok || !result.data) throw new Error(result.error || '语音读取失败')
        const binary = atob(result.data)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        const blob = new Blob([bytes], { type: result.mime || audio.mime || 'audio/wav' })
        const url = URL.createObjectURL(blob)
        urlRef.current = url
        player = new Audio(url)
        audioRef.current = player
        player.onended = () => setState('idle')
      }
      await player.play()
      setState('playing')
    } catch (e) {
      setState('idle')
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <button
      type="button"
      className="chat-voice-bubble"
      title={error || transcript || '语音消息'}
      aria-label={`语音消息 ${durationLabel(audio.durationMs)}${transcript ? `，转写：${transcript}` : ''}`}
      onClick={() => void toggle()}
    >
      <span className="chat-voice-bubble-play" aria-hidden="true">
        {state === 'loading' ? '…' : state === 'playing' ? '❚❚' : '▶'}
      </span>
      <svg className="chat-voice-bubble-wave" viewBox="0 0 34 18" aria-hidden="true">
        <path d="M2 9h3M7 5v8M11 2v14M15 6v6M19 3v12M23 7v4M27 5v8M31 9h2" />
      </svg>
      <span className="chat-voice-bubble-duration">{durationLabel(audio.durationMs)}</span>
      {error && <span className="chat-voice-bubble-error">!</span>}
    </button>
  )
}
