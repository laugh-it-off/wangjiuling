import fs from 'node:fs'
import path from 'node:path'
import TurndownService from 'turndown'
import { gfm } from '@joplin/turndown-plugin-gfm'
import {
  fallbackTitle,
  metaFromFrontmatter,
  splitFrontmatter,
  titleFromFilename,
  type FrontmatterMeta
} from './markdown.js'
import { ocrImage } from '../hands/ocr.js'

export const MAX_IMPORT_BYTES = 50 * 1024 * 1024
export const MAX_PDF_PAGES = 200
export const MAX_PDF_OCR_PAGES = 30
export const MAX_XLSX_ROWS = 50000
export const MAX_XLSX_COLUMNS = 100

export interface ParsedImport {
  title: string
  kindHint?: FrontmatterMeta['kind']
  entityHint?: string
  body: string
  metadata: FrontmatterMeta
  parseWarning?: string
  filename: string
}

function emptyMeta(): FrontmatterMeta {
  return { aliases: [], tags: [], sources: [], extra: {} }
}

function makeMarkdownFromHtml(html: string): string {
  const service = new TurndownService({
    headingStyle: 'atx',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '_',
    strongDelimiter: '**'
  })
  service.use(gfm)
  const cleaned = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<img\b[^>]*>/gi, '[图片]')
  return service.turndown(cleaned).replace(/\n{3,}/g, '\n\n').trim()
}

function firstLineTitle(body: string): string {
  const line = String(body || '')
    .split('\n')
    .map((x) => x.replace(/^#{1,6}\s+/, '').trim())
    .find(Boolean)
  return line ? line.slice(0, 120) : ''
}

export function parseMarkdownImport(text: string, filename = '未命名.md'): ParsedImport {
  const split = splitFrontmatter(text)
  const meta = metaFromFrontmatter(split.data)
  const body = split.body.trim()
  return {
    title: meta.title || fallbackTitle(body, filename),
    ...(meta.kind ? { kindHint: meta.kind } : {}),
    ...(meta.entityId ? { entityHint: meta.entityId } : {}),
    body,
    metadata: meta,
    filename
  }
}

export function parsePlainTextImport(text: string, filename = '未命名.txt'): ParsedImport {
  const body = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
  return {
    title: fallbackTitle(body, filename),
    body,
    metadata: emptyMeta(),
    filename
  }
}

function normalizePdfText(text: string): string {
  return String(text || '')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function joinPdfItems(items: Array<Record<string, unknown>>): string {
  let out = ''
  for (const item of items) {
    const str = typeof item.str === 'string' ? item.str : ''
    if (!str) {
      if (item.hasEOL) out += '\n'
      continue
    }
    if (out && /[A-Za-z0-9]$/.test(out) && /^[A-Za-z0-9]/.test(str)) out += ' '
    out += str
    if (item.hasEOL) out += '\n'
  }
  return out
}

async function extractPdf(
  buffer: Uint8Array,
  filename: string,
  opts: { ocrTempDir?: string } = {}
): Promise<ParsedImport> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    disableFontFace: true,
    useSystemFonts: true,
    isEvalSupported: false
  })
  let pdf: Awaited<typeof loadingTask.promise> | null = null
  try {
    pdf = await loadingTask.promise
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new Error(`PDF 共 ${pdf.numPages} 页，超过上限 ${MAX_PDF_PAGES} 页；已保留原件`)
    }
    const pageTexts: string[] = []
    const ocrPages: number[] = []
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n)
      const content = await page.getTextContent()
      const text = normalizePdfText(joinPdfItems(content.items))
      pageTexts.push(text)
      if (!text) ocrPages.push(n)
      page.cleanup()
    }
    if (ocrPages.length > MAX_PDF_OCR_PAGES) {
      throw new Error(
        `PDF 有 ${ocrPages.length} 页没有文字层，超过 OCR 上限 ${MAX_PDF_OCR_PAGES} 页；已保留原件`
      )
    }
    const ocrWarnings: string[] = []
    if (ocrPages.length) {
      const { createCanvas } = await import('@napi-rs/canvas')
      const tmpBase = process.env.WANGJIULING_TMP || path.join(process.cwd(), '.tmp')
      const tmpDir = opts.ocrTempDir || path.join(tmpBase, 'kb-ocr')
      fs.mkdirSync(tmpDir, { recursive: true })
      for (const n of ocrPages) {
        const page = await pdf.getPage(n)
        const viewport = page.getViewport({ scale: 1.5 })
        const canvas = createCanvas(
          Math.max(1, Math.ceil(viewport.width)),
          Math.max(1, Math.ceil(viewport.height))
        )
        try {
          const ctx = canvas.getContext('2d')
          await page.render({
            canvasContext: ctx as unknown as Record<string, unknown>,
            viewport
          }).promise
          const imagePath = path.join(tmpDir, `page-${n}-${Date.now()}.png`)
          fs.writeFileSync(imagePath, canvas.toBuffer('image/png'))
          try {
            const result = await ocrImage(imagePath)
            if (!result.ok) throw new Error(result.error || 'OCR 失败')
            const text = normalizePdfText(result.text || '')
            pageTexts[n - 1] = text
            ocrWarnings.push(`第 ${n} 页${text ? '已用本地 OCR' : ' OCR 未识别出文字'}`)
          } finally {
            try {
              fs.rmSync(imagePath, { force: true })
            } catch {}
          }
        } finally {
          page.cleanup()
        }
      }
    }
    const body = pageTexts
      .map((text, i) => (text ? `## 第 ${i + 1} 页\n\n${text}` : `## 第 ${i + 1} 页\n\n（本页无可识别文字）`))
      .join('\n\n')
    if (!pageTexts.some((t) => t.trim())) throw new Error('PDF 没有可识别的文字；已保留原件')
    let infoTitle = ''
    try {
      const meta = await pdf.getMetadata()
      infoTitle = String(meta.info?.Title || '').trim()
    } catch {}
    const title = infoTitle || titleFromFilename(filename)
    return {
      title,
      body,
      metadata: emptyMeta(),
      filename,
      ...(ocrWarnings.length ? { parseWarning: `扫描页处理：${ocrWarnings.join('；')}` } : {})
    }
  } finally {
    try {
      await pdf?.destroy()
    } catch {}
  }
}

