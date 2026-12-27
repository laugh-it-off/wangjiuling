import { parentPort } from 'node:worker_threads'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RapidOCR } from 'rapidocr-node'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MODEL_DIR =
  process.env.WANGJIULING_OCR_MODEL_DIR ||
  path.join(__dirname, '..', '..', 'hands', 'ocr-models', 'ppocrv6-tiny')

let enginePromise: Promise<RapidOCR> | null = null
let chain = Promise.resolve()

function getEngine(): Promise<RapidOCR> {
  if (!enginePromise) {
    enginePromise = RapidOCR.create({
      detectionModelPath: path.join(MODEL_DIR, 'PP-OCRv6_det_tiny.onnx'),
      recognitionModelPath: path.join(MODEL_DIR, 'PP-OCRv6_rec_tiny.onnx'),
      classifierModelPath: path.join(MODEL_DIR, 'ch_ppocr_mobile_v2.0_cls_mobile.onnx'),
      dictionaryPath: path.join(MODEL_DIR, 'multi_PP-OCRv6_rec_tiny-dictionary.txt'),
      autoDownloadModels: false,
      autoDownloadFonts: false,
      executionProviders: ['cpu'],
      logLevel: 'error'
    }).catch((e) => {
      enginePromise = null
      throw e
    })
  }
  return enginePromise
}

function boxRect(box: unknown): { x: number; y: number; w: number; h: number } {
  if (!Array.isArray(box) || !box.length) return { x: 0, y: 0, w: 0, h: 0 }
  const xs = box.map((p) => Number((p as { x?: unknown })?.x) || 0)
  const ys = box.map((p) => Number((p as { y?: unknown })?.y) || 0)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(1, Math.max(...xs) - x), h: Math.max(1, Math.max(...ys) - y) }
}

function toLegacyResult(result: any) {
  const rawLines = Array.isArray(result?.lines) ? result.lines : []
  const lines = rawLines.map((line: any) => {
    const rawWords =
      Array.isArray(line?.words) && line.words.length
        ? line.words
        : [{ text: line?.text || '', box: line?.box }]
    const words = rawWords.map((word: any) => ({
      text: String(word?.text || ''),
      ...boxRect(word?.box)
    }))
    return { text: String(line?.text || ''), words }
  })
  return {
    ok: true,
    lang: String(result?.lang_rec || 'ch'),
    count: lines.length,
    lines,
    text: lines.map((line: any) => line.text).join('\n')
  }
}

parentPort?.on('message', (msg: any) => {
  if (!msg || msg.type !== 'ocr' || !msg.id) return
  chain = chain.then(async () => {
    try {
      if (!msg.imagePath) throw new Error('OCR image path missing')
      const engine = await getEngine()
      const result = await engine.recognize(String(msg.imagePath), { returnWordBoxes: true })
      if (result?.type !== 'ocr') {
        parentPort?.postMessage({
          id: msg.id,
          ok: true,
          result: { ok: true, lang: 'ch', count: 0, lines: [], text: '' }
        })
        return
      }
      parentPort?.postMessage({ id: msg.id, ok: true, result: toLegacyResult(result) })
    } catch (e) {
      parentPort?.postMessage({
        id: msg.id,
        ok: false,
        error: e && (e as Error).message ? (e as Error).message : String(e)
      })
    }
  })
})
