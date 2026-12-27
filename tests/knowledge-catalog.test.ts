import { describe, expect, it } from 'vitest'
import { canonicalizeCatalog, type CatalogCandidate } from '../src/knowledge/canonical.js'
import { SEED } from '../src/knowledge/seed.js'

function candidates(): CatalogCandidate[] {
  const list: CatalogCandidate[] = SEED.map((entity) => ({ entity, priority: 0 }))
  list.push(
    { entity: { id: 'lnk-notepad', name: 'Notepad', aliases: ['Notepad'], source: 'scan' }, priority: 3 },
    { entity: { id: 'win-wechat', name: '微信', aliases: ['微信'], process: ['WeChat'], source: 'scan' }, priority: 4 },
    { entity: { id: 'lnk-task-manager', name: 'Task Manager', aliases: ['Task Manager'], source: 'scan' }, priority: 3 },
    { entity: { id: 'lnk-clip', name: '剪贴板', aliases: [], source: 'scan' }, priority: 3 }
  )
  return list
}

describe('canonical application catalog', () => {
  it('merges scan/window duplicates into the stable seed entity id', () => {
    const out = canonicalizeCatalog(candidates())
    expect(out.filter((x) => x.id === 'notepad')).toHaveLength(1)
    expect(out.filter((x) => x.name === '微信')).toHaveLength(1)
    expect(out.find((x) => x.id === 'taskmgr')?.name).toBe('任务管理器')
    expect(out.find((x) => x.id === 'notepad')?.type).toBe('system')
    expect(out.some((x) => x.id === 'lnk-notepad' || x.id === 'win-wechat')).toBe(false)
  })

  it('keeps launchers, games, browsers and web apps separate', () => {
    const out = canonicalizeCatalog(candidates())
    expect(out.find((x) => x.id === 'wegame')?.type).toBe('desktop')
    const game = out.find((x) => x.id === 'lol')
    expect(game?.type).toBe('game')
    expect(game?.hosts).toContain('wegame')
    const web = out.find((x) => x.id === 'bilibili-web')
    expect(web?.type).toBe('web')
    expect(web?.hosts).toContain('chrome')
    expect(out.find((x) => x.id === 'bilibili')?.type).toBe('desktop')
  })

  it('does not merge two real apps just because they share a hosting process', () => {
    const out = canonicalizeCatalog(candidates())
    expect(out.find((x) => x.id === 'cmd')?.type).toBe('system')
    expect(out.find((x) => x.id === 'powershell')?.type).toBe('system')
  })

  it('does not keep documentation shortcuts as applications', () => {
    const out = canonicalizeCatalog([
      ...candidates(),
      {
        entity: { id: 'lnk-python-manual', name: 'Python Manuals', aliases: [], source: 'scan' },
        priority: 3
      }
    ])
    expect(out.some((x) => x.name === 'Python Manuals')).toBe(false)
  })
})
