import { describe, expect, it } from 'vitest'
import { extractMemoryKeywords, escapeLikePattern } from '../app/core/memory-query.mjs'

describe('memory query keywords', () => {
  it('extracts meaningful keywords from a full Chinese question', () => {
    const keywords = extractMemoryKeywords('我上次说的那个项目是什么')
    expect(keywords).toContain('项目')
    expect(keywords.length).toBeGreaterThan(0)
    expect(keywords.length).toBeLessThanOrEqual(12)
    for (const stop of ['我', '的', '是', '那个', '什么', '上次']) {
      expect(keywords).not.toContain(stop)
    }
  })

  it('filters common Chinese stopwords', () => {
    expect(extractMemoryKeywords('我现在今天在什么地方')).toEqual(['地方'])
    expect(extractMemoryKeywords('我你他的了是在什么现在今天')).toEqual([])
  })

  it('does not keep whitespace left by removed Chinese stop phrases', () => {
    const keywords = extractMemoryKeywords('我最近在弄什么企业数字化项目')
    expect(keywords).toContain('企业')
    expect(keywords).toContain('项目')
    expect(keywords.every((keyword: string) => keyword === keyword.trim() && !/\s/.test(keyword))).toBe(true)
  })

  it('keeps English words and numbers, and drops English stopwords', () => {
    expect(extractMemoryKeywords('qwen2.5 和 P4 项目 2026')).toEqual(
      expect.arrayContaining(['qwen2.5', 'p4', '项目', '2026'])
    )
    const keywords = extractMemoryKeywords('what is the project plan 2026')
    expect(keywords).toContain('project')
    expect(keywords).toContain('2026')
    expect(keywords).not.toContain('what')
    expect(keywords).not.toContain('the')
  })

  it('returns an empty array when there is nothing useful', () => {
    expect(extractMemoryKeywords('')).toEqual([])
    expect(extractMemoryKeywords('   ')).toEqual([])
    expect(extractMemoryKeywords(null)).toEqual([])
    expect(extractMemoryKeywords('？？！')).toEqual([])
  })

  it('dedupes keywords and caps the result at 12', () => {
    expect(extractMemoryKeywords('project project PROJECT')).toEqual(['project'])
    const keywords = extractMemoryKeywords('记忆检索稳定性测试数据库性能优化方案设计')
    expect(keywords.length).toBe(12)
    expect(new Set(keywords).size).toBe(keywords.length)
  })

  it('escapes LIKE wildcards and backslashes', () => {
    expect(escapeLikePattern('100%_a\\b')).toBe('100\\%\\_a\\\\b')
    expect(escapeLikePattern('normal-文字')).toBe('normal-文字')
  })
})
