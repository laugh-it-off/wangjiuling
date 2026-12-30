import { useEffect, useRef } from 'react'

type EscapeEntry = {
  id: symbol
  close: () => void
}

const entries: EscapeEntry[] = []
let listening = false

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  const top = entries[entries.length - 1]
  if (top) top.close()
}

function listen() {
  if (listening || typeof window === 'undefined') return
  window.addEventListener('keydown', onKeyDown)
  listening = true
}

function unlisten() {
  if (!listening || typeof window === 'undefined') return
  window.removeEventListener('keydown', onKeyDown)
  listening = false
}

export function useEscapeKey(active: boolean, onEscape: () => void) {
  const callbackRef = useRef(onEscape)
  callbackRef.current = onEscape
  const idRef = useRef<symbol | null>(null)
  if (!idRef.current) idRef.current = Symbol('escape')

  useEffect(() => {
    if (!active) return
    const entry: EscapeEntry = {
      id: idRef.current as symbol,
      close: () => callbackRef.current()
    }
    entries.push(entry)
    listen()
    return () => {
      const index = entries.findIndex((item) => item.id === entry.id)
      if (index >= 0) entries.splice(index, 1)
      if (entries.length === 0) unlisten()
    }
  }, [active])
}
