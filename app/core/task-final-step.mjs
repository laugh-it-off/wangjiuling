/**
 * 确定性失败或重复执行有风险的步骤：不再交给模型修正。
 * 例如 HTTP 4xx、搜索失败。
 */
export function isFinalStepFailure(step, result) {
  if (!step || !result || result.ok) return false
  const err = String(result.error || '')

  if (step.tool === 'http_request') {
    const m = err.match(/^HTTP\s+(\d{3})/)
    if (m) {
      const code = Number(m[1])
      if (code >= 400 && code < 500 && code !== 408 && code !== 429) return true
    }
  }
  if (step.tool === 'web_search' && /不相关|没有读到|没有搜到|没有结果/.test(err)) return true

  return false
}
