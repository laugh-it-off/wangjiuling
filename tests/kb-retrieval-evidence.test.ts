import { describe, expect, it } from 'vitest'
import { extractQueryTerms, hasStrongRetrievalEvidence } from '../src/kb/search.js'

describe('检索词和自动注入证据', () => {
  it('不会把“怎么办”里的单字“办”当成短词检索条件', () => {
    const terms = extractQueryTerms('整改不能按期完成怎么办')
    expect(terms.like).not.toContain('办')
    expect(terms.fts).toContain('整改不')
  })

  it('自动注入要求词面/文件夹命中的证据，或高分向量命中', () => {
    expect(
      hasStrongRetrievalEvidence({
        channels: ['like', 'vector'],
        matchedTerms: ['申请'],
        score: 7.94
      })
    ).toBe(false)
    expect(
      hasStrongRetrievalEvidence({ channels: ['fts'], matchedTerms: [], score: 3 })
    ).toBe(true)
    expect(
      hasStrongRetrievalEvidence({ channels: ['folder'], matchedTerms: [], score: 6 })
    ).toBe(true)
    expect(
      hasStrongRetrievalEvidence({ channels: ['vector'], matchedTerms: [], score: 8 })
    ).toBe(true)
    expect(
      hasStrongRetrievalEvidence({
        channels: ['like'],
        matchedTerms: ['甲', '乙'],
        score: 5
      })
    ).toBe(true)
  })
})
