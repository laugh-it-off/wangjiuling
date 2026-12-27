import { describe, expect, it } from 'vitest'
import { ToolRegistry } from '../src/tools/registry.js'
import { canHideToTray } from '../src/runtime/app-launcher.js'
import { windowMatchesApp } from '../src/runtime/window-match.js'
import { SEED } from '../src/knowledge/seed.js'
import type { ToolDefinition } from '../src/tools/types.js'
import { createTaskConfirm } from '../app/features/task-confirm.mjs'

function dummyTool(name: string): ToolDefinition {
  return {
    name,
    description: '测试工具',
    parameters: { type: 'object', properties: {} },
    risk: 'green',
    async execute() {
      return { ok: true, text: name }
    }
  }
}

describe('tool registry', () => {
  it('registers/looks up tools and exposes a model catalog', () => {
    const registry = new ToolRegistry()
    registry.register(dummyTool('file.read')).register(dummyTool('web.search'))
    expect(registry.names()).toEqual(['file.read', 'web.search'])
    expect(registry.get('file.read')?.risk).toBe('green')
    expect(registry.has('web.search')).toBe(true)
    expect(registry.toModelTools().map((t) => t.name)).toEqual(['file.read', 'web.search'])
  })

  it('rejects duplicate registration', () => {
    const registry = new ToolRegistry()
    registry.register(dummyTool('file.read'))
    expect(() => registry.register(dummyTool('file.read'))).toThrow(/重复注册/)
  })
})

describe('app launch data fields', () => {
  it('tray/login behavior comes from app knowledge, not executor lists', () => {
    const wechat = SEED.find((a) => a.id === 'wechat')
    expect(wechat?.tray).toBe(true)
    expect(wechat?.relaunchNeedsLogin).toBe(true)
    expect(canHideToTray({ ...wechat!, id: 'custom' })).toBe(true)
    expect(canHideToTray({ id: 'custom', name: '自定义', aliases: [], tray: false })).toBe(false)
  })
})

describe('window matching', () => {
  it('matches process and UWP title rules, excludes browser search pages', () => {
    const procHit = { hwnd: 1, title: '微信', process: 'WeChat', rect: { x: 0, y: 0, w: 1, h: 1 } }
    expect(windowMatchesApp(procHit, ['wechat'], ['微信'])).toBe(true)
    const uwpHit = { hwnd: 2, title: '计算器', process: 'ApplicationFrameHost', rect: { x: 0, y: 0, w: 1, h: 1 } }
    expect(windowMatchesApp(uwpHit, ['calculator'], ['计算器'])).toBe(true)
    const searchPage = { hwnd: 3, title: '搜索 - 必应', process: '', rect: { x: 0, y: 0, w: 1, h: 1 } }
    expect(windowMatchesApp(searchPage, [], ['必应'])).toBe(false)
  })
})

describe('task modules', () => {
  it('confirm module starts idle and rejects unknown ids', () => {
    const confirm = createTaskConfirm({
      getConsoleWin: () => null,
      emit: () => {},
      showBubble: () => {},
      bubbleCtl: {}
    })
    expect(confirm.getPendingConfirmCount()).toBe(0)
    expect(confirm.confirmRequest('missing', 'once')).toMatchObject({ ok: false })
  })
})
