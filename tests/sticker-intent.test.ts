import { describe, expect, it } from 'vitest'
import { detectStickerIntent, parseStickerOnlyReply } from '../app/core/sticker-intent.mjs'

describe('sticker request intent', () => {
  it('recognizes natural standalone sticker requests as sticker-only', () => {
    for (const text of [
      '你发个表情我看看',
      '单独发个表情包嘞',
      '发个表情包',
      '来个表情包',
      '单独发表情',
      '给我发个表情看看',
      '能不能给我发个表情包',
      '只发个表情包',
      '不要文字，来张表情',
      '纯表情'
    ]) {
      expect(detectStickerIntent(text), text).toEqual({ only: true, requested: true })
    }
  })

  it('keeps text for compound requests and unrelated messages', () => {
    expect(detectStickerIntent('发个表情包，顺便说句晚安')).toEqual({ only: false, requested: true })
    expect(detectStickerIntent('今天心情不错')).toEqual({ only: false, requested: false })
    expect(detectStickerIntent('这个表情包好好笑')).toEqual({ only: false, requested: false })
    expect(detectStickerIntent('')).toEqual({ only: false, requested: false })
  })

  it('parses the hidden sticker-only marker from a model reply', () => {
    expect(parseStickerOnlyReply('[[STICKER_ONLY:开心]]')).toEqual({
      descriptor: '开心',
      fallback: ''
    })
    expect(parseStickerOnlyReply(' [[STICKER_ONLY：安慰]]\n先别难过')).toEqual({
      descriptor: '安慰',
      fallback: '先别难过'
    })
    expect(parseStickerOnlyReply('[[STICKER_ONLY]]')).toEqual({ descriptor: '', fallback: '' })
    expect(parseStickerOnlyReply('好的，给你一个表情')).toBeNull()
    expect(parseStickerOnlyReply('前面有字 [[STICKER_ONLY:开心]]')).toBeNull()
  })
})
