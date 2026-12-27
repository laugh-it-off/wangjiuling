import { describe, expect, it } from 'vitest'
import { parseMemoryExtraction } from '../app/core/memory-extract.mjs'

describe('memory extraction response parser', () => {
  it('accepts the six typed memories', () => {
    const raw = JSON.stringify({
      memories: [
        { kind: 'preference', text: '用户喜欢喝无糖咖啡' },
        { kind: 'profile', text: '用户在嘉兴从事企业数字化工作' },
        { kind: 'relationship', text: '用户的同事张三负责财务' },
        { kind: 'event', text: '用户负责的项目已经上线' },
        { kind: 'plan', text: '用户计划报名摄影课程' },
        { kind: 'episode', text: '用户第一次带父母去北京，觉得很难忘' }
      ]
    })
    const r = parseMemoryExtraction('```json\n' + raw + '\n```')
    expect(r.memories).toHaveLength(6)
    expect(r.counts).toEqual({
      preference: 1,
      profile: 1,
      relationship: 1,
      event: 1,
      plan: 1,
      episode: 1
    })
  })

  it('enforces six total and two per kind', () => {
    const kinds = ['preference', 'profile', 'event']
    const texts = [
      '用户喜欢猫',
      '用户喜欢狗',
      '用户的职业是设计师',
      '用户住在嘉兴',
      '用户完成了一次搬家',
      '用户参加了工作会议',
      '用户提交了项目报告'
    ]
    const r = parseMemoryExtraction(
      JSON.stringify({
        memories: texts.map((text, index) => ({ kind: kinds[index % kinds.length], text }))
      })
    )
    expect(r.memories).toHaveLength(6)
    expect(r.counts.preference).toBe(2)
    expect(r.counts.profile).toBe(2)
    expect(r.counts.event).toBe(2)
  })

  it('rejects the old facts/events format instead of treating it as empty', () => {
    expect(() => parseMemoryExtraction('{"facts":["用户喜欢猫"],"events":[]}')).toThrow(/memories/)
  })

  it('drops passwords, keys, verification codes, accounts, IDs and bank cards', () => {
    const r = parseMemoryExtraction(
      JSON.stringify({
        memories: [
          { kind: 'profile', text: '用户的银行卡号是 6222 0000 0000 0000' },
          { kind: 'preference', text: '用户喜欢用生日做密码' },
          { kind: 'profile', text: '用户的账号是 demo-user' },
          { kind: 'relationship', text: '用户朋友的身份证号是 330000199001011234' },
          { kind: 'plan', text: '用户计划报名摄影课程' }
        ]
      })
    )
    expect(r.memories).toHaveLength(1)
    expect(r.memories[0].text).toBe('用户计划报名摄影课程')
  })

  it('filters self facts with the active persona instead of a fixed name', () => {
    const r = parseMemoryExtraction(
      JSON.stringify({
        memories: [
          { kind: 'profile', text: 'INTP（少女）是桌面上的陪伴者' },
          { kind: 'profile', text: 'INTP 是测试人格' },
          { kind: 'profile', text: '大肥鱼是另一个角色' },
          { kind: 'profile', text: '用户在嘉兴工作' }
        ]
      }),
      { selfNames: ['INTP（少女）', 'INTP'] }
    )
    expect(r.memories.map((item) => item.text)).toEqual([
      '大肥鱼是另一个角色',
      '用户在嘉兴工作'
    ])
  })
})
