import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { KnowledgeService } from '../src/kb/service.js'
import {
  DEFAULT_SEARCH_SCORING,
  SEARCH_SCORING_FILE_NAME,
  normalizeSearchScoring
} from '../src/kb/search-scoring.js'

const TEST_BASE = path.join(process.cwd(), '.tmp', '阶段2知识库测试')

describe('检索评分配置', () => {
  it('支持覆盖单项权重，非法值回退默认', () => {
    const cfg = normalizeSearchScoring({
      candidateLimit: 0,
      vectorMinSimilarity: 2,
      vectorWeight: 12.5,
      bm25FieldWeights: { title: 10 }
    })
    expect(cfg.vectorWeight).toBe(12.5)
    expect(cfg.bm25FieldWeights).toEqual({
      title: 10,
      aliases: 6,
      entity: 4,
      heading: 3,
      text: 1
    })
    expect(cfg.likeFieldWeights).toEqual(DEFAULT_SEARCH_SCORING.likeFieldWeights)
    expect(cfg.candidateLimit).toBe(DEFAULT_SEARCH_SCORING.candidateLimit)
    expect(cfg.vectorMinSimilarity).toBe(DEFAULT_SEARCH_SCORING.vectorMinSimilarity)
  })

  it('服务会从知识库目录的 search-scoring.json 加载评分配置', () => {
    fs.mkdirSync(TEST_BASE, { recursive: true })
    const dir = fs.mkdtempSync(path.join(TEST_BASE, 'kb-scoring-'))
    const root = path.join(dir, 'knowledge')
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(
      path.join(root, SEARCH_SCORING_FILE_NAME),
      JSON.stringify({
        vectorWeight: 17,
        strongEvidenceScore: 9,
        likeFieldWeights: { text: 2 }
      }),
      'utf8'
    )
    const svc = new KnowledgeService({
      root,
      log: () => {},
      seedBasicKnowledge: false
    })
    try {
      const cfg = svc.getSearchScoringConfig()
      expect(cfg.vectorWeight).toBe(17)
      expect(cfg.strongEvidenceScore).toBe(9)
      expect(cfg.likeFieldWeights.text).toBe(2)
      expect(cfg.bm25FieldWeights.title).toBe(8)
    } finally {
      svc.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
