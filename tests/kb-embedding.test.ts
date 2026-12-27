import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { KnowledgeService } from '../src/kb/service.js'

const TEST_BASE = path.join(process.cwd(), '.tmp', '阶段2知识库测试')

function makeProvider(modelKey: string, vectorFor: (text: string) => number[], calls: string[] = []) {
  return {
    modelKey,
    async embed(texts: string[]) {
      calls.push(...texts)
      return texts.map((text) => vectorFor(String(text || '')))
    }
  }
}

describe('知识库可选嵌入', () => {
  let dir = ''

  beforeAll(() => {
    fs.mkdirSync(TEST_BASE, { recursive: true })
    dir = fs.mkdtempSync(path.join(TEST_BASE, 'kb-embedding-'))
  })

  afterAll(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  })

  it('配置嵌入后建立向量；FTS 没命中也能用向量召回', async () => {
    const svc = new KnowledgeService({
      root: path.join(dir, 'recall', 'knowledge'),
      log: () => {},
      seedBasicKnowledge: false
    })
    try {
      const a = await svc.createDocument({
        title: '甲类知识',
        kind: 'note',
        body: '这段内容只讲甲类维护。',
        source: 'manual'
      })
      await svc.createDocument({
        title: '乙类知识',
        kind: 'note',
        body: '这段内容只讲乙类维护。',
        source: 'manual'
      })
      const provider = makeProvider('fake-model-1', (text) => {
        if (text.includes('甲') || text.includes('丙')) return [1, 0]
        if (text.includes('乙')) return [0, 1]
        return [0.6, 0.8]
      })
      svc.setEmbeddingProvider(provider)
      await svc.waitForEmbeddings()
      const status = svc.getEmbeddingStatus()
      expect(status.status).toBe('ready')
      expect(status.totalChunks).toBeGreaterThan(0)
      expect(status.embeddedChunks).toBe(status.totalChunks)

      const response = await svc.searchHybrid({ query: '丙类查询', limit: 5 })
      expect(response.results.some((hit) => hit.docId === a.id)).toBe(true)
      const hit = response.results.find((item) => item.docId === a.id)!
      expect(hit.channels).toContain('vector')
    } finally {
      svc.close()
    }
  })

  it('移动文档不重算向量，删除文档同步清理向量，切换模型会重建', async () => {
    const svc = new KnowledgeService({
      root: path.join(dir, 'lifecycle', 'knowledge'),
      log: () => {},
      seedBasicKnowledge: false
    })
    try {
      const source = svc.createFolder({ name: '计算器' })
      const target = svc.createFolder({ name: '临时搬家夹' })
      const doc = await svc.createDocument({
        title: '移动向量测试',
        kind: 'note',
        folderId: source.id,
        body: '这段正文用于测试移动不重算向量。',
        source: 'manual'
      })
      const calls: string[] = []
      const provider = makeProvider('fake-model-1', () => [1, 0], calls)
      svc.setEmbeddingProvider(provider)
      await svc.waitForEmbeddings()
      const callsAfterIndex = calls.length
      expect(svc.getEmbeddingStatus().status).toBe('ready')

      svc.moveDocument(doc.id, target.id)
      await svc.waitForEmbeddings()
      expect(calls.length).toBe(callsAfterIndex)
      expect(svc.getEmbeddingStatus().status).toBe('ready')

      const nextCalls: string[] = []
      svc.setEmbeddingProvider(makeProvider('fake-model-2', () => [0, 1], nextCalls))
      await svc.waitForEmbeddings()
      expect(nextCalls.length).toBeGreaterThan(0)
      const switched = svc.getEmbeddingStatus()
      expect(switched.status).toBe('ready')
      expect(switched.modelKey).toContain('fake-model-2')

      await svc.deleteDocument(doc.id)
      const afterDelete = svc.getEmbeddingStatus()
      expect(afterDelete.totalChunks).toBe(0)
      expect(afterDelete.embeddedChunks).toBe(0)
    } finally {
      svc.close()
    }
  })

  it('嵌入失败会记录错误，但 FTS 检索仍然可用', async () => {
    const svc = new KnowledgeService({
      root: path.join(dir, 'failure', 'knowledge'),
      log: () => {},
      seedBasicKnowledge: false
    })
    try {
      const doc = await svc.createDocument({
        title: '失败测试文档',
        kind: 'note',
        body: '这段正文包含失败测试关键词。',
        source: 'manual'
      })
      svc.setEmbeddingProvider({
        modelKey: 'broken-model',
        async embed() {
          throw new Error('嵌入接口不可用')
        }
      })
      await svc.waitForEmbeddings()
      const status = svc.getEmbeddingStatus()
      expect(status.status).toBe('failed')
      expect(status.error).toContain('嵌入接口不可用')
      const response = svc.search({ query: '失败测试关键词' })
      expect(response.results.some((hit) => hit.docId === doc.id)).toBe(true)
    } finally {
      svc.close()
    }
  })

  it('按 provider 单批上限分组；不提供上限时对批次超限错误二分重试', async () => {
    const svc = new KnowledgeService({
      root: path.join(dir, 'batch-limit', 'knowledge'),
      log: () => {},
      seedBasicKnowledge: false
    })
    try {
      for (let i = 1; i <= 5; i++) {
        await svc.createDocument({
          title: `批量嵌入 ${i}`,
          kind: 'note',
          body: `批量嵌入测试正文 ${i}。`,
          source: 'manual'
        })
      }
      expect(svc.getEmbeddingStatus().totalChunks).toBe(5)
      const listed: number[] = []
      svc.setEmbeddingProvider({
        modelKey: 'batch-limited-model',
        maxBatchSize: 2,
        async embed(texts: string[]) {
          listed.push(texts.length)
          return texts.map(() => [1, 0])
        }
      })
      await svc.waitForEmbeddings()
      expect(listed).toEqual([2, 2, 1])
      expect(svc.getEmbeddingStatus().status).toBe('ready')
    } finally {
      svc.close()
    }

    const adaptive = new KnowledgeService({
      root: path.join(dir, 'batch-adaptive', 'knowledge'),
      log: () => {},
      seedBasicKnowledge: false
    })
    try {
      for (let i = 1; i <= 5; i++) {
        await adaptive.createDocument({
          title: `自适应批次 ${i}`,
          kind: 'note',
          body: `自适应嵌入测试正文 ${i}。`,
          source: 'manual'
        })
      }
      const sizes: number[] = []
      adaptive.setEmbeddingProvider({
        modelKey: 'adaptive-batch-model',
        async embed(texts: string[]) {
          sizes.push(texts.length)
          if (texts.length > 2) {
            const error = Object.assign(new Error('batch size must be <= 2'), { status: 400 })
            throw error
          }
          return texts.map(() => [0, 1])
        }
      })
      await adaptive.waitForEmbeddings()
      expect(sizes[0]).toBe(5)
      expect(Math.max(...sizes)).toBe(5)
      expect(adaptive.getEmbeddingStatus().status).toBe('ready')
    } finally {
      adaptive.close()
    }
  })

  it('模型错误等非批量原因会直接失败，不反复拆分批次', async () => {
    const svc = new KnowledgeService({
      root: path.join(dir, 'batch-non-batch-error', 'knowledge'),
      log: () => {},
      seedBasicKnowledge: false
    })
    try {
      await svc.createDocument({
        title: '非批量错误',
        kind: 'note',
        body: '这条正文用于验证不会因模型名错误反复拆批。',
        source: 'manual'
      })
      let calls = 0
      svc.setEmbeddingProvider({
        modelKey: 'bad-model',
        async embed() {
          calls += 1
          const error = Object.assign(new Error('HTTP 400：model not found'), { status: 400 })
          throw error
        }
      })
      await svc.waitForEmbeddings()
      expect(calls).toBe(1)
      const status = svc.getEmbeddingStatus()
      expect(status.status).toBe('failed')
      expect(status.error).toContain('model not found')
    } finally {
      svc.close()
    }
  })

  it('旧的 schema v2 知识库可以原地升级到 v6 并补建向量表', async () => {
    const root = path.join(dir, 'migrate', 'knowledge')
    const first = new KnowledgeService({ root, log: () => {}, seedBasicKnowledge: false })
    first.close()
    const raw = new DatabaseSync(path.join(root, 'knowledge.db'))
    raw.exec("DROP TABLE IF EXISTS chunk_vectors; UPDATE kb_meta SET value = '2' WHERE key = 'schema_version'")
    raw.close()
    const reopened = new KnowledgeService({ root, log: () => {}, seedBasicKnowledge: false })
    try {
      const doc = await reopened.createDocument({
        title: '迁移后的文档',
        kind: 'note',
        body: '迁移后仍然可以保存并检索。',
        source: 'manual'
      })
      expect(reopened.search({ query: '迁移后仍然可以保存并检索' }).results[0]?.docId).toBe(doc.id)
      expect(reopened.getEmbeddingStatus().status).toBe('off')
      expect(fs.readFileSync(path.join(root, 'documents', doc.id, 'v1.md'), 'utf8')).not.toContain('status:')
      expect('status' in (reopened.getDocument(doc.id).versions[0] || {})).toBe(false)
      expect(fs.readFileSync(path.join(root, 'documents', doc.id, 'v1.md'), 'utf8')).not.toContain('verified_at:')
      expect('verifiedAt' in (reopened.getDocument(doc.id).versions[0] || {})).toBe(false)
    } finally {
      reopened.close()
    }
  })

  it('更新版本后只索引当前版本，旧版本派生数据清理、历史正文保留', async () => {
    const root = path.join(dir, 'version-derived', 'knowledge')
    const svc = new KnowledgeService({ root, log: () => {}, seedBasicKnowledge: false })
    try {
      const doc = await svc.createDocument({
        title: '版本派生清理测试',
        kind: 'note',
        body: '旧版本正文：旧词甲乙丙。',
        source: 'manual'
      })
      svc.setEmbeddingProvider(makeProvider('version-cleanup-model', () => [1, 0]))
      await svc.waitForEmbeddings()
      await svc.updateDocument(doc.id, { body: '新版本正文：新词丁戊己。' })
      await svc.waitForEmbeddings()

      const detail = svc.getDocument(doc.id)
      expect(detail.versions.map((version) => version.version).sort((a, b) => a - b)).toEqual([1, 2])
      expect(detail.versions.find((version) => version.version === 1)?.body).toContain('旧词甲乙丙')
      const db = (svc as any).db
      const versionsOf = (table: string) =>
        db
          .prepare(`SELECT DISTINCT version FROM ${table} WHERE doc_id = ? ORDER BY version`)
          .all(doc.id)
          .map((row: any) => row.version)
      expect(versionsOf('chunks')).toEqual([2])
      expect(versionsOf('chunk_vectors')).toEqual([2])
      expect(versionsOf('index_jobs')).toEqual([2])
      const chunkCount = Number(
        db.prepare('SELECT count(*) AS count FROM chunks WHERE doc_id = ?').get(doc.id).count
      )
      const ftsCount = Number(
        db
          .prepare(
            'SELECT count(*) AS count FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE doc_id = ?)'
          )
          .get(doc.id).count
      )
      expect(chunkCount).toBeGreaterThan(0)
      expect(ftsCount).toBe(chunkCount)
      expect(svc.search({ query: '旧词甲乙丙' }).results.some((hit) => hit.docId === doc.id)).toBe(false)
      expect(svc.search({ query: '新词丁戊己' }).results.some((hit) => hit.docId === doc.id)).toBe(true)
      expect(svc.getEmbeddingStatus().status).toBe('ready')
      expect(fs.existsSync(path.join(root, 'documents', doc.id, 'v1.md'))).toBe(true)
      expect(() => svc.retryIndex(doc.id, 1)).toThrow('只能重建当前版本的索引')
    } finally {
      svc.close()
    }
  })

  it('schema v3 升级时清理旧派生数据、补建 chunks 索引并删除验证状态列', async () => {
    const root = path.join(dir, 'migrate-v4', 'knowledge')
    const first = new KnowledgeService({ root, log: () => {}, seedBasicKnowledge: false })
    let docId = ''
    try {
      const doc = await first.createDocument({
        title: '迁移清理测试',
        kind: 'note',
        body: '当前版本正文仍然保留。',
        source: 'manual'
      })
      docId = doc.id
    } finally {
      first.close()
    }
    const versionFile = path.join(root, 'documents', docId, 'v1.md')
    const versionText = fs.readFileSync(versionFile, 'utf8')
    expect(versionText.startsWith('---\n')).toBe(true)
    fs.writeFileSync(
      versionFile,
      versionText.replace(/^---\n/, '---\nstatus: verified\nverified_at: 2026-01-01T00:00:00.000Z\n'),
      'utf8'
    )
    const raw = new DatabaseSync(path.join(root, 'knowledge.db'))
    const now = new Date().toISOString()
    const inserted = raw
      .prepare(
        `INSERT INTO chunks(doc_id, version, chunk_kind, heading, step_no, text, entity_text, metadata_json, content_hash)
         VALUES (?, ?, 'note', '旧版本', NULL, '迁移清理旧切片', '', '{}', 'stale-hash')`
      )
      .run(docId, 99)
    const chunkId = Number(inserted.lastInsertRowid)
    raw
      .prepare('INSERT INTO chunks_fts(rowid, title, aliases, entity, heading, text) VALUES (?, ?, ?, ?, ?, ?)')
      .run(chunkId, '迁移清理测试', '', '', '旧版本', '迁移清理旧切片')
    raw
      .prepare(
        `INSERT INTO chunk_vectors(chunk_id, doc_id, version, model_key, index_version, dim, vector, content_hash, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(chunkId, docId, 99, 'stale-model', 1, 1, new Uint8Array([0]), 'stale-hash', now)
    raw
      .prepare(
        `INSERT OR REPLACE INTO index_jobs(doc_id, version, status, stage, error, attempts, updated_at)
         VALUES (?, ?, 'ready', 'fts', NULL, 0, ?)`
      )
      .run(docId, 99, now)
    raw.exec('ALTER TABLE documents ADD COLUMN active_verified_version INTEGER')
    raw.exec("UPDATE documents SET active_verified_version = current_version")
    raw.exec("ALTER TABLE document_versions ADD COLUMN status TEXT NOT NULL DEFAULT 'verified'")
    raw.exec('ALTER TABLE document_versions ADD COLUMN verified_at TEXT')
    raw.exec('UPDATE document_versions SET verified_at = created_at')
    raw.exec("UPDATE kb_meta SET value = '3' WHERE key = 'schema_version'")
    raw.close()

    const reopened = new KnowledgeService({ root, log: () => {}, seedBasicKnowledge: false })
    try {
      const db = (reopened as any).db
      expect(
        db.prepare('SELECT count(*) AS count FROM chunks WHERE doc_id = ? AND version = 99').get(docId).count
      ).toBe(0)
      expect(
        db
          .prepare('SELECT count(*) AS count FROM chunk_vectors WHERE doc_id = ? AND version = 99')
          .get(docId).count
      ).toBe(0)
      expect(db.prepare('SELECT count(*) AS count FROM chunks_fts WHERE rowid = ?').get(chunkId).count).toBe(0)
      expect(
        db.prepare('SELECT count(*) AS count FROM index_jobs WHERE doc_id = ? AND version = 99').get(docId).count
      ).toBe(0)
      expect(
        db.prepare("SELECT value FROM kb_meta WHERE key = 'schema_version'").get().value
      ).toBe('6')
      const indexes = db
        .prepare("PRAGMA index_list('chunks')")
        .all()
        .map((row: any) => row.name)
      expect(indexes).toContain('idx_chunks_doc_version')
      const documentColumns = db
        .prepare("PRAGMA table_info('documents')")
        .all()
        .map((row: any) => row.name)
      expect(documentColumns).not.toContain('active_verified_version')
      const versionColumns = db
        .prepare("PRAGMA table_info('document_versions')")
        .all()
        .map((row: any) => row.name)
      expect(versionColumns).not.toContain('status')
      expect(versionColumns).not.toContain('verified_at')
      expect(fs.readFileSync(versionFile, 'utf8')).not.toContain('status: verified')
      expect(fs.readFileSync(versionFile, 'utf8')).not.toContain('verified_at:')
      expect(reopened.search({ query: '当前版本正文仍然保留' }).results.some((hit) => hit.docId === docId)).toBe(true)
    } finally {
      reopened.close()
    }
  })

  it('schema v5 升级时清理 verified_at 并保留版本正文和检索', async () => {
    const root = path.join(dir, 'migrate-v6', 'knowledge')
    const first = new KnowledgeService({ root, log: () => {}, seedBasicKnowledge: false })
    let docId = ''
    try {
      const doc = await first.createDocument({
        title: 'v6 迁移测试',
        kind: 'note',
        body: 'v5 迁移前的正文还在。',
        source: 'manual'
      })
      docId = doc.id
    } finally {
      first.close()
    }
    const versionFile = path.join(root, 'documents', docId, 'v1.md')
    const versionText = fs.readFileSync(versionFile, 'utf8')
    fs.writeFileSync(
      versionFile,
      versionText.replace(/^---\n/, '---\nverified_at: 2026-12-01T00:00:00.000Z\n'),
      'utf8'
    )
    const raw = new DatabaseSync(path.join(root, 'knowledge.db'))
    raw.exec('ALTER TABLE document_versions ADD COLUMN verified_at TEXT')
    raw.exec('UPDATE document_versions SET verified_at = created_at')
    raw.exec("UPDATE kb_meta SET value = '5' WHERE key = 'schema_version'")
    raw.close()

    const reopened = new KnowledgeService({ root, log: () => {}, seedBasicKnowledge: false })
    try {
      const db = (reopened as any).db
      expect(
        db.prepare("SELECT value FROM kb_meta WHERE key = 'schema_version'").get().value
      ).toBe('6')
      const versionColumns = db
        .prepare("PRAGMA table_info('document_versions')")
        .all()
        .map((row: any) => row.name)
      expect(versionColumns).not.toContain('verified_at')
      expect(fs.readFileSync(versionFile, 'utf8')).not.toContain('verified_at')
      const detail = reopened.getDocument(docId)
      expect('verifiedAt' in (detail.versions[0] || {})).toBe(false)
      expect(reopened.search({ query: 'v5 迁移前的正文还在' }).results.some((hit) => hit.docId === docId)).toBe(true)
    } finally {
      reopened.close()
    }
  })
})
