import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, ensureDataDir } from '../core/data-store.mjs'

const ROOT = path.join(DATA_DIR, 'stickers')
let lastStickerId = ''

function packDirs() {
  ensureDataDir()
  try {
    return fs
      .readdirSync(ROOT, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(ROOT, d.name, 'pack.json')))
      .map((d) => ({ id: d.name, dir: path.join(ROOT, d.name) }))
  } catch {
    return []
  }
}

export function listPacks() {
  return packDirs().map((p) => {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(p.dir, 'pack.json'), 'utf8'))
      return { id: p.id, name: j.name || p.id, count: (j.stickers || []).length, author: j.author || '' }
    } catch {
      return { id: p.id, name: p.id, count: 0, author: '' }
    }
  })
}

export function listStickers(packId) {
  const out = []
  for (const p of packDirs()) {
    if (packId && p.id !== packId) continue
    try {
      const j = JSON.parse(fs.readFileSync(path.join(p.dir, 'pack.json'), 'utf8'))
      for (const s of j.stickers || []) {
        if (!s.file) continue
        const file = path.join(p.dir, s.file)
        if (!fs.existsSync(file)) continue
        out.push({
          id: `${p.id}/${s.id || s.file}`,
          pack: p.id,
          label: s.label || s.file,
          file,
          url: 'file:///' + encodeURI(file.replace(/\\/g, '/')),
          tags: Array.isArray(s.tags) ? s.tags : []
        })
      }
    } catch {}
  }
  return out
}

/** 本地关键词选表情；选不到就不发，避免每条都硬塞。 */
export function pickSticker(text, opts = {}) {
  const t = String(text || '')
  const all = listStickers(opts.pack)
  if (!all.length) return null
  const scored = []
  for (const s of all) {
    let score = 0
    for (const tag of s.tags) if (t.includes(tag)) score += 3
    if (t.includes(s.label)) score += 5
    if (s.id === lastStickerId) score -= 2
    if (score > 0) scored.push({ s, score })
  }
  scored.sort((a, b) => b.score - a.score)
  let pick = scored[0]?.s || null
  if (!pick && Math.random() < (opts.chance == null ? 0 : Number(opts.chance))) {
    const mood = Number(opts.mood)
    let tag = ''
    if (Number.isFinite(mood)) tag = mood < 35 ? '低落' : mood >= 70 ? '开心' : ''
    const pool = tag ? all.filter((s) => s.tags.includes(tag)) : all
    const list = pool.length ? pool : all
    pick = list[Math.floor(Math.random() * list.length)]
  }
  if (pick) lastStickerId = pick.id
  return pick
}
