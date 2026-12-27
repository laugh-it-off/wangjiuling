/**
 * 给输入类 computer use 子目标补一条固定的保守约束。
 * 是否执行仍由 CUA 模型判断；这里只把“保留现有文档、先新建标签页/文档”写进目标，
 * 避免目标措辞不完整时模型自行决定覆盖已有内容。
 */

export const CUA_INPUT_PRESERVE_HINT =
  '如果当前文档/编辑区已有内容，且本任务没有明确要求覆盖、清空、替换、追加或续写，请先新建标签页/文档再输入，保留原有内容，不要覆盖或清空。'

const INPUT_ACTION = /(?:输入|填入|填写|录入|写入|写进|放进|放到|粘贴|键入|打字|打上)/
const OVERWRITE_ACTION =
  /(?:覆盖|清空|清除|替换|删除|重写|改写|改成|改为|修改|更新|追加|续写|合并|仅保留|只保留|只留)/
const NEGATED_OVERWRITE =
  /(?:不要|不能|别|禁止|避免|不许|不得|勿)\s*(?:覆盖|清空|清除|替换|删除|重写|改写|追加|续写)/
const PATH = /[A-Za-z]:\\[^\s，,。；;]+/
const URL = /https?:\/\/\S+/gi

function plain(text) {
  return String(text || '')
    .replace(URL, ' ')
    .replace(PATH, ' ')
}

export function appendCuaInputPreserveHint(goal, task = '') {
  const goalText = String(goal || '').trim()
  if (!goalText) return goalText
  if (goalText.includes(CUA_INPUT_PRESERVE_HINT)) return goalText

  const combined = `${plain(task)}\n${plain(goalText)}`.replace(NEGATED_OVERWRITE, ' ')
  if (!INPUT_ACTION.test(combined)) return goalText
  if (OVERWRITE_ACTION.test(combined)) return goalText
  return `${goalText}\n${CUA_INPUT_PRESERVE_HINT}`
}
