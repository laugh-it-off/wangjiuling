import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSkinActionStateStore } from '../app/core/skin-action-state.mjs'

describe('festival action state', () => {
  it('persists fired keys and isolates the occurrence key', () => {
    const dir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'skin-action-state-'))
    const file = path.join(dir, 'skin-action-state.json')
    try {
      const store = createSkinActionStateStore(file)
      expect(store.hasFired('custom.one:2026-09-25')).toBe(false)
      store.markFired('custom.one:2026-09-25', Date.now())
      expect(store.hasFired('custom.one:2026-09-25')).toBe(true)
      expect(store.hasFired('custom.one:2027-09-15')).toBe(false)

      const reloaded = createSkinActionStateStore(file)
      expect(reloaded.hasFired('custom.one:2026-09-25')).toBe(true)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('recovers from a corrupt state file', () => {
    const dir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'skin-action-state-corrupt-'))
    const file = path.join(dir, 'skin-action-state.json')
    try {
      fs.writeFileSync(file, '{oops', 'utf8')
      const store = createSkinActionStateStore(file)
      expect(store.hasFired('x')).toBe(false)
      store.markFired('x', Date.now())
      expect(createSkinActionStateStore(file).hasFired('x')).toBe(true)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
