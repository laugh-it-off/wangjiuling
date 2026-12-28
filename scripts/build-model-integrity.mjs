import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const targets = []

function collect(relDir) {
  const dir = path.join(root, relDir)
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) collect(path.relative(root, abs))
    else if (entry.isFile()) targets.push(abs)
  }
}

collect('hands/ocr-models/ppocrv6-tiny')
collect('hands/piper/voices')
collect('hands/asr-models/sensevoice-small-int8')
targets.sort()

const files = targets.map((abs) => {
  const data = fs.readFileSync(abs)
  return {
    path: path.relative(root, abs).split(path.sep).join('/'),
    size: data.length,
    sha256: crypto.createHash('sha256').update(data).digest('hex')
  }
})

const manifest = {
  version: 1,
  generatedAt: new Date().toISOString(),
  files
}
const out = path.join(root, 'hands', 'model-integrity.json')
fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
console.log(`wrote ${out} (${files.length} files)`)
