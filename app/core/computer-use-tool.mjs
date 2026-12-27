/**
 * 3A 任务计划使用的 computer_use 目标工具定义。
 * 它不是 ToolRegistry 里的直接工具，planTask 只负责让模型能把它写进计划；
 * 真正执行由 task-ipc 的 computer use 分支分段调用 CUA Runner。
 */
export const COMPUTER_USE_TOOL = {
  name: 'computer_use',
  label: '操作电脑',
  description:
    '执行当前任务中需要看屏幕、用鼠标键盘或输入文字的界面子目标。goal 写这一段界面操作要达成什么；能用直接工具完成的部分不要用它。',
  parameters: {
    type: 'object',
    properties: {
      goal: {
        type: 'string',
        description: '这一段界面操作要达成的子目标，不要重述整个任务。'
      }
    },
    required: ['goal']
  }
}