export async function parseDocxImport(buffer: Uint8Array, filename: string): Promise<ParsedImport> {
  const mammoth = (await import('mammoth')).default
  const result = await mammoth.convertToHtml(
    { buffer: Buffer.from(buffer) },
    {
      convertImage: mammoth.images.imgElement(async () => ({ src: '' })),
      ignoreEmptyParagraphs: true
    }
  )
  const html = String(result.value || '')
  const body = makeMarkdownFromHtml(html)
  if (!body.trim()) throw new Error('Word 文档没有可读取的正文；已保留原件')
  return {
    title: firstLineTitle(body) || titleFromFilename(filename),
    body,
    metadata: emptyMeta(),
    filename
  }
}

function cellText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value)
  }
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') {
    const v = value as Record<string, unknown>
    if (Array.isArray(v.richText)) {
      return v.richText.map((x) => (x && typeof x === 'object' ? String((x as Record<string, unknown>).text ?? '') : String(x ?? ''))).join('')
    }
    if (v.text != null) return cellText(v.text)
    if (v.result != null) return cellText(v.result)
    if (v.hyperlink != null) {
      return v.text != null ? cellText(v.text) : String(v.hyperlink)
    }
    if (v.address != null) return String(v.address)
  }
  return ''
}

function cleanTableCell(text: string): string {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\|/g, '\\|')
    .replace(/\n+/g, '<br>')
    .trim()
}

function markdownTable(rows: string[][], header: string[]): string {
  const lines = [
    `| ${header.map(cleanTableCell).join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`
  ]
  for (const row of rows) {
    const cells = header.map((_, i) => cleanTableCell(row[i] || ''))
    lines.push(`| ${cells.join(' | ')} |`)
  }
  return lines.join('\n')
}

