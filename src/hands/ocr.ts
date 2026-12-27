import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OCR_WORKER =
  [path.join(__dirname, 'ocr-worker.js'), path.join(__dirname, '..', '..', 'dist', 'hands', 'ocr-worker.js')].find(
    (item) => fs.existsSync(item)
  ) || path.join(__dirname, 'ocr-worker.js')

export interface OcrWord {
  text: string
  x: number
  y: number
  w: number
  h: number
}

export interface OcrLine {
  text: string
  words: OcrWord[]
}

export interface OcrResult {
  ok: boolean
  lang?: string
  count?: number
  lines?: OcrLine[]
  error?: string
  text?: string
}

let worker: Worker | null = null
let nextRequestId = 0
const pending = new Map<
  number,
  { resolve: (value: OcrResult) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
>()
function rejectPending(error: Error) {
  for (const [id, item] of pending) {
    clearTimeout(item.timer)
    item.reject(error)
    pending.delete(id)
  }
}

function ensureWorker(): Worker {
  if (worker) return worker
  const w = new Worker(OCR_WORKER, { env: process.env, execArgv: [], name: 'feiyu-ocr' })
  worker = w
  w.on('message', (msg: any) => {
    const item = pending.get(msg?.id)
    if (!item) return
    pending.delete(msg.id)
    clearTimeout(item.timer)
    if (msg?.ok && msg.result) item.resolve(msg.result as OcrResult)
    else item.reject(new Error(String(msg?.error || 'RapidOCR worker failed')))
    if (!pending.size && worker === w) w.unref()
  })
  w.on('error', (e) => {
    if (worker === w) worker = null
    rejectPending(e)
    try {
      void w.terminate()
    } catch {}
  })
  w.on('exit', (code) => {
    if (worker === w) worker = null
    rejectPending(new Error(`RapidOCR worker exited (${code})`))
  })
  w.unref()
  return w
}

function runRapidOcr(imagePath: string, timeoutMs: number): Promise<OcrResult> {
  return new Promise((resolve, reject) => {
    let w: Worker
    try {
      w = ensureWorker()
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)))
      return
    }
    const id = ++nextRequestId
    const timer = setTimeout(() => {
      pending.delete(id)
      if (worker === w) worker = null
      try {
        void w.terminate()
      } catch {}
      reject(new Error('RapidOCR timeout'))
    }, Math.max(1000, timeoutMs))
    pending.set(id, { resolve, reject, timer })
    w.ref()
    w.postMessage({ type: 'ocr', id, imagePath })
  })
}

/** RapidOCR（PP-OCRv6 tiny，本地 ONNX）。 */
export function ocrImage(imagePath: string, timeoutMs = 30000): Promise<OcrResult> {
  return runRapidOcr(imagePath, timeoutMs)
}

export async function stopOcrWorker() {
  const w = worker
  worker = null
  if (w) await w.terminate().catch(() => {})
  rejectPending(new Error('OCR worker stopped'))
}

/** OCR 文本可能有空白或错字；比对前统一去空白。 */
export function normalizeText(s: string): string {
  return (s || '').replace(/\s+/g, '').toLowerCase()
}
