import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parseImportFile } from '../src/kb/parsers.js'
import { KnowledgeService } from '../src/kb/service.js'

const FIXTURES = path.join(process.cwd(), 'tests', 'fixtures', 'kb')
const TEST_BASE = path.join(process.cwd(), '.tmp', '阶段2知识库测试')
const ocrTempDir = path.join(TEST_BASE, 'ocr-tmp')
const hasOcrModels = [
  'PP-OCRv6_det_tiny.onnx',
  'PP-OCRv6_rec_tiny.onnx',
  'ch_ppocr_mobile_v2.0_cls_mobile.onnx',
  'multi_PP-OCRv6_rec_tiny-dictionary.txt'
].every((file) => fs.existsSync(path.join(process.cwd(), 'hands', 'ocr-models', 'ppocrv6-tiny', file)))
fs.mkdirSync(TEST_BASE, { recursive: true })

describe('knowledge import parsers', () => {
  it('解析 docx、xlsx、文字版 PDF', async () => {
    const docx = await parseImportFile(path.join(FIXTURES, 'kb-sample.docx'), { ocrTempDir })
    expect(docx.title).toBe('记事本另存为')
    expect(docx.body).toContain('记事本另存为')
    expect(docx.body).toContain('打开另存为')

    const xlsx = await parseImportFile(path.join(FIXTURES, 'kb-sample.xlsx'), { ocrTempDir })
    expect(xlsx.body).toContain('工作表：操作步骤')
    expect(xlsx.body).toContain('打开文件菜单')
    expect(xlsx.body).toContain('| 步骤 | 操作 | 观察 |')

    const pdf = await parseImportFile(path.join(FIXTURES, 'kb-sample.pdf'), { ocrTempDir })
    expect(pdf.body).toContain('Notepad Save As')
    expect(pdf.body).toContain('Open the File menu')
  }, 20000)

  it.skipIf(!hasOcrModels)('扫描版 PDF 走本地 OCR', async () => {
    const scan = await parseImportFile(path.join(FIXTURES, 'kb-scan.pdf'), { ocrTempDir })
    expect(scan.parseWarning).toContain('OCR')
    expect(scan.body.toLowerCase()).toContain('save as')
    expect(scan.body.length).toBeGreaterThan(20)
  }, 60000)
})

describe('knowledge service import formats', () => {
  const dir = fs.mkdtempSync(path.join(TEST_BASE, 'kb-formats-'))
  const svc = new KnowledgeService({
    root: path.join(dir, 'knowledge'),
    log: () => {},
    seedBasicKnowledge: false
  })

  afterAll(() => {
    svc.close()
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  })

  it('PDF、Word、Excel 都能导入、保留原件并进入检索', async () => {
    const folder = svc.createFolder({ name: '记事本' })
    for (const file of ['kb-sample.pdf', 'kb-sample.docx', 'kb-sample.xlsx']) {
      const result = await svc.importFile(path.join(FIXTURES, file), { folderId: folder.id })
      expect(result.ok, `${file}: ${result.error || ''}`).toBe(true)
      const detail = svc.getDocument(result.documentId!)
      expect(detail.versions[0].parseStatus).toBe('ok')
      expect(detail.folderId).toBe(folder.id)
      expect(detail.versions[0].originalFiles.some((f) => f.endsWith(file))).toBe(true)
    }
    expect(svc.search({ query: 'Notepad Save As' }).results.length).toBeGreaterThan(0)
    expect(svc.search({ query: '打开文件菜单' }).results.length).toBeGreaterThan(0)
    expect(svc.search({ query: '记事本另存为' }).results.length).toBeGreaterThan(0)
  }, 60000)

  it.skipIf(!hasOcrModels)('扫描 PDF 导入后标出 OCR 警告，仍可检索', async () => {
    const result = await svc.importFile(path.join(FIXTURES, 'kb-scan.pdf'), {})
    expect(result.ok).toBe(true)
    const detail = svc.getDocument(result.documentId!)
    expect(detail.versions[0].parseWarning).toContain('OCR')
    expect(svc.search({ query: 'Save As' }).results.some((r) => r.docId === detail.id)).toBe(true)
  }, 60000)

  it('旧格式 doc/xls 明确提示不支持并保留原件', async () => {
    const file = path.join(dir, '旧格式.doc')
    fs.writeFileSync(file, 'legacy word')
    const result = await svc.importFile(file, {})
    expect(result.ok).toBe(true)
    expect(result.parseStatus).toBe('failed')
    const detail = svc.getDocument(result.documentId!)
    expect(detail.versions[0].parseError).toContain('旧格式暂不支持')
    expect(detail.versions[0].originalFiles.length).toBe(1)
  })

  it('不支持的扩展名不建文档', async () => {
    const file = path.join(dir, '图片.png')
    fs.writeFileSync(file, 'not a supported import')
    const result = await svc.importFile(file, {})
    expect(result.ok).toBe(false)
    expect(result.error).toContain('不支持的文件格式')
  })
})
