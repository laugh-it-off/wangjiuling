/** 运行记录文件名用的本地时间：YYYY-MM-DD_HH-mm-ss_SSS（冒号/空格在 Windows 文件名里不合法，用连字符/下划线替代）。 */
export function formatFileTime(value = new Date()) {
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return '0000-00-00_00-00-00_000'
  const p = (n, len = 2) => String(n).padStart(len, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}_${p(d.getMilliseconds(), 3)}`
}

/** 把旧记录 id 里嵌的 ISO 时间戳（2026-12-12T19-37-26-252Z）转成新的文件名时间格式。 */
export function normalizeIsoTimeInName(value) {
  return String(value ?? '').replace(
    /(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/g,
    '$1_$2-$3-$4_$5'
  )
}
