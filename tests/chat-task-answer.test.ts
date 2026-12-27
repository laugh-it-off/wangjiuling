import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  answerCalls: [] as string[]
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, fn: (...args: any[]) => any) => mock.handlers.set(name, fn),
    on: () => {},
    removeHandler: () => {}
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(String(s)),
    decryptString: (b: Buffer) => Buffer.from(b).toString()
  }
}))

let tempDir = ''
let cleanupEnv = ''
let chatCtl: any
let taskReplyText: any

beforeAll(async () => {
  tempDir = path.join(process.cwd(), '.tmp', `test-chat-answer-${process.pid}-${Date.now()}`)
  fs.mkdirSync(tempDir, { recursive: true })
  cleanupEnv = process.env.WANGJIULING_DATA_DIR || ''
  process.env.WANGJIULING_DATA_DIR = tempDir
  const chatModule = await import('../app/features/chat.mjs')
  taskReplyText = chatModule.taskReplyText
  chatCtl = chatModule.initChat({
    log: () => {},
    answerPendingTask: (text: string) => {
      mock.answerCalls.push(text)
      return { handled: true, taskId: 'task-test' }
    }
  })
})

afterAll(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true })
  } catch {}
  if (cleanupEnv) process.env.WANGJIULING_DATA_DIR = cleanupEnv
  else delete process.env.WANGJIULING_DATA_DIR
})

describe('chat task answer routing', () => {
  it('routes the next chat message to a paused task and does not start normal chat', async () => {
    const handler = mock.handlers.get('console:chat:send')
    expect(typeof handler).toBe('function')
    const result = await handler({}, [{ role: 'user', content: '是的，继续' }], 'chat')
    expect(mock.answerCalls).toEqual(['是的，继续'])
    expect(result.ok).toBe(true)
    expect(result.taskAnswer).toBe(true)
    expect(result.content).toBe('')
    expect(result.debug).toEqual({ calls: [] })
  })

  it('persists task messages in the chat history', async () => {
    const added = chatCtl.addTaskMessage('任务进展消息', '任务')
    expect(added.ok).toBe(true)
    const history = await mock.handlers.get('console:chat:history')!({}, 30)
    expect(history.ok).toBe(true)
    expect(
      history.items.some(
        (item: any) => item.role === 'assistant' && item.content === '任务进展消息'
      )
    ).toBe(true)
  })

  it('uses the task finalMessage as the final reply when present', () => {
    expect(taskReplyText({ ok: true, finalMessage: '全部搞定了' })).toBe('全部搞定了')
    expect(taskReplyText({ ok: false, error: '磁盘满' })).toContain('任务没做成')
  })
})
