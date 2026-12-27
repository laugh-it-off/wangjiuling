import type { AppEntity } from './types.js'

export function normalize(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[\s._\-·]/g, '')
    .trim()
}

/** Levenshtein 距离（用来容忍"威信/微信"这类错字） */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
    }
    prev = cur
  }
  return prev[b.length]
}

export interface Scored {
  score: number
  reason: string
}

/** 给一个实体对一句查询打分，返回最高分及原因。 */
export function scoreApp(app: AppEntity, rawQuery: string): Scored {
  const q = normalize(rawQuery)
  if (!q) return { score: 0, reason: '' }

  const names = [app.name, ...(app.aliases || [])].map(normalize).filter(Boolean)
  let best: Scored = { score: 0, reason: '' }
  const push = (score: number, reason: string) => {
    if (score > best.score) best = { score, reason }
  }

  for (const n of names) {
    if (n === q) push(100, '完全匹配')
    // 极短的英文别名（ps/wx/dd）只认完全相同，否则 "wps" 会命中 "ps"；
    // 中文两字名（微信/钉钉）不受影响
    else if (n.length <= 2 && /^[a-z0-9]{1,2}$/.test(n)) continue
    else if (n.startsWith(q)) push(85, '前缀匹配')
    else if (n.includes(q) || q.includes(n)) push(70, '包含')
    else {
      const d = editDistance(n, q)
      if (d <= 2) push(60 - d * 8, `近似（差 ${d} 字）`)
    }
  }

  for (const p of app.process || []) {
    const pn = normalize(p)
    if (pn === q) push(95, '进程名匹配')
    else if (pn.length <= 2 && /^[a-z0-9]{1,2}$/.test(pn)) continue
    else if (pn.includes(q) || q.includes(pn)) push(72, '进程名包含')
  }

  for (const w of app.windows || []) {
    if (normalize(w) === q) push(90, '窗口标题匹配')
  }

  return best
}
