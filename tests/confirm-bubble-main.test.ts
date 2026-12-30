import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  windows: [] as any[]
}))

vi.mock('electron', () => {
  class FakeBrowserWindow {
    destroyed = false
    visible = false
    focusable = false
    bounds = { x: 0, y: 0, width: 260, height: 190 }
    webContents: any
    constructor() {
      this.webContents = {
        isLoading: () => false,
        on: () => {},
        once: () => {},
        invalidate: () => {},
        executeJavaScript: async () => 120,
        setZoomFactor: (value: number) => {
          this.webContents.zoomFactor = value
        }
      }
      mock.windows.push(this)
    }
    async loadFile() {}
    isDestroyed() {
      return this.destroyed
    }
    setBounds(bounds: any) {
      this.bounds = { ...this.bounds, ...bounds }
    }
    getBounds() {
      return { ...this.bounds }
    }
    setFocusable(value: boolean) {
      this.focusable = value
    }
    showInactive() {
      this.visible = true
    }
    hide() {
      this.visible = false
    }
    isVisible() {
      return this.visible
    }
  }
  return {
    BrowserWindow: FakeBrowserWindow,
    ipcMain: {
      on: (name: string, fn: (...args: any[]) => any) => mock.handlers.set(name, fn)
    },
    screen: {
      getDisplayNearestPoint: () => ({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 }
      })
    }
  }
})

import { initConfirmBubble } from '../app/ui/confirm-bubble.mjs'

describe('确认气泡主进程转发', () => {
  beforeEach(() => {
    mock.windows.length = 0
  })

  it('回答输入请求会变成可聚焦窗口，并把文字交给回调', async () => {
    const ctl = initConfirmBubble({
      getPetWindow: () => ({
        isDestroyed: () => false,
        getBounds: () => ({ x: 100, y: 100, width: 180, height: 200 })
      }),
      getAnchor: () => ({ x: 0.5, top: 0.04 }),
      getOffset: () => ({ x: 0, y: 0 }),
      getOpacity: () => 0.3
    })
    const decisions: any[] = []
    const shown = ctl.showConfirm(
      {
        id: 'answer-1',
        compact: true,
        question: '要用哪个文件？',
        input: { placeholder: '直接输入回答', submitId: 'send' },
        options: [
          { id: 'send', label: '发送' },
          { id: 'cancel', label: '稍后' }
        ]
      },
      (decision: string, extra: any) => decisions.push({ decision, extra })
    )
    expect(shown).toBe(true)
    await Promise.resolve()
    await Promise.resolve()
    const win = mock.windows[0]
    expect(win.focusable).toBe(true)
    expect(win.bounds.width).toBe(260)

    mock.handlers.get('confirm-bubble:choice')?.(
      {},
      { id: 'answer-1', decision: 'send', text: '用第二个' }
    )
    expect(decisions).toEqual([
      { decision: 'send', extra: { text: '用第二个' } }
    ])
    expect(win.focusable).toBe(false)
    expect(win.visible).toBe(false)
  })

  it('普通确认不进入可聚焦输入状态', async () => {
    const ctl = initConfirmBubble({
      getPetWindow: () => ({
        isDestroyed: () => false,
        getBounds: () => ({ x: 100, y: 100, width: 180, height: 200 })
      })
    })
    ctl.showConfirm(
      {
        id: 'confirm-1',
        question: '允许操作吗？',
        options: [{ id: 'once', label: '允许' }]
      },
      () => {}
    )
    await Promise.resolve()
    await Promise.resolve()
    const win = mock.windows[0]
    expect(win.focusable).toBe(false)
    ctl.hideConfirm('confirm-1')
  })

  it('跟随桌宠外观缩放确认气泡窗口', async () => {
    const ctl = initConfirmBubble({
      getPetWindow: () => ({
        isDestroyed: () => false,
        getBounds: () => ({ x: 100, y: 100, width: 180, height: 200 })
      }),
      getBubbleScale: () => 0.5
    })
    ctl.showConfirm(
      {
        id: 'confirm-scale',
        question: '允许操作吗？',
        options: [{ id: 'once', label: '允许' }]
      },
      () => {}
    )
    await Promise.resolve()
    await Promise.resolve()
    const win = mock.windows[0]
    expect(win.bounds.width).toBe(130)
    expect(win.bounds.height).toBe(60)
    expect(win.webContents.zoomFactor).toBe(0.5)
    ctl.hideConfirm('confirm-scale')
  })
})
