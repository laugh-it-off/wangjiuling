import { describe, expect, it } from 'vitest'
import { offlineDirectMatch } from '../app/core/offline-direct.mjs'

const tools = [
  { name: 'file_read' },
  { name: 'file_list' },
  { name: 'file_write' },
  { name: 'shell_run' },
  { name: 'web_search' },
  { name: 'web_open' }
]

describe('offline direct tools', () => {
  it('matches one simple direct tool without a model', () => {
    const read = offlineDirectMatch('读取 D:\\wangjiuling-test\\临时\\a.txt', tools)
    expect(read).toMatchObject({ rule: '读取文件', step: { tool: 'file_read', args: { path: 'D:\\wangjiuling-test\\临时\\a.txt' } } })
    const listed = offlineDirectMatch('列出 D:\\wangjiuling-test\\临时 里的文件', tools)
    expect(listed).toMatchObject({ step: { tool: 'file_list', args: { path: 'D:\\wangjiuling-test\\临时' } } })
    const shell = offlineDirectMatch('执行命令 echo hi', tools)
    expect(shell?.step.tool).toBe('shell_run')
    const search = offlineDirectMatch('搜索 zzxx7788', tools)
    expect(search?.step.tool).toBe('web_search')
    const write = offlineDirectMatch('把这段文字写入新文件 D:\\wangjiuling-test\\临时\\a.txt：你好', tools)
    expect(write).toMatchObject({
      step: { tool: 'file_write', args: { path: 'D:\\wangjiuling-test\\临时\\a.txt', content: '你好' } }
    })
  })

  it('does not turn an ambiguous multi-step task into a fake single step', () => {
    expect(offlineDirectMatch('读取 D:\\wangjiuling-test\\临时\\a.txt 并写入记事本', tools)).toBeNull()
  })

  it('does not match tools that are not available', () => {
    expect(offlineDirectMatch('读取 D:\\wangjiuling-test\\临时\\a.txt', [])).toBeNull()
  })
})
