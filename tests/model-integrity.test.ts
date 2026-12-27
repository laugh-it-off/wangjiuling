import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { verifyModelIntegrity } from '../app/core/model-integrity.mjs'

function sha(data: string) {
  return crypto.createHash('sha256').update(data).digest('hex')
}

describe('model integrity', () => {
  let root = ''

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(process.cwd(), '.tmp', `model-integrity-test-${process.pid}-`))
    fs.mkdirSync(path.join(root, 'hands', 'ocr-models'), { recursive: true })
  })

  afterEach(() => {
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {}
  })

  it('accepts matching files and reports missing or modified files', async () => {
    const aText = 'model-a'
    const bText = 'model-b'
    const a = path.join(root, 'hands', 'ocr-models', 'a.onnx')
    const b = path.join(root, 'hands', 'ocr-models', 'b.onnx')
    fs.writeFileSync(a, aText)
    fs.writeFileSync(b, bText)
    fs.writeFileSync(
      path.join(root, 'hands', 'model-integrity.json'),
      JSON.stringify({
        version: 1,
        files: [
          { path: 'hands/ocr-models/a.onnx', size: Buffer.byteLength(aText), sha256: sha(aText) },
          { path: 'hands/ocr-models/b.onnx', size: Buffer.byteLength(bText), sha256: sha(bText) }
        ]
      })
    )

    let result = await verifyModelIntegrity({ appRoot: root })
    expect(result.state).toBe('ok')
    expect(result.ok).toBe(2)
    expect(result.expected).toBe(2)
    expect(result.files.every((item: any) => item.status === 'ok')).toBe(true)

    fs.writeFileSync(a, 'tampered')
    fs.rmSync(b)
    result = await verifyModelIntegrity({ appRoot: root })
    expect(result.state).toBe('failed')
    expect(result.ok).toBe(0)
    expect(result.files.find((item: any) => item.path.endsWith('a.onnx')).status).toBe('mismatch')
    expect(result.files.find((item: any) => item.path.endsWith('b.onnx')).status).toBe('missing')
  })

  it('fails cleanly when the manifest is missing', async () => {
    const result = await verifyModelIntegrity({ appRoot: root })
    expect(result.state).toBe('failed')
    expect(result.error).toContain('清单')
  })
})