async function parseXlsx(buffer: Uint8Array, filename: string): Promise<ParsedImport> {
  const ExcelJS = await import('exceljs')
  const WB = (ExcelJS as unknown as { Workbook: new () => any }).Workbook || (ExcelJS as unknown as { default?: { Workbook: new () => any } }).default?.Workbook
  if (!WB) throw new Error('Excel 解析库加载失败')
  const wb = new WB()
  await wb.xlsx.load(Buffer.from(buffer))
  const parts: string[] = []
  let totalRows = 0
  let sheetCount = 0
  for (const sheet of wb.worksheets) {
    sheetCount++
    const rows: string[][] = []
    sheet.eachRow({ includeEmpty: true }, (row: { values?: unknown[]; getCell?: (n: number) => { value?: unknown } }) => {
      const values = Array.isArray(row.values) ? row.values.slice(1) : []
      let maxCol = 0
      const cells: string[] = []
      for (let i = 1; i <= Math.min(MAX_XLSX_COLUMNS, values.length); i++) {
        const text = cellText(row.getCell ? row.getCell(i).value : values[i - 1])
        cells.push(text)
        if (text.trim()) maxCol = i
      }
      while (cells.length && !cells[cells.length - 1].trim()) cells.pop()
      if (!cells.length) return
      totalRows++
      if (totalRows > MAX_XLSX_ROWS) throw new Error(`Excel 超过 ${MAX_XLSX_ROWS} 行上限；已保留原件`)
      rows.push(cells.slice(0, maxCol || cells.length))
    })
    if (!rows.length) continue
    const maxCols = Math.min(
      MAX_XLSX_COLUMNS,
      rows.reduce((n, row) => Math.max(n, row.length), 0)
    )
    if (maxCols > MAX_XLSX_COLUMNS) throw new Error(`Excel 超过 ${MAX_XLSX_COLUMNS} 列上限；已保留原件`)
    const header = Array.from({ length: maxCols }, (_, i) => {
      const v = rows[0][i]
      return v && v.trim() ? v.trim() : `列${i + 1}`
    })
    const dataRows = rows.slice(1)
    const chunks: string[] = []
    for (let start = 0; start < dataRows.length; start += 50) {
      chunks.push(markdownTable(dataRows.slice(start, start + 50), header))
    }
    parts.push(`## 工作表：${String((sheet as { name?: string }).name || sheetCount)}\n\n${chunks.join('\n\n')}`)
  }
  if (!parts.length) throw new Error('Excel 没有可读取的数据；已保留原件')
  return {
    title: titleFromFilename(filename),
    body: parts.join('\n\n'),
    metadata: emptyMeta(),
    filename
  }
}

export async function parseImportFile(
  filePath: string,
  opts: { ocrTempDir?: string } = {}
): Promise<ParsedImport> {
  const filename = path.basename(filePath)
  const stat = fs.statSync(filePath)
  if (!stat.isFile()) throw new Error('不是文件')
  if (stat.size > MAX_IMPORT_BYTES) throw new Error(`文件超过 ${Math.round(MAX_IMPORT_BYTES / 1024 / 1024)}MB 上限；已保留原件`)
  const ext = path.extname(filename).toLowerCase()
  if (ext === '.md' || ext === '.markdown') {
    return parseMarkdownImport(fs.readFileSync(filePath, 'utf8'), filename)
  }
  if (ext === '.txt') {
    return parsePlainTextImport(fs.readFileSync(filePath, 'utf8'), filename)
  }
  if (ext === '.pdf') {
    return await extractPdf(fs.readFileSync(filePath), filename, opts)
  }
  if (ext === '.docx') {
    return await parseDocxImport(fs.readFileSync(filePath), filename)
  }
  if (ext === '.xlsx') {
    return await parseXlsx(fs.readFileSync(filePath), filename)
  }
  if (ext === '.doc' || ext === '.xls') {
    throw new Error(`${ext} 旧格式暂不支持；请另存为 ${ext === '.doc' ? '.docx' : '.xlsx'} 后导入（原件已保留）`)
  }
  throw new Error(`不支持的文件格式：${ext || '无扩展名'}`)
}
