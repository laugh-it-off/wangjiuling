import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { KnowledgeService } from '../src/kb/service.js'

const TEST_BASE = path.join(process.cwd(), '.tmp', '阶段2知识库测试')

describe('knowledge candidate ordering under candidate caps', () => {
  let dir = ''
  let svc: KnowledgeService
  let targetId = ''

  beforeAll(async () => {
    fs.mkdirSync(TEST_BASE, { recursive: true })
    dir = fs.mkdtempSync(path.join(TEST_BASE, 'kb-candidate-order-'))
    svc = new KnowledgeService({
      root: path.join(dir, 'knowledge'),
      log: () => {},
      seedBasicKnowledge: false
    })
    for (let i = 1; i <= 805; i++) {
      await svc.createDocument({
        title: `填充文档 ${i}`,
        kind: 'note',
        body: '测试词 填充正文',
        source: 'manual'
      })
    }
    const target = await svc.createDocument({
      title: '测试词 目标文档',
      kind: 'note',
      body: '测试词 测试词 测试词 目标正文',
      source: 'manual'
    })
    targetId = target.id
  }, 30000)

  afterAll(() => {
    svc?.close()
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  })

  it('sorts FTS candidates by bm25 before applying the candidate cap', () => {
    const response = svc.search({ query: '测试词', limit: 5 })
    expect(response.results.some((hit) => hit.docId === targetId)).toBe(true)
  })

  it('sorts LIKE fallback candidates by field relevance before applying the cap', () => {
    const response = svc.search({ query: '测试', limit: 5 })
    expect(response.results.some((hit) => hit.docId === targetId)).toBe(true)
  })

  it('honors the requested document count for exhaustive console search', async () => {
    const response = await svc.searchDocuments({ query: '测试词', limit: 500 })
    expect(response.results).toHaveLength(500)
    expect(response.results.some((item) => item.id === targetId)).toBe(true)
  })
})
