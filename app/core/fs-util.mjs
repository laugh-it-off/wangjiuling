import fs from 'node:fs'
import path from 'node:path'

/** 先写临时文件再 rename，避免断电/强杀留下半截 JSON。 */
export function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, text, 'utf8')
  try {
    fs.renameSync(tmp, file)
  } catch {
    try {
      fs.writeFileSync(file, text, 'utf8')
    } finally {
      try {
        fs.rmSync(tmp, { force: true })
      } catch {}
    }
  }
}
