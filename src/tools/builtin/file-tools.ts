import fs from 'node:fs'
import path from 'node:path'
import type { ToolDefinition, ToolRisk } from '../types.js'

const MAX_READ_CHARS = 200000
const MAX_WRITE_BYTES = 2 * 1024 * 1024
const MAX_LIST_ENTRIES = 200
const MAX_WRITE_NAME_CHARS = 48

function strArg(args: Record<string, unknown>, key: string): string {
  return String(args?.[key] ?? '').trim()
}

function absPath(raw: string): string {
  if (!raw) throw new Error('缺少路径')
  return path.resolve(raw)
}

function errorText(e: unknown): string {
  const err = e as { code?: string; message?: string } | null
  const msg = err && err.message ? err.message : String(e)
  if (err && err.code === 'EPERM') return `${msg}（系统拒绝写入：路径受保护，或程序运行在受限完整性级别）`
  return msg
}

function timestampName(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return (
    `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-` +
    `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
  )
}

function suggestedWriteName(content: string): string {
  for (const raw of String(content ?? '').split(/\r?\n/)) {
    let line = raw.trim()
    if (!line) continue
    line = line.replace(/^#{1,6}\s*/, '').replace(/^[-*+•]\s+/, '').replace(/[*_`~]/g, '').trim()
    if (!line || line.length > 60 || /[。，]/.test(line)) continue
    if (/^(以下是|下面是|如下|整理结果|内容|正文)[:：]?$/.test(line)) continue
    const clean = line
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/[. ]+$/g, '')
      .trim()
    if (!clean || clean.length > MAX_WRITE_NAME_CHARS) continue
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(clean)) continue
    return /\.(?:txt|md|markdown|json|csv|log)$/i.test(clean) ? clean : `${clean}.txt`
  }
  return `新建文本-${timestampName()}.txt`
}

function uniqueWritePath(dir: string, filename: string): string {
  const ext = path.extname(filename)
  const stem = ext ? filename.slice(0, -ext.length) : filename
  let candidate = path.join(dir, filename)
  let n = 2
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${stem} (${n})${ext}`)
    n++
  }
  return candidate
}

function resolveWritePath(args: Record<string, unknown>): string {
  const raw = strArg(args, 'path')
  const resolved = absPath(raw)
  let isDirectory = /[\\/]$/.test(raw)
  try {
    if (fs.existsSync(resolved)) isDirectory = fs.statSync(resolved).isDirectory()
  } catch {}
  if (!isDirectory) return resolved
  return uniqueWritePath(resolved, suggestedWriteName(String(args?.content ?? '')))
}

function writeRisk(args: Record<string, unknown>): ToolRisk {
  const raw = strArg(args, 'path')
  if (!raw) return 'red'
  try {
    return fs.existsSync(resolveWritePath(args)) ? 'red' : 'yellow'
  } catch {
    return 'red'
  }
}

export function fileTools(): ToolDefinition[] {
  return [
    {
      name: 'file_read',
      label: '读取文件',
      description: '读取本地文本文件（UTF-8）。只读，不修改文件。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '完整文件路径' },
          maxChars: { type: 'number', description: '最多返回多少字符，默认 200000' }
        },
        required: ['path']
      },
      risk: 'green',
      timeoutMs: 15000,
      async execute(_ctx, args) {
        try {
          const target = absPath(strArg(args, 'path'))
          const st = await fs.promises.stat(target)
          if (st.isDirectory()) return { ok: false, error: `这是一个文件夹：${target}` }
          const raw = await fs.promises.readFile(target, 'utf8')
          if (raw.includes('\u0000')) return { ok: false, error: '看起来是二进制文件，file_read 只读文本文件' }
          const max = Math.max(1, Math.min(MAX_READ_CHARS, Number(args.maxChars) || MAX_READ_CHARS))
          const text = raw.length > max ? raw.slice(0, max) : raw
          return {
            ok: true,
            text,
            value: { path: target, chars: raw.length, truncated: raw.length > max },
            meta: { path: target, chars: raw.length, truncated: raw.length > max }
          }
        } catch (e) {
          return { ok: false, error: errorText(e) }
        }
      }
    },
    {
      name: 'file_list',
      label: '列出目录',
      description: '列出本地文件夹里的文件和子文件夹。只读。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '完整文件夹路径' },
          limit: { type: 'number', description: '最多返回多少项，默认 200' }
        },
        required: ['path']
      },
      risk: 'green',
      timeoutMs: 15000,
      async execute(_ctx, args) {
        try {
          const target = absPath(strArg(args, 'path'))
          const st = await fs.promises.stat(target)
          if (!st.isDirectory()) return { ok: false, error: `这不是文件夹：${target}` }
          const limit = Math.max(1, Math.min(MAX_LIST_ENTRIES, Number(args.limit) || MAX_LIST_ENTRIES))
          const entries = await fs.promises.readdir(target, { withFileTypes: true })
          const items = []
          for (const entry of entries.slice(0, limit)) {
            const full = path.join(target, entry.name)
            let size = 0
            try {
              size = (await fs.promises.stat(full)).size
            } catch {}
            items.push({ name: entry.name, path: full, type: entry.isDirectory() ? 'dir' : 'file', size })
          }
          const text = items
            .map((i) => `${i.type === 'dir' ? '[目录]' : '[文件]'} ${i.name}${i.type === 'file' ? ` (${i.size})` : ''}`)
            .join('\n')
          return {
            ok: true,
            text: text || '（空文件夹）',
            value: { path: target, items, total: entries.length },
            meta: { path: target, total: entries.length, returned: items.length }
          }
        } catch (e) {
          return { ok: false, error: errorText(e) }
        }
      }
    },
    {
      name: 'file_write',
      label: '写入文件',
      description: '把文本写入本地文件（UTF-8）。新文件直接创建；覆盖已有文件属于红档，必须先确认。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '完整文件路径' },
          content: { type: 'string', description: '要写入的文本内容' }
        },
        required: ['path', 'content']
      },
      risk: writeRisk,
      timeoutMs: 15000,
      async execute(_ctx, args) {
        try {
          if (!Object.prototype.hasOwnProperty.call(args, 'content')) return { ok: false, error: '缺少 content' }
          const target = resolveWritePath(args)
          const content = String(args.content ?? '')
          const bytes = Buffer.byteLength(content, 'utf8')
          if (bytes > MAX_WRITE_BYTES) return { ok: false, error: `内容太大（${bytes} 字节），上限 ${MAX_WRITE_BYTES}` }
          const existed = fs.existsSync(target)
          await fs.promises.mkdir(path.dirname(target), { recursive: true })
          await fs.promises.writeFile(target, content, 'utf8')
          const st = await fs.promises.stat(target)
          return {
            ok: true,
            text: `已${existed ? '覆盖' : '创建'}：${target}（${bytes} 字节）`,
            value: { path: target, bytes, overwritten: existed, mtimeMs: st.mtimeMs },
            meta: { path: target, bytes, overwritten: existed, mtimeMs: st.mtimeMs }
          }
        } catch (e) {
          return { ok: false, error: errorText(e) }
        }
      }
    }
  ]
}
