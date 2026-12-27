import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEED } from '../src/knowledge/seed.js'

const { handlers, dialogMock } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  dialogMock: { showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) }
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      handlers.set(channel, fn)
    }
  },
  dialog: dialogMock
}))

const TEST_BASE = path.join(process.cwd(), '.tmp', '阶段2知识库测试')

interface FakeChat {
  getWebRuntime: () => Promise<{
    fetch: (input: { url: string }) => Promise<Record<string, unknown>>
  }>
}

function makeChat(): FakeChat {
  return {
    getWebRuntime: async () => ({
      fetch: async ({ url }) => ({
        url,
        finalUrl: url,
        statusCode: 200,
        contentType: 'text/html',
        title: 'Notepad help',
        markdown: '# Notepad help\n\nOpen File and choose Save As.',
        truncated: false
      })
    })
  }
}

describe('knowledge IPC handlers', () => {
  let dir = ''
  let ctl: { close: () => void } | null = null
  const chat = makeChat()
  const oldDataDir = process.env.WANGJIULING_DATA_DIR

  beforeAll(async () => {
    fs.mkdirSync(TEST_BASE, { recursive: true })
    dir = fs.mkdtempSync(path.join(TEST_BASE, 'kb-ipc-'))
    fs.mkdirSync(path.join(dir, 'app-catalog'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'app-catalog', 'apps.json'),
      JSON.stringify({ version: 2, apps: SEED }, null, 2)
    )
    process.env.WANGJIULING_DATA_DIR = dir
    const { initKnowledgeIpc } = await import('../app/features/knowledge-ipc.mjs')
    ctl = initKnowledgeIpc({
      dataDir: dir,
      log: () => {},
      chat,
      getConsoleWin: () => null,
      seedBasicKnowledge: false
    })
  })

  afterAll(() => {
    ctl?.close()
    if (oldDataDir === undefined) delete process.env.WANGJIULING_DATA_DIR
    else process.env.WANGJIULING_DATA_DIR = oldDataDir
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  })

  async function call(channel: string, ...args: unknown[]): Promise<any> {
    const fn = handlers.get(channel)
    if (!fn) throw new Error(`handler not registered: ${channel}`)
    return await fn({}, ...args)
  }

  it('创建文件夹后新建文档，保存即可被搜索到，不再需要验证', async () => {
    expect([...handlers.keys()]).toContain('console:knowledge:folders')
    const folder = await call('console:knowledge:folder-create', { name: '记事本' })
    expect(folder.ok, folder.error || '').toBe(true)
    expect(folder.folder.entityId).toBe('notepad')
    expect(folder.folder.aliases.map((x: string) => x.toLowerCase())).toContain('notepad')

    const created = await call('console:knowledge:create', {
      title: 'IPC 测试知识',
      folderId: folder.folder.id,
      body: '这是一条通过 IPC 保存的普通知识，包含关键词 另存 和 保存。',
      aliases: ['测试别名']
    })
    expect(created.ok).toBe(true)
    const id = created.document.id as string
    expect(created.document.folderId).toBe(folder.folder.id)
    expect(created.document.folderPath).toBe('记事本')
    const list = await call('console:knowledge:list', { query: '测试别名' })
    expect(list.ok).toBe(true)
    expect(list.items.some((x: { id: string }) => x.id === id)).toBe(true)
  })

  it('粘贴/口述/联网补充接口已移除', () => {
    const channels = [...handlers.keys()]
    expect(channels).not.toContain('console:knowledge:import-text')
    expect(channels).not.toContain('console:knowledge:oral')
    expect(channels).not.toContain('console:knowledge:research')
    expect(channels).toContain('console:knowledge:import-folder')
    expect(channels).toContain('console:knowledge:move-document')
    expect(channels).toContain('console:knowledge:rename-document')
  })

  it('网页导入保存来源和抓取内容', async () => {
    const result = await call('console:knowledge:import-web', {
      url: 'https://example.com/notepad',
      folderId: null
    })
    expect(result.ok, result.error || '').toBe(true)
    const detail = await call('console:knowledge:get', result.documentId)
    expect(detail.document.source).toBe('web')
    expect(detail.document.title).toBe('Notepad help.md')
    expect(detail.document.folderId).toBeNull()
    expect(detail.document.versions[0].originalFiles.length).toBeGreaterThan(0)
    expect(detail.document.versions[0].sourceUrl).toBe('https://example.com/notepad')
  })

  it('同一文件夹内重复添加同一链接不会生成第二篇文档', async () => {
    const folder = await call('console:knowledge:folder-create', { name: '链接去重' })
    const folderId = folder.folder.id
    const url = 'https://example.com/dedupe-link'
    const first = await call('console:knowledge:import-web', { url, folderId })
    expect(first.ok, first.error || '').toBe(true)
    const second = await call('console:knowledge:import-web', { url, folderId })
    expect(second.ok).toBe(false)
    expect(second.error).toContain('已有这个链接')
    const list = await call('console:knowledge:list', { folderId })
    expect(list.items.filter((item: { sourceUrl?: string }) => item.sourceUrl === url)).toHaveLength(1)
  })

  it('重命名文件会生成新版本并保留所属文件夹', async () => {
    const folder = await call('console:knowledge:folder-create', { name: '改名测试夹' })
    const created = await call('console:knowledge:create', {
      title: '改名前标题',
      folderId: folder.folder.id,
      body: '重命名测试正文'
    })
    const renamed = await call('console:knowledge:rename-document', created.document.id, '改名后标题')
    expect(renamed.ok, renamed.error || '').toBe(true)
    expect(renamed.document.title).toBe('改名后标题')
    expect(renamed.document.folderId).toBe(folder.folder.id)
    expect(renamed.document.versions.map((v: { version: number }) => v.version)).toEqual([2, 1])
    const same = await call('console:knowledge:rename-document', created.document.id, '改名后标题')
    expect(same.ok).toBe(true)
    expect(same.document.versions.map((v: { version: number }) => v.version)).toEqual([2, 1])
  })

  it('移动文件只改文件夹，不增加版本', async () => {
    const source = await call('console:knowledge:folder-create', { name: '移动源夹' })
    const target = await call('console:knowledge:folder-create', { name: '移动目标夹' })
    const created = await call('console:knowledge:create', {
      title: '移动测试文件',
      folderId: source.folder.id,
      body: '移动测试正文'
    })
    const moved = await call('console:knowledge:move-document', created.document.id, target.folder.id)
    expect(moved.ok, moved.error || '').toBe(true)
    expect(moved.document.folderId).toBe(target.folder.id)
    expect(moved.document.folderPath).toBe('移动目标夹')
    expect(moved.document.versions).toHaveLength(1)
    expect(moved.document.currentVersion).toBe(1)
  })

  it('选择文件夹可以递归导入支持的文件，忽略不支持的格式', async () => {
    const target = await call('console:knowledge:folder-create', { name: '文件夹导入测试' })
    const sourceDir = path.join(dir, '导入源文件夹')
    fs.mkdirSync(path.join(sourceDir, '子目录'), { recursive: true })
    fs.writeFileSync(path.join(sourceDir, '一.md'), '# 文档一\n\n第一份导入测试。', 'utf8')
    fs.writeFileSync(path.join(sourceDir, '子目录', '二.md'), '# 文档二\n\n第二份导入测试。', 'utf8')
    fs.writeFileSync(path.join(sourceDir, '忽略.png'), 'not supported', 'utf8')
    ;(dialogMock.showOpenDialog as any).mockResolvedValueOnce({
      canceled: false,
      filePaths: [sourceDir]
    })
    const imported = await call('console:knowledge:import-folder', { folderId: target.folder.id })
    expect(imported.ok, imported.error || '').toBe(true)
    expect(imported.canceled).toBe(false)
    expect(imported.imported).toBe(2)
    expect(imported.results).toHaveLength(2)
    expect(imported.skipped).toBeGreaterThanOrEqual(1)
    for (const row of imported.results) {
      expect(row.ok).toBe(true)
      const detail = await call('console:knowledge:get', row.documentId)
      expect(detail.document.folderId).toBe(target.folder.id)
    }
  })

  it('取消选择文件夹时不导入', async () => {
    ;(dialogMock.showOpenDialog as any).mockResolvedValueOnce({ canceled: true, filePaths: [] })
    const result = await call('console:knowledge:import-folder', {})
    expect(result.ok).toBe(true)
    expect(result.canceled).toBe(true)
  })

  it('文件夹可以改名和递归删除', async () => {
    const created = await call('console:knowledge:folder-create', { name: '待删除文件夹' })
    expect(created.ok).toBe(true)
    const renamed = await call('console:knowledge:folder-update', created.folder.id, {
      name: '改名后的文件夹'
    })
    expect(renamed.ok).toBe(true)
    expect(renamed.folder.name).toBe('改名后的文件夹')
    const deleted = await call('console:knowledge:folder-delete', created.folder.id, {
      recursive: true
    })
    expect(deleted.ok).toBe(true)
    expect(deleted.deletedFolders).toBe(1)
  })

  it('文件夹重名时可以经 IPC 确认合并', async () => {
    const target = await call('console:knowledge:folder-create', { name: 'IPC 合并目标' })
    const source = await call('console:knowledge:folder-create', { name: 'IPC 合并来源' })
    expect(target.ok, target.error || '').toBe(true)
    expect(source.ok, source.error || '').toBe(true)
    const denied = await call('console:knowledge:folder-update', source.folder.id, {
      name: target.folder.name
    })
    expect(denied.ok).toBe(false)
    expect(denied.error).toContain('同名文件夹')
    const merged = await call('console:knowledge:folder-update', source.folder.id, {
      name: target.folder.name,
      merge: true
    })
    expect(merged.ok, merged.error || '').toBe(true)
    expect(merged.folder.id).toBe(target.folder.id)
    const folders = await call('console:knowledge:folders')
    expect(folders.folders.some((folder: { id: string }) => folder.id === source.folder.id)).toBe(
      false
    )
  })

  it('同名导入可先查冲突并按确认覆盖', async () => {
    const file = path.join(dir, 'IPC 同名文件.md')
    fs.writeFileSync(file, '---\ntitle: IPC 同名导入\n---\n\n覆盖前内容甲甲甲\n', 'utf8')
    const first = await call('console:knowledge:import-files', { paths: [file], folderId: null })
    expect(first.ok, first.error || '').toBe(true)
    expect(first.results[0].ok).toBe(true)
    const docId = first.results[0].documentId as string

    const checked = await call('console:knowledge:import-conflicts', {
      paths: [file],
      folderId: null
    })
    expect(checked.ok, checked.error || '').toBe(true)
    expect(checked.conflicts).toHaveLength(1)
    expect(checked.conflicts[0].documentId).toBe(docId)

    fs.writeFileSync(file, '---\ntitle: IPC 覆盖后\n---\n\n覆盖后内容乙乙乙\n', 'utf8')
    const overwritten = await call('console:knowledge:import-files', {
      paths: [file],
      folderId: null,
      overwriteIds: { [file]: docId }
    })
    expect(overwritten.ok, overwritten.error || '').toBe(true)
    expect(overwritten.results[0].documentId).toBe(docId)
    const detail = await call('console:knowledge:get', docId)
    expect(detail.document.versions).toHaveLength(2)
    expect(detail.document.versions[0].body).toContain('覆盖后内容乙乙乙')
  })

  it('知识库页搜索走共享检索，按文件夹别名带出子树文档', async () => {
    const folder = await call('console:knowledge:folder-create', { name: '英雄联盟' })
    expect(folder.ok, folder.error || '').toBe(true)
    const created = await call('console:knowledge:create', {
      title: 'IPC 文件夹搜索文档',
      folderId: folder.folder.id,
      body: '正文没有出现搜索词。'
    })
    expect(created.ok, created.error || '').toBe(true)
    const found = await call('console:knowledge:list', { query: 'LOL' })
    expect(found.ok, found.error || '').toBe(true)
    expect(found.folders.some((item: any) => item.id === folder.folder.id)).toBe(true)
    expect(found.items.some((item: any) => item.id === created.document.id)).toBe(true)
  })

  it('控制台搜索会过滤只有低相关向量命中的文档', async () => {
    const svc = (ctl as any)?.getService()
    expect(svc).toBeTruthy()
    const query = 'zz999xyz'
    // 所有文档与查询的向量余弦都是 0.7（分数 7）：单独看向量够低门槛，但不满足强证据阈值 8。
    svc.setEmbeddingProvider({
      modelKey: 'test:noise-filter',
      maxBatchSize: 16,
      embed: async (texts: string[]) =>
        texts.map((text) =>
          String(text).includes(query) ? [1, 0] : [0.7, Math.sqrt(1 - 0.7 * 0.7)]
        )
    })
    await svc.waitForEmbeddings()
    const found = await call('console:knowledge:list', { query })
    expect(found.ok, found.error || '').toBe(true)
    expect(found.items).toEqual([])
    expect(found.folders || []).toEqual([])
  })
})
