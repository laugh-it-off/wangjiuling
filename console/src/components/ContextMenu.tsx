import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'

type MenuAction = 'cut' | 'copy' | 'paste' | 'selectAll'

type MenuItem = {
  action: MenuAction
  label: string
  shortcut: string
}

type MenuState = {
  x: number
  y: number
  items: MenuItem[]
}

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'range',
  'file',
  'color',
  'image',
  'hidden',
  'password'
])

function inputHasSelection(input: HTMLInputElement | HTMLTextAreaElement): boolean {
  try {
    return (
      typeof input.selectionStart === 'number' &&
      typeof input.selectionEnd === 'number' &&
      input.selectionStart !== input.selectionEnd
    )
  } catch {
    return false
  }
}

function domSelectionText(): string {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed) return ''
  return selection.toString().trim()
}

export default function ContextMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function onContextMenu(e: MouseEvent) {
      const target = e.target instanceof Element ? e.target : null
      if (target && menuRef.current?.contains(target)) return

      const input = target?.closest('input, textarea') as HTMLInputElement | HTMLTextAreaElement | null
      const inputType = input && input.tagName === 'INPUT' ? (input as HTMLInputElement).type.toLowerCase() : ''
      const isTextInput = Boolean(input && !NON_TEXT_INPUT_TYPES.has(inputType))
      const canEditInput = Boolean(isTextInput && input && !input.disabled && !input.readOnly)
      const canEditContent = Boolean(target && target instanceof HTMLElement && target.isContentEditable)
      const editable = canEditInput || canEditContent
      // 知识库、形象等行有自己的右键菜单；输入框内仍保留文本菜单。
      if (target?.closest('[data-kb-row], [data-own-contextmenu]') && !editable) return
      const hasSelection = isTextInput
        ? inputHasSelection(input as HTMLInputElement | HTMLTextAreaElement)
        : Boolean(domSelectionText())

      const items: MenuItem[] = []
      if (editable && hasSelection) items.push({ action: 'cut', label: '剪切', shortcut: 'Ctrl+X' })
      if (hasSelection) items.push({ action: 'copy', label: '复制', shortcut: 'Ctrl+C' })
      if (editable) items.push({ action: 'paste', label: '粘贴', shortcut: 'Ctrl+V' })
      if (editable || hasSelection) items.push({ action: 'selectAll', label: '全选', shortcut: 'Ctrl+A' })
      if (!items.length) return

      e.preventDefault()
      setMenu({ x: e.clientX, y: e.clientY, items })
    }

    window.addEventListener('contextmenu', onContextMenu, true)
    return () => window.removeEventListener('contextmenu', onContextMenu, true)
  }, [])

  useEffect(() => {
    if (!menu) return
    function close() {
      setMenu(null)
    }
    function onPointerDown(e: MouseEvent) {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return
      close()
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('wheel', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('wheel', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('scroll', close, true)
    }
  }, [menu])

  useLayoutEffect(() => {
    const el = menuRef.current
    if (!menu || !el) return
    const rect = el.getBoundingClientRect()
    const pad = 6
    const left = Math.max(pad, Math.min(menu.x, window.innerWidth - rect.width - pad))
    const top = Math.max(pad, Math.min(menu.y, window.innerHeight - rect.height - pad))
    if (left !== menu.x || top !== menu.y) setMenu({ ...menu, x: left, y: top })
  }, [menu])

  if (!menu) return null
  return createPortal(
    <div
      ref={menuRef}
      className="context-menu"
      role="menu"
      style={{ left: menu.x, top: menu.y }}
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.items.map((item) => (
        <button
          key={item.action}
          type="button"
          role="menuitem"
          className="context-menu-item"
          onClick={() => {
            api.contextMenu(item.action)
            setMenu(null)
          }}
        >
          <span>{item.label}</span>
          <span className="context-menu-shortcut">{item.shortcut}</span>
        </button>
      ))}
    </div>,
    document.body
  )
}
