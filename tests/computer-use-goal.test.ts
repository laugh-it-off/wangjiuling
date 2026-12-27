import { describe, expect, it } from 'vitest'
import { appendCuaInputPreserveHint, CUA_INPUT_PRESERVE_HINT } from '../app/core/computer-use-goal.mjs'

describe('computer use input goal guard', () => {
  it('appends the preserve hint to input goals that do not ask to overwrite', () => {
    const goal = '把前面 file_read 读取到的文件内容原样输入（粘贴）到记事本编辑区'
    const task = '读取 D:\\wangjiuling-test\\3A验收测试\\混合任务输入.txt，把内容输入到记事本'
    const out = appendCuaInputPreserveHint(goal, task)
    expect(out).toContain(goal)
    expect(out).toContain(CUA_INPUT_PRESERVE_HINT)
    expect(out).toContain('先新建标签页/文档再输入')
  })

  it('is idempotent and ignores non-input goals', () => {
    const goal = '在记事本里输入新内容'
    const once = appendCuaInputPreserveHint(goal)
    expect(appendCuaInputPreserveHint(once)).toBe(once)
    expect(appendCuaInputPreserveHint('打开记事本')).toBe('打开记事本')
    expect(appendCuaInputPreserveHint('检查记事本内容')).toBe('检查记事本内容')
  })

  it('ignores input words that only appear in file paths or URLs', () => {
    const goal = '在记事本里打开 D:\\wangjiuling-test\\输入.txt'
    expect(appendCuaInputPreserveHint(goal)).toBe(goal)
    const urlGoal = '在浏览器打开 https://example.com/input'
    expect(appendCuaInputPreserveHint(urlGoal)).toBe(urlGoal)
  })

  it('does not add new-tab guidance when overwrite or append is explicitly requested', () => {
    const overwrite = '把文件内容输入到记事本并覆盖当前内容'
    expect(appendCuaInputPreserveHint(overwrite)).toBe(overwrite)
    const append = '在记事本末尾追加输入文件内容'
    expect(appendCuaInputPreserveHint(append)).toBe(append)
  })

  it('still adds the hint when the task only says not to overwrite', () => {
    const goal = '把文件内容输入到记事本'
    const task = '读取文件后输入到记事本，不要覆盖原有内容'
    expect(appendCuaInputPreserveHint(goal, task)).toContain(CUA_INPUT_PRESERVE_HINT)
  })
})
