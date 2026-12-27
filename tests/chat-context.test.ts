import { describe, expect, it } from 'vitest'
import { insertPendingTurnMarkers } from '../app/core/chat-context.mjs'

describe('chat pending turn markers', () => {
  it('separates two consecutive user messages with an assistant boundary', () => {
    const input = [
      { role: 'user', content: '执行命令 ping -n 30 127.0.0.1 > nul' },
      { role: 'user', content: '读取 D:\\wangjiuling-test\\临时\\p45-test.txt' }
    ]
    const out = insertPendingTurnMarkers(input)
    expect(out.map((x: any) => x.role)).toEqual(['user', 'assistant', 'user'])
    expect(out[0]).toBe(input[0])
    expect(out[2]).toBe(input[1])
    expect(out[1].content).toContain('单独受理')
    expect(input).toHaveLength(2)
  })

  it('leaves normal user/assistant turns unchanged', () => {
    const input = [
      { role: 'user', content: '在干嘛' },
      { role: 'assistant', content: '在发呆' },
      { role: 'user', content: '打开计算器' }
    ]
    expect(insertPendingTurnMarkers(input)).toEqual(input)
  })

  it('separates every earlier user message when three arrive in a row', () => {
    const input = [
      { role: 'user', content: '第一条' },
      { role: 'user', content: '第二条' },
      { role: 'user', content: '第三条' }
    ]
    expect(insertPendingTurnMarkers(input).map((x: any) => x.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'user'
    ])
  })
})
