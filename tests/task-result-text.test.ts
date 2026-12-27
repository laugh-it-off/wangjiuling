import { describe, expect, it } from 'vitest'
import { formatTaskResult } from '../app/core/task-result-text.mjs'

describe('task completion text', () => {
  it('returns file_read content and omits a successful no-output command', () => {
    const text = formatTaskResult({
      ok: true,
      skillResults: [
        { tool: 'shell_run', name: '执行命令', ok: true, detail: '（无输出）' },
        { tool: 'file_read', name: '读取文件', ok: true, detail: '', replyDetail: '你好，P4.5 测试' }
      ]
    })
    expect(text).toBe('已完成：执行命令 → 读取文件\n读取文件：你好，P4.5 测试')
  })

  it('accepts the non-enumerable replyDetail used to keep file_read out of run records', () => {
    const item: any = { tool: 'file_read', name: '读取文件', ok: true, detail: '' }
    Object.defineProperty(item, 'replyDetail', { value: '第一行\n第二行', enumerable: false })
    expect(formatTaskResult({ ok: true, skillResults: [item] })).toBe(
      '已完成：读取文件\n读取文件：第一行 第二行'
    )
    expect(JSON.stringify(item)).not.toContain('第一行')
  })

  it('falls back to detail and marks truncated text', () => {
    const text = formatTaskResult(
      {
        ok: true,
        skillResults: [
          { name: '写入文件', ok: true, detail: '已创建' },
          { name: '执行命令', ok: true, detail: '1234567890abcdef' }
        ]
      },
      { detailLimit: 10 }
    )
    expect(text).toContain('写入文件：已创建')
    expect(text).toContain('执行命令：1234567890…')
  })

  it('keeps failure and cancellation messages distinct', () => {
    expect(formatTaskResult({ ok: false, error: '用户取消' })).toBe('任务没做成：用户取消')
    expect(formatTaskResult({ ok: false, canceled: true })).toBe('已取消排队')
  })
})
