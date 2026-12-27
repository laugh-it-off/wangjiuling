import { describe, expect, it } from 'vitest'
import {
  countMessageImages,
  estimateMessageImageTokens,
  imageListOf,
  messagesForRecord,
  VISION_IMAGE_TOKEN_ESTIMATE
} from '../app/core/model-images.mjs'

const image = {
  dataUrl: 'data:image/png;base64,AAAA',
  mediaType: 'image/png',
  path: 'C:/runs/observe-001-vision.png',
  width: 1280,
  height: 720,
  bytes: 1234
}

describe('model image messages', () => {
  it('counts images and estimates the token reserve', () => {
    const messages = [
      { role: 'user', content: '看图', images: [image] },
      { role: 'user', content: '纯文字' }
    ]
    expect(imageListOf(messages[0])).toHaveLength(1)
    expect(countMessageImages(messages)).toBe(1)
    expect(estimateMessageImageTokens(messages)).toBe(VISION_IMAGE_TOKEN_ESTIMATE)
  })

  it('strips base64 from records but keeps the path and dimensions', () => {
    const record = messagesForRecord([{ role: 'user', content: '看图', images: [image] }])
    expect(record[0].images[0]).toEqual({
      path: image.path,
      mediaType: 'image/png',
      width: 1280,
      height: 720,
      bytes: 1234
    })
    expect(record[0].images[0].dataUrl).toBeUndefined()
    expect(JSON.stringify(record)).not.toContain('data:image')
  })

  it('ignores image entries that are not base64 data URLs', () => {
    const messages = [
      { role: 'user', content: 'x', images: [{ dataUrl: 'https://example.com/a.png' }] }
    ]
    expect(imageListOf(messages[0])).toEqual([])
    expect(countMessageImages(messages)).toBe(0)
  })
})
