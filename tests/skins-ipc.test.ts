import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  dialogs: [] as Array<{ canceled: boolean; filePaths?: string[] }>,
  generateActionLines: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: any[]) => any) =>
      mock.handlers.set(channel, handler)
  },
  dialog: {
    showOpenDialog: vi.fn(async () => mock.dialogs.shift() || { canceled: true, filePaths: [] })
  }
}))

let dataDir = ''
let oldDataDir: string | undefined
let skinsCtl: any
let sourceVideo = ''
const thumbnailDataUrl =
  'data:image/png;base64,' +
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64')

describe('skin management IPC', () => {
  beforeAll(async () => {
    oldDataDir = process.env.WANGJIULING_DATA_DIR
    dataDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'skins-ipc-'))
    process.env.WANGJIULING_DATA_DIR = dataDir
    sourceVideo = path.join(
      process.cwd(),
      'skins',
      'INTP',
      'webm',
      '点击回应-推眼镜浅笑.webm'
    )
    const { initSkins } = await import('../app/features/skins.mjs')
    const { initSkinIpc } = await import('../app/features/skins-ipc.mjs')
    skinsCtl = initSkins({
      log: () => {},
      getWin: () => null,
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
    initSkinIpc({
      skinsCtl,
      consoleCtl: {
        broadcastConsoleState() {},
        getConsoleWin: () => null
      },
      log: () => {},
      generateActionLines: mock.generateActionLines
    })
    skinsCtl.loadSkins()
  })

  afterAll(() => {
    delete process.env.WANGJIULING_PACKAGED
    if (oldDataDir === undefined) delete process.env.WANGJIULING_DATA_DIR
    else process.env.WANGJIULING_DATA_DIR = oldDataDir
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  function manage(payload: any) {
    const handler = mock.handlers.get('console:skins:manage')
    if (!handler) throw new Error('manage handler missing')
    return handler(null, payload)
  }

  function writeConfig(skin: string) {
    fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ skin }), 'utf8')
    skinsCtl.loadSkins()
  }

  async function createAndSwitch(name: string, thumbnail = '') {
    const created = await manage({
      op: 'create',
      name,
      filePath: sourceVideo,
      width: 320,
      height: 180,
      ...(thumbnail ? { thumbnailDataUrl: thumbnail } : {})
    })
    expect(created.ok).toBe(true)
    expect(created.id).toBeTruthy()
    writeConfig(created.id)
    expect(skinsCtl.getCurrentSkin().id).toBe(created.id)
    return created.id as string
  }

  it('creates a user video skin and returns its detail', async () => {
    const id = await createAndSwitch('测试形象', thumbnailDataUrl)
    const handler = mock.handlers.get('console:skins:detail')
    const result = await handler?.(null)
    expect(result.ok).toBe(true)
    expect(result.skin).toMatchObject({
      id,
      name: '测试形象',
      isBuiltin: false,
      editable: true,
      canDelete: true
    })
    expect(result.core.idle[0]).toMatchObject({ semantic: 'state.idle', loop: true })
    expect(result.core.idle[0].label).toBe('点击回应-推眼镜浅笑')
    expect(result.customActions).toEqual([])
    expect(result.skin.thumbnailSrc).toMatch(/thumbnail\.png$/)
    expect(fs.existsSync(path.join(dataDir, 'skins', id, 'actions.json'))).toBe(true)
    expect(fs.existsSync(path.join(dataDir, 'skins', id, 'thumbnail.png'))).toBe(true)
  })

  it('refreshes the thumbnail when the idle video is replaced', async () => {
    const id = await createAndSwitch('缩略图测试', thumbnailDataUrl)
    const changed = await manage({
      op: 'set-fixed',
      skinId: id,
      group: 'idle',
      filePath: sourceVideo,
      thumbnailDataUrl
    })
    expect(changed.ok).toBe(true)
    const file = path.join(dataDir, 'skins', id, 'thumbnail.png')
    expect(fs.readFileSync(file).subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    )
  })

  it('renames a skin and persists its display name', async () => {
    const id = await createAndSwitch('旧名字')
    const renamed = await manage({
      op: 'rename-skin',
      skinId: id,
      name: '新名字'
    })
    expect(renamed.ok).toBe(true)
    expect(renamed.detail.skin.name).toBe('新名字')
    expect(skinsCtl.getSkins().find((skin: any) => skin.id === id)?.name).toBe('新名字')
    const skinJson = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'skins', id, 'skin.json'), 'utf8')
    )
    expect(skinJson.name).toBe('新名字')
  })

  it('does not rename the built-in default skin', async () => {
    writeConfig('INTP')
    const renamed = await manage({
      op: 'rename-skin',
      skinId: 'INTP',
      name: '不应改名'
    })
    expect(renamed.ok).toBe(false)
    expect(String(renamed.error)).toMatch(/默认形象/)
    expect(skinsCtl.getSkins().find((skin: any) => skin.id === 'INTP')?.name).not.toBe('不应改名')
  })

  it('does not delete the built-in default skin', async () => {
    const removed = await manage({
      op: 'delete-skin',
      skinId: 'INTP'
    })
    expect(removed.ok).toBe(false)
    expect(String(removed.error)).toMatch(/默认形象/)
    expect(skinsCtl.getSkins().some((skin: any) => skin.id === 'INTP')).toBe(true)
  })

  it('can lazily save a thumbnail for an editable skin that is missing one', async () => {
    const id = await createAndSwitch('补缩略图测试', '')
    const saved = await manage({
      op: 'save-thumbnail',
      skinId: id,
      thumbnailDataUrl
    })
    expect(saved.ok).toBe(true)
    expect(saved.detail.skin.thumbnailSrc).toMatch(/thumbnail\.png$/)
    expect(fs.existsSync(path.join(dataDir, 'skins', id, 'thumbnail.png'))).toBe(true)
  })

  it('returns and edits another skin without switching the current skin', async () => {
    const id = await createAndSwitch('非当前形象')
    writeConfig('INTP')
    const detailHandler = mock.handlers.get('console:skins:detail')
    const detail = await detailHandler?.(null, id)
    expect(detail.ok).toBe(true)
    expect(detail.skin.id).toBe(id)

    const edited = await manage({
      op: 'add-click',
      skinId: id,
      filePath: sourceVideo,
      name: '非当前点击'
    })
    expect(edited.ok).toBe(true)
    expect(edited.detail.skin.id).toBe(id)
    expect(edited.detail.core.click).toHaveLength(1)
    expect(skinsCtl.getCurrentSkin().id).toBe('INTP')
  })

  it('adds click variants and custom actions, edits triggers and removes an action', async () => {
    const id = await createAndSwitch('动作测试')
    const click = await manage({
      op: 'add-click',
      skinId: id,
      filePath: sourceVideo,
      name: '推眼镜'
    })
    expect(click.ok).toBe(true)
    expect(click.detail.skin.id).toBe(id)
    expect(click.detail.core.click).toHaveLength(1)
    expect(click.detail.core.click[0].semantic).toMatch(/^click\./)
    expect(click.detail.core.click[0].label).toBe('推眼镜')

    const added = await manage({
      op: 'add-custom',
      skinId: id,
      filePath: sourceVideo,
      name: '挥手',
      triggers: [
        { type: 'auto', weight: 1.5, minEnergy: 10, moodBias: 0.2, social: false },
        { type: 'festival', holiday: 'mid-autumn' }
      ]
    })
    expect(added.ok).toBe(true)
    const firstAction = added.detail.customActions[0]
    const customFile = path.join(dataDir, 'skins', id, firstAction.file)
    expect(fs.existsSync(customFile)).toBe(true)
    expect(firstAction).toMatchObject({
      semantic: expect.stringMatching(/^custom\./),
      name: '挥手',
      enabled: true
    })
    expect(firstAction.triggers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'auto', weight: 1.5, minEnergy: 10 }),
        expect.objectContaining({ type: 'festival', holiday: 'mid-autumn' })
      ])
    )

    const edited = await manage({
      op: 'update',
      skinId: id,
      semantic: firstAction.semantic,
      patch: {
        name: '挥手2',
        enabled: false,
        triggers: [{ type: 'festival', holiday: 'spring-festival' }]
      }
    })
    expect(edited.ok).toBe(true)
    expect(edited.detail.customActions[0]).toMatchObject({
      name: '挥手2',
      enabled: false,
      triggers: [expect.objectContaining({ type: 'festival', holiday: 'spring-festival' })]
    })

    const removed = await manage({
      op: 'remove',
      skinId: id,
      semantic: firstAction.semantic
    })
    expect(removed.ok).toBe(true)
    expect(removed.detail.customActions).toHaveLength(0)
    expect(fs.existsSync(customFile)).toBe(false)

    const clickFile = path.join(dataDir, 'skins', id, click.detail.core.click[0].file)
    expect(fs.existsSync(clickFile)).toBe(true)
    const removedClick = await manage({
      op: 'remove',
      skinId: id,
      semantic: click.detail.core.click[0].semantic
    })
    expect(removedClick.ok).toBe(true)
    expect(removedClick.detail.core.click).toHaveLength(0)
    expect(fs.existsSync(clickFile)).toBe(false)
  })

  it('adds multiple click and daily action videos in one operation', async () => {
    const id = await createAndSwitch('批量动作测试')
    const clicks = await manage({
      op: 'add-click',
      skinId: id,
      files: [
        { filePath: sourceVideo, name: '微笑' },
        { filePath: sourceVideo, name: '挥手' }
      ]
    })
    expect(clicks.ok).toBe(true)
    expect(clicks.detail.core.click.map((entry: any) => entry.label)).toEqual(['微笑', '挥手'])

    const custom = await manage({
      op: 'add-custom',
      skinId: id,
      files: [
        { filePath: sourceVideo, name: '日常一' },
        { filePath: sourceVideo, name: '日常二' }
      ],
      triggers: [{ type: 'auto', weight: 1, minEnergy: 20, moodBias: 0, social: false }]
    })
    expect(custom.ok).toBe(true)
    expect(custom.detail.customActions.map((entry: any) => entry.name)).toEqual([
      '日常一',
      '日常二'
    ])
  })

  it('generates action lines into a new file and replaces the old lines', async () => {
    const id = await createAndSwitch('台词测试形象')
    await manage({
      op: 'add-custom',
      skinId: id,
      filePath: sourceVideo,
      name: '吃月饼',
      triggers: [{ type: 'festival', holiday: 'mid-autumn' }]
    })
    await manage({
      op: 'add-custom',
      skinId: id,
      filePath: sourceVideo,
      name: '跳舞',
      triggers: [{ type: 'auto', weight: 1, minEnergy: 20, moodBias: 0, social: false }]
    })
    const detail = await mock.handlers.get('console:skins:detail')(null, id)
    const [moon, dance] = detail.customActions
    const generate = mock.handlers.get('console:skins:generate-action-lines')
    expect(generate).toBeTypeOf('function')

    mock.generateActionLines.mockResolvedValueOnce({
      ok: true,
      lines: { [moon.semantic]: ['吃月饼啦'], [dance.semantic]: ['跳起来'] },
      generated: 2,
      total: 2
    })
    const first = await generate(null, id)
    expect(first.ok).toBe(true)
    const statusHandler = mock.handlers.get('console:skins:action-lines-status')
    expect(statusHandler).toBeTypeOf('function')
    const firstStatus = await statusHandler(null)
    expect(firstStatus.jobs.find((job: any) => job.skinId === id)).toMatchObject({
      running: false,
      ok: true,
      total: 2,
      generated: 2,
      seen: false
    })
    const ackHandler = mock.handlers.get('console:skins:action-lines-ack')
    expect(ackHandler).toBeTypeOf('function')
    await ackHandler(null, id)
    const ackedStatus = await statusHandler(null)
    expect(ackedStatus.jobs.find((job: any) => job.skinId === id).seen).toBe(true)
    const firstFile = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'skins', id, 'action-lines.json'), 'utf8')
    )
    expect(firstFile.lines[moon.semantic]).toEqual(['吃月饼啦'])
    expect(firstFile.lines[dance.semantic]).toEqual(['跳起来'])
    expect(skinsCtl.getCurrentSkin().actionLines[moon.semantic]).toEqual(['吃月饼啦'])

    mock.generateActionLines.mockResolvedValueOnce({
      ok: true,
      lines: { [dance.semantic]: ['换个舞步'] },
      generated: 1,
      total: 2
    })
    const second = await generate(null, id)
    expect(second.ok).toBe(true)
    const secondFile = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'skins', id, 'action-lines.json'), 'utf8')
    )
    expect(secondFile.lines[moon.semantic]).toBeUndefined()
    expect(secondFile.lines[dance.semantic]).toEqual(['换个舞步'])
  })

  it('also generates lines for fixed click, drag and sleep actions', async () => {
    const id = await createAndSwitch('固定动作台词测试')
    await manage({
      op: 'add-click',
      skinId: id,
      filePath: sourceVideo,
      name: '点击微笑'
    })
    await manage({ op: 'set-fixed', skinId: id, group: 'dragged', filePath: sourceVideo })
    await manage({ op: 'set-fixed', skinId: id, group: 'sleep', filePath: sourceVideo })
    const detail = await mock.handlers.get('console:skins:detail')(null, id)
    const clickSemantic = detail.core.click[0].semantic
    mock.generateActionLines.mockClear()
    mock.generateActionLines.mockResolvedValueOnce({
      ok: true,
      lines: {
        [clickSemantic]: ['点我干嘛'],
        'emote.dragged': ['别拎我'],
        'state.sleep': ['困了']
      },
      generated: 3,
      total: 3
    })
    const result = await mock.handlers.get('console:skins:generate-action-lines')(null, id)
    expect(result.ok).toBe(true)
    const [passed] = mock.generateActionLines.mock.calls[0]
    const bySemantic = new Map(passed.map((action: any) => [action.semantic, action]))
    expect(bySemantic.get(clickSemantic)).toMatchObject({ pools: ['click'] })
    expect(bySemantic.get('emote.dragged')).toMatchObject({ pools: ['drag'] })
    expect(bySemantic.get('state.sleep')).toMatchObject({ pools: ['sleep'] })
  })

  it('defaults uploaded action titles to the source video name', async () => {
    const id = await createAndSwitch('标题测试')
    const fixed = await manage({
      op: 'set-fixed',
      skinId: id,
      group: 'mutter',
      filePath: sourceVideo
    })
    expect(fixed.ok).toBe(true)
    expect(fixed.detail.core.mutter[0].label).toBe('点击回应-推眼镜浅笑')

    const click = await manage({
      op: 'add-click',
      skinId: id,
      filePath: sourceVideo
    })
    expect(click.ok).toBe(true)
    expect(click.detail.core.click[0].label).toBe('点击回应-推眼镜浅笑')

    const custom = await manage({
      op: 'add-custom',
      skinId: id,
      filePath: sourceVideo,
      triggers: [{ type: 'festival', holiday: 'mid-autumn' }]
    })
    expect(custom.ok).toBe(true)
    expect(custom.detail.customActions[0].name).toBe('点击回应-推眼镜浅笑')
  })

  it('stores fixed sleep clips as start, loop, and end slots', async () => {
    const id = await createAndSwitch('睡眠测试')
    const start = await manage({
      op: 'set-sleep-clip',
      skinId: id,
      part: 'start',
      filePath: sourceVideo
    })
    expect(start.ok).toBe(true)
    expect(start.detail.core.sleep).toEqual([
      expect.objectContaining({ semantic: 'state.sleep.start', loop: false })
    ])

    const loop = await manage({
      op: 'set-sleep-clip',
      skinId: id,
      part: 'loop',
      filePath: sourceVideo
    })
    expect(loop.ok).toBe(true)
    expect(loop.detail.core.sleep.map((entry: any) => entry.semantic)).toEqual([
      'state.sleep',
      'state.sleep.start'
    ])
    expect(loop.detail.core.sleep[0]).toMatchObject({
      semantic: 'state.sleep',
      loop: true,
      label: '点击回应-推眼镜浅笑'
    })

    const end = await manage({
      op: 'set-sleep-clip',
      skinId: id,
      part: 'end',
      filePath: sourceVideo
    })
    expect(end.ok).toBe(true)
    expect(end.detail.core.sleep.map((entry: any) => entry.semantic)).toEqual([
      'state.sleep',
      'state.sleep.start',
      'state.sleep.end'
    ])
  })

  it('uses the sleeping loop segment as the sleep tile preview', async () => {
    writeConfig('INTP')
    const handler = mock.handlers.get('console:skins:detail')
    const detail = await handler?.(null, 'INTP')
    const sleep = detail.core.sleep.find((entry: any) => entry.semantic === 'state.sleep')
    expect(sleep.seq.map((part: any) => part.file)).toEqual([
      'webm/睡觉-开始.webm',
      'webm/睡觉-循环.webm',
      'webm/睡觉-起来.webm'
    ])
    expect(decodeURIComponent(sleep.previewSrc)).toMatch(/睡觉-循环\.webm$/)
  })

  it('adds a dragged action and saves its timeline', async () => {
    const id = await createAndSwitch('拖拽测试')
    const setDragged = await manage({
      op: 'set-fixed',
      skinId: id,
      group: 'dragged',
      filePath: sourceVideo
    })
    expect(setDragged.ok).toBe(true)
    expect(setDragged.detail.core.dragged).toHaveLength(1)
    const semantic = setDragged.detail.core.dragged[0].semantic
    expect(semantic).toBe('emote.dragged')

    const bad = await manage({
      op: 'update',
      skinId: id,
      semantic,
      patch: { holdStart: 3, holdEnd: 2, fallStart: 1 }
    })
    expect(bad.ok).toBe(false)

    const saved = await manage({
      op: 'update',
      skinId: id,
      semantic,
      patch: { holdStart: 1, holdEnd: 5, fallStart: 6 }
    })
    expect(saved.ok).toBe(true)
    expect(saved.detail.core.dragged[0]).toMatchObject({
      holdStart: 1,
      holdEnd: 5,
      fallStart: 6
    })
  })

  it('deletes a user skin when allowed', async () => {
    const id = await createAndSwitch('待删除形象')
    const removed = await manage({ op: 'delete-skin', skinId: id })
    expect(removed.ok).toBe(true)
    expect(fs.existsSync(path.join(dataDir, 'skins', id))).toBe(false)
    expect(skinsCtl.getCurrentSkin().id).toBe('INTP')
  })

  it('protects the built-in skin in packaged builds at the main process', async () => {
    writeConfig('INTP')
    process.env.WANGJIULING_PACKAGED = '1'
    const actionsPath = path.join(process.cwd(), 'skins', 'INTP', 'actions.json')
    const before = fs.existsSync(actionsPath) ? fs.readFileSync(actionsPath, 'utf8') : null
    try {
      const result = await manage({
        op: 'add-click',
        skinId: 'INTP',
        filePath: sourceVideo,
        name: '不应写入'
      })
      expect(result.ok).toBe(false)
      expect(String(result.error)).toMatch(/默认形象/)
      const renamed = await manage({
        op: 'rename-skin',
        skinId: 'INTP',
        name: '不应改名'
      })
      expect(renamed.ok).toBe(false)
      expect(String(renamed.error)).toMatch(/默认形象/)
      const after = fs.existsSync(actionsPath) ? fs.readFileSync(actionsPath, 'utf8') : null
      expect(after).toBe(before)
    } finally {
      delete process.env.WANGJIULING_PACKAGED
    }
  })

  it('validates picked videos before enabling upload', async () => {
    const handler = mock.handlers.get('console:skins:pick-video')
    mock.dialogs.push({ canceled: false, filePaths: [sourceVideo] })
    const ok = await handler?.(null)
    expect(ok.ok).toBe(true)
    expect(ok.duration).toBeGreaterThan(1)
    expect(String(ok.path)).toBe(sourceVideo)

    mock.dialogs.push({
      canceled: false,
      filePaths: [path.join(process.cwd(), 'package.json')]
    })
    const bad = await handler?.(null)
    expect(bad.ok).toBe(false)
    expect(String(bad.error)).toMatch(/WebM/)
  })
})
