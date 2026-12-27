/**
 * 带图消息的统一约定：图片放在消息的 images 属性里，不塞进 content；
 * base64 只用于请求，运行记录只保留路径和尺寸。
 */

export const VISION_IMAGE_TOKEN_ESTIMATE = 1600

export function imageListOf(message) {
  const list = Array.isArray(message?.images) ? message.images : []
  return list.filter(
    (image) =>
      image &&
      typeof image === 'object' &&
      typeof image.dataUrl === 'string' &&
      image.dataUrl.startsWith('data:image/') &&
      image.dataUrl.includes(';base64,')
  )
}

export function countMessageImages(messages) {
  return (Array.isArray(messages) ? messages : []).reduce((n, message) => n + imageListOf(message).length, 0)
}

export function estimateMessageImageTokens(messages) {
  return countMessageImages(messages) * VISION_IMAGE_TOKEN_ESTIMATE
}

function imageRecord(image) {
  const record = {}
  if (image.path) record.path = String(image.path)
  if (image.mediaType) record.mediaType = String(image.mediaType)
  for (const key of ['width', 'height', 'bytes']) {
    const n = Number(image[key])
    if (Number.isFinite(n) && n > 0) record[key] = Math.round(n)
  }
  return record
}

export function messagesForRecord(messages) {
  return (Array.isArray(messages) ? messages : []).map((message) => {
    if (!message || !Array.isArray(message.images) || !message.images.length) return message
    const { images, ...rest } = message
    return { ...rest, images: images.map(imageRecord) }
  })
}
