import { describe, expect, it } from 'vitest'
import { checkVisualAnswer, taskNeedsVision } from '../app/core/cua-guards.mjs'

describe('CUA vision guards', () => {
  it('detects visual tasks but not ordinary text tasks', () => {
    expect(
      taskNeedsVision('把画图窗口切到前台，用电脑操作看一下当前画面，告诉我画布上有哪些图形和颜色；不要修改画布。')
    ).toBe(true)
    expect(taskNeedsVision('在记事本里输入 4A 文字回归')).toBe(false)
    expect(taskNeedsVision('打开画图并另存为桌面图片')).toBe(false)
  })

  it('rejects generic completion summaries that do not answer the visual question', () => {
    const task = '看一下画布，告诉我画布上有哪些图形和颜色'
    expect(checkVisualAnswer(task, '显示含几何图形的样例内容')).toMatchObject({ ok: false })
    expect(checkVisualAnswer(task, '红色圆形、蓝色正方形、绿色三角形、黄色五角星')).toEqual({ ok: true })
  })

  it('checks counts and skips ordinary action summaries', () => {
    expect(checkVisualAnswer('看一下画布上有几个圆形', '已经看过了')).toMatchObject({ ok: false })
    expect(checkVisualAnswer('看一下画布上有几个圆形', '画布上有 2 个红色圆形')).toEqual({ ok: true })
    expect(checkVisualAnswer('在画图里画一个红色圆形', '已画好')).toEqual({ ok: true })
  })
})
