import { describe, expect, it } from 'vitest'
import { sanitizeMonologueResult } from '../app/core/monologue-text.mjs'

describe('monologue text sanitizer', () => {
  it('accepts a short natural click reply with the interaction minimum', () => {
    const r = sanitizeMonologueResult('戳我干嘛呀', { minLength: 3 })
    expect(r.text).toBe('戳我干嘛呀')
    expect(r.reason).toBe('')
  })

  it('reports the real reason instead of meta/too long', () => {
    const short = sanitizeMonologueResult('戳我干嘛呀')
    expect(short.text).toBe('')
    expect(short.reason).toBe('too short (5 chars)')
    const meta = sanitizeMonologueResult('用户让我说一句自然的话')
    expect(meta.reason).toBe('meta/prompt leakage')
    const long = sanitizeMonologueResult('这是一句'.repeat(20))
    expect(long.reason).toMatch(/^too long/)
  })

  it('strips wrappers and rejects prompt leakage or internal numbers', () => {
    expect(sanitizeMonologueResult('“戳戳你，别生气啦。”').text).toBe('戳戳你，别生气啦。')
    expect(sanitizeMonologueResult('（思考）戳我干嘛呀', { minLength: 3 }).text).toBe('戳我干嘛呀')
    expect(sanitizeMonologueResult('我现在精力 37 呢').reason).toBe('internal state number')
  })

  it('strips the currently selected persona speaker prefix', () => {
    const r = sanitizeMonologueResult('INTP（少女）：戳我干嘛呀', {
      minLength: 3,
      selfNames: ['INTP（少女）']
    })
    expect(r.text).toBe('戳我干嘛呀')
  })
})
