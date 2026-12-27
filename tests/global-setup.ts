import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export default function setup() {
  fs.mkdirSync(path.join(root, '.tmp'), { recursive: true })
}
