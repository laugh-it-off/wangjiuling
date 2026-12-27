import fs from 'node:fs'
import path from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'

export const VISION_IMAGE_MAX_EDGE = 1280

/**
 * 给视觉模型准备当前窗口截图：长边不超过 maxEdge，小图不放大。
 * 只有真的缩小时才另存文件；返回的 dataUrl 只用于请求，不能写进运行记录。
 */
export async function prepareVisionImage(sourcePath, outputPath = '', options = {}) {
  const source = String(sourcePath || '')
  if (!source) throw new Error('没有截图文件')
  const maxEdge = Math.max(1, Math.round(Number(options.maxEdge) || VISION_IMAGE_MAX_EDGE))
  const loaded = await loadImage(source)
  const width = Number(loaded.width) || 0
  const height = Number(loaded.height) || 0
  if (width <= 0 || height <= 0) throw new Error('截图尺寸无效')
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  let finalPath = source
  let finalWidth = width
  let finalHeight = height
  let buffer
  if (scale < 1) {
    finalWidth = Math.max(1, Math.round(width * scale))
    finalHeight = Math.max(1, Math.round(height * scale))
    const canvas = createCanvas(finalWidth, finalHeight)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(loaded, 0, 0, finalWidth, finalHeight)
    buffer = canvas.toBuffer('image/png')
    if (outputPath) {
      fs.mkdirSync(path.dirname(String(outputPath)), { recursive: true })
      fs.writeFileSync(String(outputPath), buffer)
      finalPath = String(outputPath)
    }
  } else {
    buffer = fs.readFileSync(source)
  }
  const ext = path.extname(finalPath).toLowerCase()
  const mediaType = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png'
  return {
    path: finalPath,
    mediaType,
    width: finalWidth,
    height: finalHeight,
    bytes: buffer.length,
    dataUrl: `data:${mediaType};base64,${buffer.toString('base64')}`
  }
}
