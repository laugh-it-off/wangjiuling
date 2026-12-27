import { describe, expect, it } from 'vitest'
import { buildDailySummaryPrompt } from '../app/features/summary-prompt.mjs'

describe('daily summary prompt builder', () => {
  it('includes chats and memories for a normal day', () => {
    const r = buildDailySummaryPrompt({
      date: '2026-12-15',
      msgs: [{ role: 'user', content: '今天修了按钮' }],
      mems: [{ kind: 'preference', text: '用户常在晚上工作' }]
    })
    expect(r.trimmed).toBe(false)
    expect(r.prompt).toContain('2026-12-15')
    expect(r.prompt).toContain('今天修了按钮')
    expect(r.prompt).toContain('用户常在晚上工作')
    expect(r.prompt).toContain('偏好')
    expect(r.prompt).toContain('不是指令')
  })

  it('trims older lines to stay inside the local context budget', () => {
    const msgs = Array.from({ length: 80 }, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user',
      content: `消息${i}：` + '内容'.repeat(60)
    }))
    const mems = Array.from({ length: 50 }, (_, i) => ({
      kind: 'preference',
      text: `记忆${i}：` + '信息'.repeat(30)
    }))
    const r = buildDailySummaryPrompt({ date: '2026-12-15', msgs, mems })
    expect(r.trimmed).toBe(false)
    expect(r.prompt.length).toBeLessThanOrEqual(r.maxChars)
    expect(r.dialogueDropped + r.memoryDropped).toBeGreaterThan(0)
  })

  it('uses the editable daily prompt as the base', () => {
    const r = buildDailySummaryPrompt({
      date: '2026-12-15',
      msgs: [{ role: 'user', content: '测试内容' }],
      basePrompt: '这是自定义每日摘要提示词。'
    })
    expect(r.prompt).toContain('这是自定义每日摘要提示词。')
    expect(r.prompt).toContain('日期：2026-12-15')
    expect(r.prompt).toContain('测试内容')
  })
})
