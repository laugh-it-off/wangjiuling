import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

let dataDir = ''
let oldDataDir: string | undefined
let skinCtl: any
let skinChangeCount = 0
let ratioCalls = 0
let scaleCalls = 0

describe('skin loader user layer', () => {
  beforeAll(async () => {
    oldDataDir = process.env.WANGJIULING_DATA_DIR
    dataDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'skins-loader-'))
    process.env.WANGJIULING_DATA_DIR = dataDir
    const demoDir = path.join(dataDir, 'skins', 'demo')
    fs.mkdirSync(path.join(demoDir, 'actions'), { recursive: true })
    for (const name of [
      'idle.webm',
      'smile.webm',
      'wave.webm',
      'sleep-start.webm',
      'sleep-loop.webm',
      'sleep-end.webm'
    ]) {
      fs.writeFileSync(path.join(demoDir, 'actions', name), '')
    }
    fs.writeFileSync(
      path.join(demoDir, 'skin.json'),
      JSON.stringify({
        name: '演示形象',
        renderer: 'sprite',
        window: { width: 640, height: 360 },
        sprite: { file: 'actions/idle.webm' }
      })
    )
    fs.writeFileSync(
      path.join(demoDir, 'actions.json'),
      JSON.stringify({
        schemaVersion: 1,
        skinId: 'demo',
        core: {
          idle: { file: 'actions/idle.webm', loop: true },
          click: [{ id: 'smile', name: '微笑回应', file: 'actions/smile.webm' }],
          sleep: [
            { semantic: 'state.sleep', file: 'actions/sleep-loop.webm', loop: true },
            { semantic: 'state.sleep.start', file: 'actions/sleep-start.webm' },
            { semantic: 'state.sleep.end', file: 'actions/sleep-end.webm' }
          ]
        },
        customActions: [
          {
            id: 'wave',
            name: '挥手',
            file: 'actions/wave.webm',
            triggers: [
              { type: 'auto', weight: 1 },
              { type: 'festival', holiday: 'mid-autumn' }
            ]
          }
        ]
      })
    )

    const { initSkins } = await import('../app/features/skins.mjs')
    skinCtl = initSkins({
      log: () => {},
      getWin: () => null,
      behaviorCtl: {
        setAnimBusy() {},
        setCurrentSem() {},
        onSkinChanged() {
          skinChangeCount += 1
        }
      },
      bubbleCtl: { setManualAnchor() {}, resetAutoAnchor() {} },
      windowCtl: { waitPetReady: async () => {} },
      trayCtl: { buildTrayMenu() {}, scheduleTrayMenu() {} },
      petTransform: {
        setRatio() {
          ratioCalls += 1
        },
        updateSizeLimits() {},
        applyScale() {
          scaleCalls += 1
        },
        getScale: () => 1,
        beginAspectTransition() {},
        endAspectTransition() {}
      }
    })
    skinCtl.loadSkins()
  })

  afterAll(() => {
    if (oldDataDir === undefined) delete process.env.WANGJIULING_DATA_DIR
    else process.env.WANGJIULING_DATA_DIR = oldDataDir
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  it('loads built-in INTP and its data-driven click group', () => {
    const skins = skinCtl.getSkins()
    const intp = skins.find((s: any) => s.id === 'INTP')
    expect(intp).toBeTruthy()
    expect(intp.isBuiltin).toBe(true)
    expect(intp.actions.core.idle).toEqual(['state.idle'])
    expect(intp.actions.core.click).toEqual(['click.glasses', 'click.hair'])
  expect(Array.isArray(intp.actions.customActions)).toBe(true)
    expect(intp.actions.core.dragged).toEqual(['emote.dragged'])
    expect(intp.actions.core.sleep).toEqual([
      'state.sleep',
      'state.sleep.start',
      'state.sleep.end'
    ])
    expect(intp.actions.animations['state.idle'].src.startsWith('file:')).toBe(true)
  })

  it('loads a full user video skin with click variants and a custom action', () => {
    const demo = skinCtl.getSkins().find((s: any) => s.id === 'demo')
    expect(demo).toBeTruthy()
    expect(demo.isBuiltin).toBe(false)
    expect(demo.name).toBe('演示形象')
    expect(demo.actions.core.idle).toEqual(['state.idle'])
    expect(demo.actions.core.click).toEqual(['click.smile'])
    expect(demo.actions.core.sleep).toEqual([
      'state.sleep',
      'state.sleep.start',
      'state.sleep.end'
    ])
    const sleep = demo.actions.animations['state.sleep']
    expect(sleep.loop).toBe(true)
    expect(sleep.seq.map((part: any) => part.file)).toEqual([
      'actions/sleep-start.webm',
      'actions/sleep-loop.webm',
      'actions/sleep-end.webm'
    ])
    expect(sleep.seq.map((part: any) => !!part.loop)).toEqual([false, true, false])
    expect(demo.actions.animations['click.smile'].label).toBe('微笑回应')
    expect(demo.actions.customActions[0]).toMatchObject({
      id: 'wave',
      semantic: 'custom.wave',
      enabled: true
    })
    expect(demo.actions.customActions[0].autoTriggers).toHaveLength(1)
    expect(demo.actions.customActions[0].festivalTriggers).toEqual([
      { holiday: 'mid-autumn', oncePerOccurrence: true }
    ])
    expect(demo.actions.animations['custom.wave'].src.startsWith('file:')).toBe(true)
  })

  it('uses an absolute sprite URL when a user skin is selected', () => {
    fs.writeFileSync(
      path.join(dataDir, 'config.json'),
      JSON.stringify({ skin: 'demo' }),
      'utf8'
    )
    const before = skinChangeCount
    skinCtl.loadSkins()
    expect(skinCtl.getCurrentSkin().id).toBe('demo')
    expect(skinChangeCount).toBeGreaterThan(before)
    const query = skinCtl.skinQuery()
    expect(query.renderer).toBe('sprite')
    expect(query.sprite.startsWith('file:')).toBe(true)
    expect(query.sprite).toContain('demo')
  })

  it('does not resize a sprite window from its declared raw video aspect', () => {
    const ratioBefore = ratioCalls
    const scaleBefore = scaleCalls
    skinCtl.applySkinGeometry()
    expect(skinCtl.getCurrentSkin().renderer).toBe('sprite')
    expect(ratioCalls).toBe(ratioBefore)
    expect(scaleCalls).toBe(scaleBefore)
  })

  it('uses absolute file URLs for built-in sprite animations too', () => {
    fs.writeFileSync(
      path.join(dataDir, 'config.json'),
      JSON.stringify({ skin: 'INTP' }),
      'utf8'
    )
    skinCtl.loadSkins()
    expect(skinCtl.getCurrentSkin().id).toBe('INTP')
    expect(skinCtl.getCurrentSkin().actions.animations['state.idle'].src.startsWith('file:')).toBe(
      true
    )
    expect(skinCtl.skinQuery().sprite.startsWith('file:')).toBe(true)
  })
})
