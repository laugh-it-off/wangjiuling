import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

let tmpDir = ''
let store: typeof import('../app/stores/memory-store.mjs')
let closeDb: (() => void) | undefined

beforeAll(async () => {
  const root = path.join(process.cwd(), '.tmp')
  fs.mkdirSync(root, { recursive: true })
  tmpDir = fs.mkdtempSync(path.join(root, 'memory-store-test-'))
  process.env.WANGJIULING_DATA_DIR = tmpDir
  process.env.WANGJIULING_PROFILE = path.join(tmpDir, 'profile')
  vi.resetModules()
  store = await import('../app/stores/memory-store.mjs')
  const data = await import('../app/core/data-store.mjs')
  closeDb = data.closeDb
})

afterAll(() => {
  try {
    closeDb?.()
  } catch {}
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('memory store integration', () => {
  it('creates a fresh database and finds Chinese sentences through keyword or LIKE fallback', () => {
    const a = store.addMemory({ kind: 'preference', text: '用户在做一个肥鱼桌宠4项目', importance: 0.9, source: 'test' })
    const b = store.addMemory({ kind: 'preference', text: '用户经常使用 qwen2.5 本地模型', importance: 0.7, source: 'test' })
    expect(a?.id).toBeGreaterThan(0)
    expect(b?.id).toBeGreaterThan(0)

    expect(store.searchMemories('我上次说的那个项目是什么').some((m: any) => m.id === a?.id)).toBe(true)
    expect(store.searchMemories('P4 项目').some((m: any) => m.id === a?.id)).toBe(true)
    expect(store.searchMemories('qwen2.5').some((m: any) => m.id === b?.id)).toBe(true)
    expect(store.searchMemories('项目', 1)).toHaveLength(1)
  })

  it('keeps memory delete and FTS in sync', () => {
    const m = store.addMemory({ kind: 'preference', text: '临时记忆-待删除', importance: 0.1, source: 'test' })
    expect(m?.id).toBeGreaterThan(0)
    store.deleteMemory(m!.id)
    expect(store.searchMemories('临时记忆').some((x: any) => x.id === m?.id)).toBe(false)
  })

  it('removes only historical interaction memories when cleaning up', () => {
    const interaction = store.addMemory({
      kind: 'event',
      text: '历史互动记忆-待清理',
      source: 'interaction'
    })
    const daily = store.addMemory({
      kind: 'event',
      text: '历史每日整理记忆-保留',
      source: 'daily'
    })
    expect(interaction?.id).toBeGreaterThan(0)
    expect(daily?.id).toBeGreaterThan(0)
    expect(store.deleteInteractionMemories()).toBeGreaterThan(0)
    expect(store.searchMemories('历史互动记忆').some((x: any) => x.id === interaction?.id)).toBe(false)
    expect(store.searchMemories('历史每日整理记忆').some((x: any) => x.id === daily?.id)).toBe(true)
  })

  it('stores an explicitly selected creation date', () => {
    const when = new Date(2026, 11, 18, 12).getTime()
    const m = store.addMemory({
      kind: 'episode',
      text: '指定日期记忆-2026-12-18',
      source: 'test',
      createdAt: when
    })
    expect(m?.createdAt).toBe(when)
    expect(store.listMemories(50).find((x: any) => x.id === m?.id)?.created_at).toBe(when)
  })

  it('replaces only the automatically extracted memories for one day', () => {
    const day = '2026-12-16'
    const noon = new Date(`${day}T12:00:00`).getTime()
    const nextNoon = new Date('2026-12-17T12:00:00').getTime()
    store.addMemory({
      kind: 'preference',
      text: '按天重新整理-当天自动记忆',
      source: 'daily',
      createdAt: noon
    })
    store.addMemory({
      kind: 'preference',
      text: '按天重新整理-次日自动记忆',
      source: 'daily',
      createdAt: nextNoon
    })
    store.addMemory({
      kind: 'preference',
      text: '按天重新整理-当天手动记忆',
      source: 'manual',
      createdAt: noon
    })
    expect(store.deleteDailyMemoriesForDate(day)).toBe(1)
    const texts = store.listMemories(200).map((x: any) => x.text)
    expect(texts).not.toContain('按天重新整理-当天自动记忆')
    expect(texts).toContain('按天重新整理-次日自动记忆')
    expect(texts).toContain('按天重新整理-当天手动记忆')
  })

  it('allows the same generated memory text on different days', () => {
    const first = store.addMemory({
      kind: 'preference',
      text: '每天喝一杯咖啡-跨天保留',
      source: 'daily',
      createdAt: new Date('2026-12-15T12:00:00').getTime(),
      dedupe: false
    })
    const second = store.addMemory({
      kind: 'preference',
      text: '每天喝一杯咖啡-跨天保留',
      source: 'daily',
      createdAt: new Date('2026-12-16T12:00:00').getTime(),
      dedupe: false
    })
    expect(first?.id).toBeGreaterThan(0)
    expect(second?.id).not.toBe(first?.id)
  })

  it('retrieves by query first and falls back to the five most recent memories', () => {
    expect(store.retrieveMemories('qwen2.5', 8).some((m: any) => String(m.text).includes('qwen2.5'))).toBe(true)

    const base = new Date('2030-01-01T12:00:00').getTime()
    for (let i = 1; i <= 10; i++) {
      store.addMemory({
        kind: 'preference',
        text: `最近回退记忆-${i}`,
        source: 'test',
        createdAt: base + i * 1000
      })
    }
    const matched = store.retrieveMemories('qwen2.5', 8)
    expect(matched.length).toBeGreaterThan(0)
    expect(matched.every((m: any) => String(m.text).includes('qwen2.5'))).toBe(true)

    const recent = store.retrieveMemories('zzzzzz-no-match', 8)
    expect(recent).toHaveLength(5)
    expect(recent.map((m: any) => m.text)).toEqual(
      Array.from({ length: 5 }, (_, i) => `最近回退记忆-${10 - i}`)
    )

    const withRelated = store.buildMemoryContext('zzzzzz-no-match', 1400)
    expect(withRelated).toContain('【相关记忆】')
    expect(withRelated).toContain('最近回退记忆-10')
    expect(withRelated).not.toContain('最近回退记忆-5')

    const withoutRelated = store.buildMemoryContext('zzzzzz-no-match', 1400, { includeRelated: false })
    expect(withoutRelated).not.toContain('【相关记忆】')
  })

  it('adds the sticker to a chat message after the reply was saved', () => {
    const id = store.addChatMessage('sticker-test', 'assistant', '先显示回复', null)
    expect(id).toBeGreaterThan(0)
    expect(
      store.updateChatMessageSticker(id, {
        id: 'pack/1',
        pack: 'pack',
        label: '好',
        url: 'https://example.com/sticker.png'
      })
    ).toBe(true)
    const item = store.recentChatMessages(10).find((x: any) => x.id === id)
    expect(item?.content).toBe('先显示回复')
    expect(item?.sticker).toMatchObject({
      id: 'pack/1',
      label: '好',
      url: 'https://example.com/sticker.png'
    })
  })

  it('persists knowledge and web references on chat messages', () => {
    const id = store.addChatMessage('ref-test', 'assistant', '带来源的回答', null, {
      knowledgeRefs: [
        {
          docId: 'kb-test',
          title: '记事本另存为',
          version: 2,
          folderPath: '记事本',
          entityName: '记事本',
          source: 'manual'
        }
      ],
      webRefs: [
        {
          title: '示例',
          url: 'https://example.com',
          snippet: '摘要'
        }
      ]
    })
    expect(id).toBeGreaterThan(0)
    const item = store.recentChatMessages(10).find((x: any) => x.id === id)
    expect(item?.knowledgeRefs).toEqual([
      expect.objectContaining({
        docId: 'kb-test',
        title: '记事本另存为',
        version: 2,
        folderPath: '记事本'
      })
    ])
    expect(item?.webRefs).toEqual([
      expect.objectContaining({ title: '示例', url: 'https://example.com' })
    ])
  })

  it('tracks chat message source and counts unanswered proactive messages', () => {
    const userId = store.addChatMessage('source-test', 'user', '真实用户消息')
    expect(userId).toBeGreaterThan(0)
    expect(store.countUnansweredProactiveMessages()).toBe(0)

    store.addChatMessage('source-test', 'assistant', '主动1', null, null, 'monologue')
    store.addChatMessage('source-test', 'assistant', '主动2', null, null, 'monologue')
    store.addChatMessage('source-test', 'assistant', '普通回复', null, null, 'chat')
    expect(store.countUnansweredProactiveMessages()).toBe(2)

    const items = store.recentChatMessages(10)
    expect(items.find((item: any) => item.content === '主动2')?.source).toBe('monologue')

    store.addChatMessage('source-test', 'user', '（戳了戳你）', null, null, 'interaction')
    expect(store.countUnansweredProactiveMessages()).toBe(0)
  })

  it('persists local voice message metadata with a chat message', () => {
    const audio = {
      id: '11111111-1111-4111-8111-111111111111',
      mime: 'audio/wav',
      durationMs: 1800
    }
    const id = store.addChatMessage('voice-test', 'user', '语音转写内容', null, null, 'chat', audio)
    expect(id).toBeGreaterThan(0)
    const item = store.recentChatMessages(10).find((row: any) => row.id === id)
    expect(item?.audio).toEqual(audio)
    expect(item?.source).toBe('chat')
  })

  it('pages chat history newest first and searches across all local history', () => {
    const first = store.addChatMessage('page-test', 'user', '分页记录-甲-唯一')
    const second = store.addChatMessage('page-test', 'assistant', '分页记录-乙-唯一')
    const third = store.addChatMessage('page-test', 'user', '分页记录-丙-唯一')
    expect(first).toBeGreaterThan(0)

    const page1 = store.chatHistoryPage({ limit: 2 })
    expect(page1.items.map((item: any) => item.content)).toEqual([
      '分页记录-丙-唯一',
      '分页记录-乙-唯一'
    ])
    expect(page1.hasMore).toBe(true)

    const page2 = store.chatHistoryPage({ limit: 2, beforeId: second! })
    expect(page2.items.some((item: any) => item.id === first)).toBe(true)
    expect(page2.items.some((item: any) => item.id === third)).toBe(false)

    const found = store.chatHistoryPage({ query: '分页记录-甲-唯一', limit: 10 })
    expect(found.items.map((item: any) => item.id)).toEqual([first])
    expect(found.hasMore).toBe(false)

    store.addChatMessage('like-test', 'user', '进度 100% 完成')
    store.addChatMessage('like-test', 'user', '进度 1000 完成')
    const percent = store.chatHistoryPage({ query: '100%', limit: 10 })
    expect(percent.items.map((item: any) => item.content)).toEqual(['进度 100% 完成'])
  })
})
