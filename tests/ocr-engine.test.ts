import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import { normalizeText, ocrImage, stopOcrWorker } from '../src/hands/ocr.js'

const base = process.cwd()
const dir = fs.mkdtempSync(path.join(base, '.tmp', 'ocr-test-'))
const imagePath = path.join(dir, 'ocr.png')
const MODEL_DIR = path.join(base, 'hands', 'ocr-models', 'ppocrv6-tiny')
const HAS_OCR_MODELS = [
  'PP-OCRv6_det_tiny.onnx',
  'PP-OCRv6_rec_tiny.onnx',
  'ch_ppocr_mobile_v2.0_cls_mobile.onnx',
  'multi_PP-OCRv6_rec_tiny-dictionary.txt'
].every((file) => fs.existsSync(path.join(MODEL_DIR, file)))

afterAll(async () => {
  await stopOcrWorker()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('local RapidOCR worker', () => {
  it.skipIf(!HAS_OCR_MODELS)('uses RapidOCR and returns the legacy line/word shape', async () => {
    const canvas = createCanvas(640, 160)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, 640, 160)
    ctx.fillStyle = '#111111'
    ctx.font = 'bold 64px Arial'
    ctx.fillText('RAPID OCR 2026', 30, 100)
    fs.writeFileSync(imagePath, canvas.toBuffer('image/png'))

    const result = await ocrImage(imagePath, 30000)
    expect(result.ok).toBe(true)
    expect(result.lang?.startsWith('ch')).toBe(true)
    expect(normalizeText(result.text || '')).toContain('ocr')
    expect((result.lines || []).length).toBeGreaterThan(0)
    expect(result.lines?.[0]?.words?.length).toBeGreaterThan(0)
  })
})
