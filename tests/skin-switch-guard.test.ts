import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

let dataDir = ''
let oldDataDir: string | undefined
let skinCtl: any
let calls: string[] = []

describe('skin switch guard', () => {
  beforeAll(async () => {
    oldDataDir = process.env.WANGJIULING_DATA_DIR
    dataDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'skin-switch-guard-'))
    process.env.WANGJIULING_DATA_DIR = dataDir
    const fakeWin = {
      isDestroyed: () => false,
      loadFile: async () => {
        calls.push('loadFile')
        return true
      },
      setOpacity: (value: number) => calls.push('opacity:' + value),
      webContents: {
        send: () => calls.push('send'),
        once: () => calls.push('once'),
        removeListener: () => {}
      }
    }
    const { initSkins } = await import('../app/features/skins.mjs')
    skinCtl = initSkins({
      log: () => {},
      getWin: () => fakeWin,
      behaviorCtl: {
        setAnimBusy() {},
        setCurrentSem() {},
        onSkinChanged() {}
      },
      bubbleCtl: { setManualAnchor() {}, resetAutoAnchor() {} },
      windowCtl: { waitPetReady: async () => {} },
      trayCtl: { buildTrayMenu() {}, scheduleTrayMenu() {} },
      petTransform: {
        setRatio() {},
        updateSizeLimits() {},
        applyScale() {},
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

  it('does not reload or hide the pet when switching to the current skin', () => {
    calls = []
    expect(skinCtl.getCurrentSkin().id).toBe('INTP')
    skinCtl.switchSkin('INTP')
    expect(calls).not.toContain('loadFile')
    expect(calls.some((call) => call.startsWith('opacity:'))).toBe(false)
  })
})
