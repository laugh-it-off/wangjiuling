import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const oldDataDir = process.env.WANGJIULING_DATA_DIR
const oldUserData = process.env.WANGJIULING_USERDATA
let tempDir = ''
let store: typeof import('../app/stores/persona-store.mjs')

beforeAll(async () => {
  tempDir = path.join(process.cwd(), '.tmp', `test-persona-${process.pid}-${Date.now()}`)
  fs.rmSync(tempDir, { recursive: true, force: true })
  process.env.WANGJIULING_DATA_DIR = tempDir
  delete process.env.WANGJIULING_USERDATA
  store = await import('../app/stores/persona-store.mjs')
})

afterAll(() => {
  if (oldDataDir === undefined) delete process.env.WANGJIULING_DATA_DIR
  else process.env.WANGJIULING_DATA_DIR = oldDataDir
  if (oldUserData === undefined) delete process.env.WANGJIULING_USERDATA
  else process.env.WANGJIULING_USERDATA = oldUserData
  fs.rmSync(tempDir, { recursive: true, force: true })
})

describe('built-in personas', () => {
  it('seeds only 王久灵 and 大肥鱼 on a fresh data directory', () => {
    const list = store.listPersonas()
    expect(Object.fromEntries(list.map((p) => [p.id, p.name]))).toEqual({
      INTP: '王久灵',
      dafeiyu: '大肥鱼'
    })
  })

  it('selects 王久灵 by default', () => {
    expect(store.activePersonaId()).toBe('INTP')
    const persona = store.loadPersona()
    expect(persona.name).toBe('王久灵')
    expect(persona.prompt).toContain('你是「王久灵」')
  })

  it('protects both built-in personas from deletion', () => {
    expect(() => store.deletePersona('INTP')).toThrow('内置人设不能删除')
    expect(() => store.deletePersona('dafeiyu')).toThrow('内置人设不能删除')
  })

  it('keeps the default 王久灵 persona free of personal names', () => {
    const persona = store.loadPersona()
    expect(persona.prompt).not.toContain('老张')
    expect(JSON.stringify(persona.card)).not.toContain('老张')
  })
})
