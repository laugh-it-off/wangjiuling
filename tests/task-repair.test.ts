import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  classifyFailureText,
  decideDialogAction,
  extractTargetLabels,
  isWriteOrSaveStep,
  tryRepairTaskBlocker
} from '../src/runtime/task-repair.js'

let tmpDir = ''

beforeAll(() => {
  const root = path.join(process.cwd(), '.tmp')
  fs.mkdirSync(root, { recursive: true })
  tmpDir = fs.mkdtempSync(path.join(root, 'task-repair-test-'))
})

afterAll(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('task repair rules', () => {
  it('recognizes known dialogs and refuses unknown or unapproved overwrite', () => {
    const overwrite = {
      title: '确认另存为',
      body: '文件已存在',
      buttons: ['是(Y)', '否(N)'],
      isSaveStep: true,
      targetPath: 'D:\\wangjiuling-test\\临时\\a.txt'
    }
    expect(decideDialogAction({ ...overwrite, redApproved: true })).toBe('overwrite')
    expect(decideDialogAction({ ...overwrite, redApproved: false })).toBe('unknown')
    expect(
      decideDialogAction({
        title: '某个提示',
        body: '请选择',
        buttons: ['确定', '取消'],
        isSaveStep: true,
        redApproved: true,
        targetPath: 'D:\\wangjiuling-test\\临时\\a.txt'
      })
    ).toBe('unknown')
    expect(
      decideDialogAction({
        title: '连接失败',
        body: '是否重试',
        buttons: ['重试', '取消'],
        isSaveStep: false,
        redApproved: false,
        targetPath: ''
      })
    ).toBe('retry')
    expect(
      decideDialogAction({
        title: '用户账户控制',
        body: '是否允许',
        buttons: ['是', '否'],
        isSaveStep: true,
        redApproved: true,
        targetPath: 'E:\\a.txt'
      })
    ).toBe('security')
  })

  it('extracts generic target labels from the step and skill', () => {
    const labels = extractTargetLabels(
      { args: { window: '微信' } },
      {
        steps: [
          { op: 'openApp', name: '微信' },
          { op: 'activate', window: '微信' },
          { op: 'assertWindow', window: 'Weixin' }
        ]
      }
    )
    expect(labels).toEqual(['微信', 'Weixin'])
  })

  it('classifies write steps and failure text without app-specific rules', () => {
    expect(isWriteOrSaveStep({ tool: 'file_write' })).toBe(true)
    expect(isWriteOrSaveStep({ skillId: 'file.saveAs' })).toBe(true)
    expect(isWriteOrSaveStep({ skillId: 'wechat.send' }, { id: 'wechat.send', steps: [] })).toBe(false)
    expect(classifyFailureText('helper timeout: appWindows')).toBe('unknown')
    expect(classifyFailureText('找不到按钮')).toBe('control')
    expect(classifyFailureText('应用未响应')).toBe('unresponsive')
    expect(classifyFailureText('请扫码登录')).toBe('login')
  })

  it('creates a missing parent directory for an explicit write path', async () => {
    const target = path.join(tmpDir, 'nested', 'more', 'out.txt')
    const hands: any = {
      dialogs: async () => ({ dialogs: [] }),
      elements: async () => ({ elements: [] }),
      windows: async () => [],
      foreground: async () => null,
      screenshot: async () => ({ ok: true }),
      activate: async () => ({ ok: true })
    }
    const result = await tryRepairTaskBlocker({
      task: '写入测试文件',
      step: { tool: 'file_write', name: '写入文件', args: { path: target, content: 'x' } },
      skill: null,
      failure: 'ENOENT: no such file or directory',
      observation: { windowTitle: '', process: '', sensitive: false },
      permission: { risk: 'yellow' },
      hands,
      runsDir: '',
      taskId: 'repair-test',
      repairIndex: 1,
      log: () => {}
    })
    expect(result.repaired).toBe(true)
    expect(result.retry).toBe(true)
    expect(fs.existsSync(path.dirname(target))).toBe(true)
  })

  it('reactivates a target window and retries on a generic interaction failure', async () => {
    let activated = 0
    const hands: any = {
      dialogs: async () => ({ dialogs: [] }),
      elements: async () => ({ elements: [] }),
      windows: async () => [
        { hwnd: 1, title: '无标题 - 记事本', process: 'notepad', rect: { x: 0, y: 0, w: 400, h: 300 } }
      ],
      foreground: async () => ({ hwnd: 2, title: '其他窗口', process: 'other' }),
      activate: async (hwnd: number) => {
        activated = hwnd
        return { ok: true }
      },
      screenshot: async () => ({ ok: true })
    }
    const result = await tryRepairTaskBlocker({
      task: '在记事本里输入',
      step: { skillId: 'test.type', name: '输入', args: {} },
      skill: { id: 'test.type', name: '测试输入', steps: [{ op: 'activate', window: '记事本' }] },
      failure: '点击失败，按钮没有反应',
      observation: { windowTitle: '其他窗口', process: 'other', sensitive: false },
      permission: { risk: 'yellow' },
      hands,
      runsDir: '',
      taskId: 'repair-focus',
      repairIndex: 1,
      log: () => {}
    })
    expect(result.repaired).toBe(true)
    expect(result.retry).toBe(true)
    expect(activated).toBe(1)
  })

  it('allows known retry dialogs for a computer use repair step', async () => {
    let clicked = 0
    const hands: any = {
      dialogs: async () => ({
        dialogs: [{ hwnd: 8, title: '连接失败', process: 'notepad', rect: { x: 0, y: 0, w: 300, h: 120 } }]
      }),
      elements: async () => ({
        elements: [
          { name: '是否重试', role: 'Text', automationId: '', className: '', enabled: true, rect: { x: 0, y: 0, w: 10, h: 10 } },
          { name: '重试', role: 'Button', automationId: '', className: '', enabled: true, rect: { x: 0, y: 0, w: 10, h: 10 } }
        ]
      }),
      clickElement: async () => {
        clicked += 1
        return { ok: true }
      },
      screenshot: async () => ({ ok: true }),
      windows: async () => [],
      foreground: async () => ({ hwnd: 8, title: '连接失败', process: 'notepad' })
    }
    const result = await tryRepairTaskBlocker({
      task: '在记事本里输入',
      step: { tool: 'computer_use', name: '操作电脑', args: {} },
      failure: '点击失败',
      observation: { windowTitle: '连接失败', process: 'notepad', sensitive: false },
      permission: { risk: 'yellow' },
      hands,
      runsDir: '',
      taskId: 'repair-cua-dialog',
      repairIndex: 1,
      log: () => {}
    })
    expect(clicked).toBe(1)
    expect(result.repaired).toBe(true)
  })

  it('confirms an approved overwrite dialog and verifies the file update', async () => {
    const target = path.join(tmpDir, 'overwrite.txt')
    fs.writeFileSync(target, 'old')
    let clicked = 0
    const hands: any = {
      dialogs: async () => ({
        dialogs: [{ hwnd: 7, title: '确认另存为', process: 'notepad', rect: { x: 0, y: 0, w: 300, h: 120 } }]
      }),
      elements: async () => ({
        elements: [
          { name: '文件已存在，是否替换？', role: 'Text', automationId: '', className: '', enabled: true, rect: { x: 0, y: 0, w: 10, h: 10 } },
          { name: '是(Y)', role: 'Button', automationId: '', className: '', enabled: true, rect: { x: 0, y: 0, w: 10, h: 10 } }
        ]
      }),
      clickElement: async () => {
        clicked += 1
        fs.writeFileSync(target, 'new')
        return { ok: true }
      },
      screenshot: async () => ({ ok: true }),
      windows: async () => [],
      foreground: async () => ({ hwnd: 7, title: '确认另存为', process: 'notepad' })
    }
    const result = await tryRepairTaskBlocker({
      task: '保存文件',
      step: { skillId: 'file.saveAs', name: '保存文件', args: { path: target } },
      skill: { id: 'file.saveAs', name: '保存文件', steps: [] },
      failure: '保存对话框没有响应',
      observation: { windowTitle: '确认另存为', process: 'notepad', sensitive: false },
      permission: { risk: 'red', decision: 'confirm', userDecision: 'once' },
      hands,
      runsDir: '',
      taskId: 'repair-overwrite',
      repairIndex: 1,
      log: () => {}
    })
    expect(clicked).toBe(1)
    expect(result.repaired).toBe(true)
    expect(result.retry).toBe(true)
    expect(fs.readFileSync(target, 'utf8')).toBe('new')
  })

  it('never clicks an unknown dialog', async () => {
    let clicked = 0
    const hands: any = {
      dialogs: async () => ({
        dialogs: [
          { hwnd: 9, title: '一个未知提示', process: 'demo', rect: { x: 0, y: 0, w: 300, h: 120 } }
        ]
      }),
      elements: async () => ({
        elements: [
          { name: '未知内容', role: 'Text', automationId: '', className: '', enabled: true, rect: { x: 0, y: 0, w: 10, h: 10 } },
          { name: '确定', role: 'Button', automationId: '', className: '', enabled: true, rect: { x: 0, y: 0, w: 10, h: 10 } }
        ]
      }),
      foreground: async () => ({ hwnd: 9, title: '一个未知提示', process: 'demo' }),
      windows: async () => [],
      screenshot: async () => ({ ok: true }),
      clickElement: async () => {
        clicked += 1
        return { ok: true }
      }
    }
    const result = await tryRepairTaskBlocker({
      task: '测试未知弹窗',
      step: { skillId: 'demo.action', name: '某个操作', args: {} },
      skill: { id: 'demo.action', name: '某个操作', steps: [] },
      failure: '操作失败',
      observation: { windowTitle: '一个未知提示', process: 'demo', sensitive: false },
      permission: { risk: 'yellow' },
      hands,
      runsDir: '',
      taskId: 'repair-unknown',
      repairIndex: 1,
      log: () => {}
    })
    expect(clicked).toBe(0)
    expect(result.repaired).toBe(false)
  })
})
