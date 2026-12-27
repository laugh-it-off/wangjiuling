import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { KnowledgeService } from '../src/kb/service.js'
import type { KnowledgeEntity } from '../src/kb/types.js'
import { SEED } from '../src/knowledge/seed.js'

const TEST_BASE = path.join(process.cwd(), '.tmp', '阶段2知识库测试')
const TEST_ENTITIES: KnowledgeEntity[] = SEED.map((entity) => ({
  ...entity,
  type: entity.type || 'desktop'
}))

describe('知识库文件夹检索与控制台统一搜索', () => {
  let dir = ''
  let svc: KnowledgeService

  beforeAll(() => {
    fs.mkdirSync(TEST_BASE, { recursive: true })
    dir = fs.mkdtempSync(path.join(TEST_BASE, 'kb-folder-search-'))
    svc = new KnowledgeService({
      root: path.join(dir, 'knowledge'),
      log: () => {},
      seedBasicKnowledge: false,
      entities: TEST_ENTITIES
    })
  })

  afterAll(() => {
    svc.close()
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  })

  it('按文件夹名/别名命中并带出子树文档，控制台搜索返回匹配文件夹和文档', async () => {
    const folder = svc.createFolder({ name: '英雄联盟' })
    const child = svc.createFolder({ name: '设置', parentId: folder.id })
    const inside = await svc.createDocument({
      title: '操作手册',
      kind: 'note',
      folderId: child.id,
      body: '这一页正文没有出现搜索词。',
      source: 'manual'
    })
    await svc.createDocument({
      title: '根目录说明',
      kind: 'note',
      body: '无关正文。',
      source: 'manual'
    })

    const response = svc.search({ query: 'LOL', limit: 20 })
    expect(response.folders.some((item) => item.id === folder.id)).toBe(true)
    expect(response.results.some((hit) => hit.docId === inside.id)).toBe(true)

    const found = await svc.searchDocuments({ query: 'LOL', limit: 200 })
    expect(found.folders?.some((item: any) => item.id === folder.id)).toBe(true)
    expect(found.results.some((item) => item.id === inside.id)).toBe(true)
    expect(found.results.find((item) => item.id === inside.id)?.folderPath).toContain('英雄联盟')
  })

  it('按标题/别名/正文命中时不会因为文件夹匹配漏掉其他文档', async () => {
    const doc = await svc.createDocument({
      title: '独立文档',
      kind: 'note',
      body: '正文里有唯一的别名词：青柠测试。',
      aliases: ['青柠别名'],
      source: 'manual'
    })
    const byBody = await svc.searchDocuments({ query: '青柠测试', limit: 200 })
    expect(byBody.results.some((item) => item.id === doc.id)).toBe(true)
    const byAlias = await svc.searchDocuments({ query: '青柠别名', limit: 200 })
    expect(byAlias.results.some((item) => item.id === doc.id)).toBe(true)
  })
})
