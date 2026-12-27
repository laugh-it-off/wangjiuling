/**
 * 离线单步直接工具规则：模型总开关关闭或模型不可用时，只允许无歧义的单个直接工具。
 * 旧规划链已退役；这里独立保留离线能力，不参与模型任务规划。
 */

function normalizeOfflineText(text) {
  return String(text ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^请?(?:帮我)?\s*/i, '')
    .replace(/(?:吧|一下)$/i, '')
    .replace(/[。！!.]+$/g, '')
    .trim()
}

export function offlineDirectMatch(text, tools = []) {
  const normalized = normalizeOfflineText(text)
  const available = new Set((tools || []).filter((t) => t && t.name).map((t) => t.name))
  const toolStep = (name, args, label) =>
    available.has(name) ? { rule: label, step: { tool: name, name: label, args } } : null

  const url = normalized.match(/^(?:打开|访问|浏览)\s*(https?:\/\/\S+)$/i)
  if (url && available.has('web_open')) {
    return {
      rule: '打开网页',
      step: { tool: 'web_open', name: '打开网页', args: { url: url[1] } }
    }
  }
  const readFile = normalized.match(/^(?:读取|读文件|读取文件|查看文件)\s+([A-Za-z]:\\[^\s，,。；;]+)$/)
  if (readFile) {
    const hit = toolStep('file_read', { path: readFile[1] }, '读取文件')
    if (hit) return hit
  }
  const listDir = normalized.match(/^(?:列出|列目录|列文件|查看目录)\s+([A-Za-z]:\\[^\s，,。；;]+)(?:\s*里的文件)?$/)
  if (listDir) {
    const hit = toolStep('file_list', { path: listDir[1] }, '列出目录')
    if (hit) return hit
  }
  const shell = normalized.match(/^(?:执行|运行)(?:命令|脚本)\s+([\s\S]+)$/)
  if (shell && !/然后|接着|并且/.test(shell[1])) {
    const hit = toolStep('shell_run', { command: shell[1] }, '执行命令')
    if (hit) return hit
  }
  const search = normalized.match(/^(?:搜索|搜一下|搜索网页|查一下)\s+([\s\S]+)$/)
  if (search && !/[A-Za-z]:\\|写到|写入|保存到|然后|接着/.test(search[1])) {
    const hit = toolStep('web_search', { query: search[1] }, '搜索')
    if (hit) return hit
  }
  const directWrite = normalized.match(
    /^把(?:这段文字|以下内容|下面的文字)?\s*写入(?:新文件|文件)?\s+([A-Za-z]:\\[^\s：:]+)\s*[：:]\s*([\s\S]+)$/
  )
  if (directWrite) {
    const hit = toolStep('file_write', { path: directWrite[1], content: directWrite[2] }, '写入文件')
    if (hit) return hit
  }
  return null
}
