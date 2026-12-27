/**
 * 任务完成后的对外说明：步骤名 + 对用户有用的结果摘要。
 * file_read 的正文通过临时的 replyDetail 传进来，不进运行记录；成功但没有输出的命令不再显示成结果。
 */
export function formatTaskResult(taskResult, { detailLimit = 160 } = {}) {
  if (!taskResult) return '任务没做成：未知原因'
  if (taskResult.canceled) return '已取消排队'
  if (!taskResult.ok) return `任务没做成：${taskResult.error || '未知原因'}`

  const results = Array.isArray(taskResult.skillResults) ? taskResult.skillResults : []
  const okResults = results.filter((x) => x && x.ok)
  const names = okResults.map((x) => x.name).filter(Boolean)
  const lines = []
  for (const item of okResults) {
    const raw = item.replyDetail != null ? item.replyDetail : item.detail
    if (!raw) continue
    const text = String(raw).replace(/\s+/g, ' ').trim()
    if (!text || (item.tool === 'shell_run' && text === '（无输出）')) continue
    lines.push(`${item.name || item.tool || '步骤'}：${text.length > detailLimit ? text.slice(0, detailLimit) + '…' : text}`)
  }
  const replanCount = Number(taskResult.replans) || 0
  return (
    (names.length ? `已完成：${names.join(' → ')}` : '任务已完成') +
    (lines.length ? `\n${lines.join('\n')}` : '') +
    (replanCount ? `（中途修正 ${replanCount} 次）` : '')
  )
}
