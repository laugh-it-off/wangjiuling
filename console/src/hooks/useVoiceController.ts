import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { startVoiceCapture } from '../lib/voice-capture'
import {
  createVoiceController,
  type VoiceMessagePayload,
  type VoiceUiState
} from '../lib/voice-controller'

const INITIAL: VoiceUiState = {
  phase: 'idle',
  starting: false,
  ttsPlaying: false,
  modelReady: true,
  status: ''
}

export interface UseVoiceControllerOptions {
  mode?: 'text' | 'message'
  onTranscript?: (text: string) => void
  onPartial?: (text: string) => void
  onVoiceMessage?: (result: VoiceMessagePayload) => void
  onVoiceTranscript?: (result: { text: string }) => void
}

export function useVoiceController(options: UseVoiceControllerOptions, active = true) {
  const [state, setState] = useState<VoiceUiState>(INITIAL)
  const optionsRef = useRef(options)
  optionsRef.current = options
  const controllerRef = useRef<ReturnType<typeof createVoiceController> | null>(null)

  useEffect(() => {
    const controller = createVoiceController({
      client: api,
      startCapture: startVoiceCapture,
      mode: optionsRef.current.mode || 'text',
      onTranscript: (text) => optionsRef.current.onTranscript?.(text),
      onPartial: (text) => optionsRef.current.onPartial?.(text),
      onVoiceMessage: (result) => optionsRef.current.onVoiceMessage?.(result),
      onVoiceTranscript: (result) => optionsRef.current.onVoiceTranscript?.(result)
    })
    controllerRef.current = controller
    setState(controller.getState())
    const off = controller.subscribe(setState)
    controller.init()
    return () => {
      off()
      controller.dispose()
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!active) controllerRef.current?.setActive(false)
  }, [active])

  return {
    state,
    click: () => controllerRef.current?.click(),
    finish: (action: 'send' | 'transcribe' = 'send') => controllerRef.current?.finish(action),
    cancel: () => controllerRef.current?.cancel()
  }
}
