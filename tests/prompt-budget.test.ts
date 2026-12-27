import { describe, expect, it } from 'vitest'
import {
  promptCharBudget,
  estimatePromptTokens,
  clipText,
  fitMessagesToBudget,
  fitLinesToChars,
  buildChatPromptMessages
} from '../app/core/prompt-budget.mjs'

describe('prompt budget', () => {
  it('reserves output tokens inside the local 4096 context', () => {
    expect(promptCharBudget({ contextTokens: 4096, maxTokens: 768 })).toBe(4080)
    expect(promptCharBudget({ contextTokens: 4096, maxTokens: 2048 })).toBeLessThan(3000)
    expect(estimatePromptTokens('一二三四五六七八九十')).toBeGreaterThan(0)
  })

  it('accepts an explicit unified input token budget', () => {
    expect(promptCharBudget({ inputTokens: 16384 })).toBe(20480)
    const r = buildChatPromptMessages({
      system: '人设'.repeat(100),
      messages: [{ role: 'user', content: '你好' }],
      tail: '',
      inputTokens: 16384
    })
    expect(r.maxChars).toBe(20480)
    expect(r.chars).toBeLessThanOrEqual(r.maxChars)
  })

  it('clips long text and keeps a marker', () => {
    const r = clipText('abcdefghij', 6, '...')
    expect(r.truncated).toBe(true)
    expect(r.text).toBe('abc...')
    expect(r.text.length).toBeLessThanOrEqual(6)
  })

  it('drops oldest chat messages first and keeps the latest message', () => {
    const messages = [
      { role: 'user', content: 'a'.repeat(50) },
      { role: 'assistant', content: 'b'.repeat(50) },
      { role: 'user', content: 'latest' }
    ]
    const r = fitMessagesToBudget(messages, 80)
    expect(r.messages.map((m) => m.content)).toContain('latest')
    expect(r.messages.map((m) => m.content)).not.toContain('a'.repeat(50))
    expect(r.dropped).toBeGreaterThan(0)
  })

  it('keeps the newest lines when sections are too large', () => {
    const r = fitLinesToChars(['old-one', 'old-two', 'newest'], 12, '...')
    expect(r.text).toContain('newest')
    expect(r.dropped).toBeGreaterThan(0)
    expect(r.text.length).toBeLessThanOrEqual(12)
  })

  it('builds a chat request within budget and keeps the latest user message', () => {
    const base = {
      system: '人设'.repeat(100),
      messages: Array.from({ length: 20 }, (_, i) => ({
        role: i % 2 ? 'assistant' : 'user',
        content: `消息${i}` + '内容'.repeat(200)
      })).concat([{ role: 'user', content: '最后这句要保留' }]),
      tail: '当前时间提醒'
    }
    const r = buildChatPromptMessages({ ...base, maxTokens: 768 })
    expect(r.chars).toBeLessThanOrEqual(r.maxChars)
    expect(r.messages[r.messages.length - 2].content).toContain('最后这句要保留')
    expect(r.dropped).toBeGreaterThan(0)
  })
})
