import { describe, expect, it } from 'vitest'
import { extractReadableUrls } from '../app/core/chat-url.mjs'

describe('chat url prefetch', () => {
  it('extracts URLs only when the user asks to read them', () => {
    expect(
      extractReadableUrls('读一下 https://www.weather.com.cn/weather/101210301.shtml，告诉我明天天气')
    ).toEqual(['https://www.weather.com.cn/weather/101210301.shtml'])
    expect(extractReadableUrls('帮我看看这个链接（https://example.com/a）的标题')).toEqual([
      'https://example.com/a'
    ])
    expect(extractReadableUrls('https://example.com/a')).toEqual([])
    expect(
      extractReadableUrls('读一下 https://a.com/x https://b.com/y https://c.com/z')
    ).toHaveLength(2)
  })
})
