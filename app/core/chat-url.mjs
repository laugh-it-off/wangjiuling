/** 聊天里用户明确给出网址并让读内容时，提取要先抓取的 URL（最多 2 个）。 */

const URL_RE = /https?:\/\/[^\s<>"'`，。；：！？、）】》]+/gi
const READ_HINT = /(?:读|看|打开|访问|抓取|总结|摘要|内容|标题|讲什么|说什么|什么|介绍|查一下|核实|翻译|告诉我)/i
const TRAILING_PUNCTUATION = /[.,;:!?，。；：！？、）)】"'`]+$/g

export function extractReadableUrls(text, max = 2) {
  const raw = String(text || '')
  if (!raw || !READ_HINT.test(raw)) return []
  const out = []
  for (const match of raw.matchAll(URL_RE)) {
    const url = match[0].replace(TRAILING_PUNCTUATION, '')
    if (!/^https?:\/\//i.test(url)) continue
    if (!out.includes(url)) out.push(url)
    if (out.length >= max) break
  }
  return out
}
