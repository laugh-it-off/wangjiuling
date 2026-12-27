import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      handlers.set(channel, fn)
    }
  },
  dialog: { showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) }
}))

const TEST_BASE = path.join(process.cwd(), '.tmp', '阶段2知识库测试')

describe('主进程知识库服务', () => {
  let dir = ''
  let secondDir = ''

  beforeAll(() => {
    fs.mkdirSync(TEST_BASE, { recursive: true })
    dir = fs.mkdtempSync(path.join(TEST_BASE, 'kb-base-'))
    secondDir = fs.mkdtempSync(path.join(TEST_BASE, 'kb-base-ipc-'))
  })

  afterAll(() => {
    for (const d of [dir, secondDir]) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
      } catch {}
    }
  })

  it('提供唯一实例、检索和读取入口', async () => {
    const { createKnowledgeBase } = await import('../app/features/knowledge-base.mjs')
    const base = createKnowledgeBase({ dataDir: dir, log: () => {}, seedBasicKnowledge: false })
    try {
      expect(base.isReady()).toBe(true)
      const svc = base.getService()
      expect(svc).toBeTruthy()
      const doc = await svc.createDocument({
        title: '聊天知识测试',
        kind: 'note',
        entityId: 'general',
        source: 'manual',
        body: '这条内容用于验证共享知识库服务的检索入口'
      })
      expect((await base.search({ query: '共享知识库服务' })).results[0]?.docId).toBe(doc.id)
      expect(base.getDocument(doc.id).id).toBe(doc.id)
      expect(base.getService()).toBe(svc)
    } finally {
      base.close()
    }
    expect(base.isReady()).toBe(false)
  })

  it('知识库 IPC 复用外部传入的同一个实例，且不代为关闭', async () => {
    const { createKnowledgeBase } = await import('../app/features/knowledge-base.mjs')
    const { initKnowledgeIpc } = await import('../app/features/knowledge-ipc.mjs')
    const base = createKnowledgeBase({ dataDir: secondDir, log: () => {}, seedBasicKnowledge: false })
    const ctl = initKnowledgeIpc({
      log: () => {},
      knowledgeBase: base,
      chat: { getWebRuntime: async () => ({}) },
      getConsoleWin: () => null
    })
    try {
      expect(ctl.getService()).toBe(base.getService())
      const handler = handlers.get('console:knowledge:list')
      expect(handler).toBeTruthy()
      const res = (await handler!({}, {})) as { ok: boolean }
      expect(res.ok).toBe(true)
    } finally {
      ctl.close()
    }
    expect(base.isReady()).toBe(true)
    base.close()
  })
})
