import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import { prepareVisionImage } from '../app/core/vision-image.mjs'

const tempDirs: string[] = []
const tmpRoot = path.join(process.cwd(), '.tmp')

function tempDir(): string {
  fs.mkdirSync(tmpRoot, { recursive: true })
  const dir = fs.mkdtempSync(path.join(tmpRoot, `test-vision-image-${process.pid}-`))
  tempDirs.push(dir)
  return dir
}

function writePng(file: string, width: number, height: number): void {
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  fs.writeFileSync(file, canvas.toBuffer('image/png'))
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  }
})

describe('prepare vision image', () => {
  it('resizes a large screenshot to a 1280px long edge and saves it separately', async () => {
    const dir = tempDir()
    const source = path.join(dir, 'observe.png')
    const output = path.join(dir, 'observe-vision.png')
    writePng(source, 1600, 900)
    const image = await prepareVisionImage(source, output)
    expect(image.path).toBe(output)
    expect(image.width).toBe(1280)
    expect(image.height).toBe(720)
    expect(image.bytes).toBeGreaterThan(0)
    expect(image.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    expect(fs.existsSync(output)).toBe(true)
  })

  it('keeps a small screenshot as-is and does not create a second file', async () => {
    const dir = tempDir()
    const source = path.join(dir, 'observe.png')
    const output = path.join(dir, 'observe-vision.png')
    writePng(source, 400, 300)
    const image = await prepareVisionImage(source, output)
    expect(image.path).toBe(source)
    expect(image.width).toBe(400)
    expect(image.height).toBe(300)
    expect(fs.existsSync(output)).toBe(false)
  })
})
