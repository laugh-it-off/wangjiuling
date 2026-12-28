// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const { apiMock, state, resetState, resetSeq, triggerBack } = vi.hoisted(() => {
  const now = '2026-12-20T00:00:00.000Z'
  const initialFolders: any[] = [
    {
      id: 'f-basic',
      name: '基础知识',
      parentId: null,
      aliases: [],
      entityId: null,
      isSystem: true,
      path: '基础知识',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'f-lol',
      name: '英雄联盟',
      parentId: null,
      aliases: ['英雄联盟', 'LOL', 'League of Legends'],
      entityId: 'lol',
      entityName: '英雄联盟',
      isSystem: false,
      path: '英雄联盟',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'f-settings',
      name: '设置',
      parentId: 'f-lol',
      aliases: [],
      entityId: null,
      isSystem: false,
      path: '英雄联盟 / 设置',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'f-temp',
      name: '临时文件夹',
      parentId: null,
      aliases: [],
      entityId: null,
      isSystem: false,
      path: '临时文件夹',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'f-dest',
      name: '移动合并目的地',
      parentId: null,
      aliases: [],
      entityId: null,
      isSystem: false,
      path: '移动合并目的地',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'f-dest-dup',
      name: '同名移动目录',
      parentId: 'f-dest',
      aliases: [],
      entityId: null,
      isSystem: false,
      path: '移动合并目的地 / 同名移动目录',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'f-src-dup',
      name: '同名移动目录',
      parentId: null,
      aliases: [],
      entityId: null,
      isSystem: false,
      path: '同名移动目录',
      createdAt: now,
      updatedAt: now
    }
  ]
  const initialDocs: any[] = [
    {
      id: 'kb-root',
      title: '根目录文档.txt',
      folderId: null,
      folderPath: '',
      source: 'manual',
      aliases: [],
      tags: [],
      createdAt: now,
      updatedAt: now,
      index: { status: 'ready', stage: 'fts', attempts: 0 }
    },
    {
      id: 'kb-doc-1',
      title: '操作手册.md',
      folderId: 'f-lol',
      folderPath: '英雄联盟',
      source: 'manual',
      aliases: [],
      tags: [],
      createdAt: now,
      updatedAt: now,
      index: { status: 'ready', stage: 'fts', attempts: 0 }
    },
    {
      id: 'kb-word',
      title: '说明.docx',
      folderId: null,
      folderPath: '',
      source: 'import',
      aliases: [],
      tags: [],
      createdAt: now,
      updatedAt: now,
      index: { status: 'ready', stage: 'fts', attempts: 0 }
    }
  ]
  const state = { folders: [] as typeof initialFolders, docs: [] as typeof initialDocs }
  const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value))
  const resetState = () => {
    state.folders = clone(initialFolders)
    state.docs = clone(initialDocs)
  }
  const seq = { folder: 0 }
  const backListeners = new Set<() => void>()

  function folderPath(parentId: string | null, name: string): string {
    if (!parentId) return name
    const parent = state.folders.find((folder) => folder.id === parentId)
    return parent ? `${parent.path} / ${name}` : name
  }

  const apiMock = {
    kbFolders: vi.fn(async () => ({ ok: true, folders: clone(state.folders) })),
    kbFolderCreate: vi.fn(async (payload: { name: string; parentId?: string | null }) => {
      const folder = {
        id: `f-new-${++seq.folder}`,
        name: payload.name,
        parentId: payload.parentId || null,
        aliases: [],
        entityId: null,
        isSystem: false,
        path: folderPath(payload.parentId || null, payload.name),
        createdAt: now,
        updatedAt: now
      }
      state.folders.push(folder)
      return { ok: true, folder: clone(folder) }
    }),
    kbFolderUpdate: vi.fn(
      async (
        id: string,
        payload: { name?: string; parentId?: string | null; merge?: boolean }
      ) => {
        const folder = state.folders.find((item) => item.id === id)
        if (!folder) return { ok: false, error: '没有这个文件夹' }
        if (payload.name !== undefined) folder.name = payload.name
        if (payload.parentId !== undefined) folder.parentId = payload.parentId || null
        folder.path = folderPath(folder.parentId, folder.name)
        return { ok: true, folder: clone(folder) }
      }
    ),
    kbFolderDelete: vi.fn(async () => ({ ok: true, deletedDocuments: 0, deletedFolders: 1 })),
    kbList: vi.fn(async (filters?: { query?: string }) => {
      const q = String(filters?.query || '').trim().toLowerCase()
      if (!q) return { ok: true, items: clone(state.docs), folders: [] }
      const matchedFolders = state.folders.filter((folder) =>
        [folder.name, folder.path, ...(folder.aliases || [])].join(' ').toLowerCase().includes(q)
      )
      const matchedIds = new Set(matchedFolders.map((folder) => folder.id))
      const inMatchedFolder = (doc: any) => {
        let id = doc.folderId
        const seen = new Set<string>()
        while (id && !seen.has(id)) {
          if (matchedIds.has(id)) return true
          seen.add(id)
          id = state.folders.find((folder) => folder.id === id)?.parentId || null
        }
        return false
      }
      const byId = new Map<string, any>()
      for (const doc of state.docs) {
        if (inMatchedFolder(doc) || doc.title.toLowerCase().includes(q)) byId.set(doc.id, doc)
      }
      return { ok: true, items: clone([...byId.values()]), folders: clone(matchedFolders) }
    }),
    kbGet: vi.fn(async (id: string) => {
      const doc = state.docs.find((item) => item.id === id)
      if (!doc) return { ok: false, error: '找不到' }
      return {
        ok: true,
        document: {
          ...clone(doc),
          versions: [
            {
              version: 1,
              current: true,
              slug: doc.title,
              title: doc.title,
              aliases: [],
              tags: [],
              source: 'manual',
              body: '这是测试正文',
              createdAt: now,
              updatedAt: now,
              parseStatus: 'ok',
              index: { status: 'ready', stage: 'fts', attempts: 0 },
              originalFiles: []
            }
          ]
        }
      }
    }),
    kbCreate: vi.fn(
      async (payload: {
        title?: string
        folderId?: string | null
        aliases?: string[]
        body?: string
      }) => {
        const folder = state.folders.find((item) => item.id === payload.folderId)
        const title = payload.title || '未命名'
        const doc = {
          id: 'kb-new-1',
          title,
          folderId: payload.folderId || null,
          folderPath: folder?.path || '',
          source: 'manual',
          aliases: payload.aliases || [],
          tags: [],
          createdAt: now,
          updatedAt: now,
          index: { status: 'ready', stage: 'fts', attempts: 0 }
        }
        state.docs.push(doc)
        return {
          ok: true,
          document: {
            ...clone(doc),
            versions: [
              {
                version: 1,
                current: true,
                slug: title,
                title,
                aliases: [],
                tags: [],
                source: 'manual',
                body: payload.body || '',
                createdAt: now,
                updatedAt: now,
                parseStatus: 'ok',
                index: { status: 'ready', stage: 'fts', attempts: 0 },
                originalFiles: []
              }
            ]
          }
        }
      }
    ),
    kbUpdate: vi.fn(async (id: string, payload: Record<string, unknown>) => {
      const doc = state.docs.find((item) => item.id === id)
      if (!doc) return { ok: false, error: '找不到' }
      if (typeof payload.title === 'string') doc.title = payload.title
      if (Array.isArray(payload.aliases)) doc.aliases = payload.aliases
      return { ok: true }
    }),
    kbRenameDocument: vi.fn(async (id: string, title: string) => {
      const doc = state.docs.find((item) => item.id === id)
      if (!doc) return { ok: false, error: '找不到' }
      doc.title = title
      return { ok: true }
    }),
    kbMoveDocument: vi.fn(async (id: string, folderId: string | null) => {
      const doc = state.docs.find((item) => item.id === id)
      if (!doc) return { ok: false, error: '找不到' }
      doc.folderId = folderId
      const folder = state.folders.find((item) => item.id === folderId)
      doc.folderPath = folder?.path || ''
      return { ok: true }
    }),
    kbDelete: vi.fn(async () => ({ ok: false, error: 'not used' })),
    kbPickFiles: vi.fn(async () => ({ ok: true, canceled: true, paths: [] as string[] })),
    kbPathsFromFiles: vi.fn((): string[] => []),
    kbImportConflicts: vi.fn(async () => ({ ok: true, conflicts: [] as any[] })),
    kbImportFiles: vi.fn(async () => ({ ok: true, results: [] as any[] })),
    kbImportFolder: vi.fn(async () => ({ ok: true, canceled: true })),
    kbImportWeb: vi.fn(async () => ({ ok: false, error: 'not used' })),
    kbRetryIndex: vi.fn(async () => ({ ok: false, error: 'not used' })),
    onBack: vi.fn((cb: () => void) => {
      backListeners.add(cb)
      return () => backListeners.delete(cb)
    })
  }

  return {
    apiMock,
    state,
    resetState,
    triggerBack: () => {
      for (const cb of [...backListeners]) cb()
    },
    resetSeq: () => {
      seq.folder = 0
    }
  }
})

vi.mock('../../../console/src/api', () => ({ api: apiMock }))

import Knowledge from '../../../console/src/pages/Knowledge'

beforeEach(() => {
  resetState()
  resetSeq()
  vi.clearAllMocks()
})

afterEach(cleanup)

describe('Knowledge page', () => {
  it('shows the file tree, folder aliases, and edits a Markdown file by double click', async () => {
    render(createElement(Knowledge, { active: true }))
    expect(await screen.findByText('英雄联盟')).toBeTruthy()
    expect(screen.getByText(/LOL · League of Legends/)).toBeTruthy()
    expect(screen.getByText('根目录文档.txt')).toBeTruthy()

    fireEvent.change(screen.getByPlaceholderText('搜索文档'), { target: { value: 'LOL' } })
    expect(await screen.findByText('操作手册.md')).toBeTruthy()
    await waitFor(() => expect(apiMock.kbList).toHaveBeenCalledWith({ query: 'LOL' }))

    fireEvent.click(screen.getByText('操作手册.md'))
    expect(apiMock.kbGet).not.toHaveBeenCalled()
    fireEvent.doubleClick(screen.getByText('操作手册.md'))
    await waitFor(() => expect(apiMock.kbGet).toHaveBeenCalledWith('kb-doc-1'))
    expect(await screen.findByRole('heading', { name: '编辑文档' })).toBeTruthy()
    expect(screen.getByDisplayValue('这是测试正文')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.change(screen.getByDisplayValue('这是测试正文'), { target: { value: '修改后的正文' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(apiMock.kbUpdate).toHaveBeenCalledWith(
        'kb-doc-1',
        expect.objectContaining({ title: '操作手册.md', body: '修改后的正文' })
      )
    )
    expect(await screen.findByRole('heading', { name: '知识库' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '查看文档' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens non-text files read-only on double click', async () => {
    const { container } = render(createElement(Knowledge, { active: true }))
    await screen.findByText('说明.docx')
    fireEvent.doubleClick(screen.getByText('说明.docx'))
    await waitFor(() => expect(apiMock.kbGet).toHaveBeenCalledWith('kb-word'))
    expect(await screen.findByRole('heading', { name: '查看文档' })).toBeTruthy()
    expect(screen.getByText(/只读文件/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '编辑' })).toBeNull()
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
    expect(screen.queryByRole('button', { name: '返回列表' })).toBeNull()
    expect(container.querySelector('textarea')).toBeNull()
  })

  it('does not offer a View action in the file context menu', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('说明.docx')
    fireEvent.contextMenu(screen.getByText('说明.docx'))
    expect(screen.queryByRole('menuitem', { name: '查看' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: '重命名' })).toBeTruthy()
  })

  it('returns to the list with the mouse back button', async () => {
    const { container } = render(createElement(Knowledge, { active: true }))
    await screen.findByText('说明.docx')
    fireEvent.doubleClick(screen.getByText('说明.docx'))
    await screen.findByRole('heading', { name: '查看文档' })
    fireEvent.mouseUp(window, { button: 3 })
    await waitFor(() => expect(screen.queryByRole('heading', { name: '查看文档' })).toBeNull())
    expect(screen.getByRole('heading', { name: '知识库' })).toBeTruthy()
    expect(container.querySelector('.kbf-file-panel')).toBeNull()
  })

  it('returns to the list when Electron reports the mouse back command', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('说明.docx')
    fireEvent.doubleClick(screen.getByText('说明.docx'))
    await screen.findByRole('heading', { name: '查看文档' })
    act(() => triggerBack())
    await waitFor(() => expect(screen.queryByRole('heading', { name: '查看文档' })).toBeNull())
    expect(screen.getByRole('heading', { name: '知识库' })).toBeTruthy()
  })

  it('also opens plain text files in the page editor', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('根目录文档.txt')
    fireEvent.doubleClick(screen.getByText('根目录文档.txt'))
    await waitFor(() => expect(apiMock.kbGet).toHaveBeenCalledWith('kb-root'))
    expect(await screen.findByRole('heading', { name: '编辑文档' })).toBeTruthy()
    expect(screen.getByDisplayValue('这是测试正文')).toBeTruthy()
  })

  it('pins the built-in basic knowledge folder and hides destructive actions', async () => {
    render(createElement(Knowledge, { active: true }))
    const basic = await screen.findByText('基础知识')
    const lol = screen.getByText('英雄联盟')
    expect(basic.compareDocumentPosition(lol) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('置顶')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '基础知识 的操作' })).toBeNull()
    fireEvent.contextMenu(basic)
    expect(screen.queryByRole('menuitem', { name: '重命名' })).toBeNull()
  })

  it('does not render an empty placeholder when an empty folder is expanded', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('基础知识')
    fireEvent.click(screen.getByRole('button', { name: '展开或收起 基础知识' }))
    expect(screen.queryByText('空文件夹')).toBeNull()
  })

  it('asks before merging when renaming to an existing folder', async () => {
    const { container } = render(createElement(Knowledge, { active: true }))
    await screen.findByText('临时文件夹')

    const startRename = () => {
      fireEvent.contextMenu(screen.getByText('临时文件夹'))
      fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
    }

    startRename()
    fireEvent.change(screen.getByLabelText('重命名文件夹'), {
      target: { value: '基础知识' }
    })
    fireEvent.keyDown(screen.getByLabelText('重命名文件夹'), { key: 'Enter' })

    expect(await screen.findByRole('heading', { name: '确认文件夹合并' })).toBeTruthy()
    expect(container.querySelector('.kbf-banner')).toBeNull()
    expect(apiMock.kbFolderUpdate).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('重命名文件夹')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '否' }))
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: '确认文件夹合并' })).toBeNull()
    )
    expect(screen.getByText('临时文件夹')).toBeTruthy()
    expect(apiMock.kbFolderUpdate).not.toHaveBeenCalled()

    startRename()
    fireEvent.change(screen.getByLabelText('重命名文件夹'), {
      target: { value: '基础知识' }
    })
    fireEvent.keyDown(screen.getByLabelText('重命名文件夹'), { key: 'Enter' })
    await screen.findByRole('heading', { name: '确认文件夹合并' })
    fireEvent.click(screen.getByRole('button', { name: '是' }))
    await waitFor(() =>
      expect(apiMock.kbFolderUpdate).toHaveBeenCalledWith('f-temp', {
        name: '基础知识',
        merge: true
      })
    )
  })

  it('asks before merging when moving a folder onto a same-name child', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('同名移动目录')
    fireEvent.contextMenu(screen.getByText('同名移动目录'))
    fireEvent.click(screen.getByRole('menuitem', { name: '移动到' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '移动合并目的地' }))

    expect(await screen.findByRole('heading', { name: '确认文件夹合并' })).toBeTruthy()
    expect(apiMock.kbFolderUpdate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '否' }))
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: '确认文件夹合并' })).toBeNull()
    )

    fireEvent.contextMenu(screen.getByText('同名移动目录'))
    fireEvent.click(screen.getByRole('menuitem', { name: '移动到' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '移动合并目的地' }))
    await screen.findByRole('heading', { name: '确认文件夹合并' })
    fireEvent.click(screen.getByRole('button', { name: '是' }))
    await waitFor(() =>
      expect(apiMock.kbFolderUpdate).toHaveBeenCalledWith('f-src-dup', {
        parentId: 'f-dest',
        merge: true
      })
    )
  })

  it('uses the simplified new-menu and removes old import entries', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    const heading = screen.getByRole('heading', { name: '知识库' })
    const search = screen.getByPlaceholderText('搜索文档')
    expect(heading.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    const labels = ['Markdown 文档', '上传文件', '添加链接', '新建文件夹']
    let previous: Element | null = null
    for (const label of labels) {
      const item = screen.getByRole('button', { name: label })
      if (previous) {
        expect(previous.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      }
      previous = item
    }
    expect(screen.queryByText('上传和导入')).toBeNull()
    expect(screen.queryByRole('button', { name: '粘贴文本' })).toBeNull()
    expect(screen.queryByRole('button', { name: '口述补充' })).toBeNull()
    expect(screen.queryByRole('button', { name: '联网补充' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Word 文档' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Excel 表格' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'PPT 幻灯片' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Html 网页' })).toBeNull()
    expect(screen.queryByRole('button', { name: '更多类型' })).toBeNull()
    expect(screen.queryByRole('button', { name: '纯文本' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'CSV 表格' })).toBeNull()
    expect(screen.queryByText('从 Markdown 重建')).toBeNull()
  })

  it('uses a single-column form in the add-link dialog', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    fireEvent.click(screen.getByRole('button', { name: '添加链接' }))
    await screen.findByRole('heading', { name: '添加链接' })
    const input = screen.getByPlaceholderText('https://...')
    const form = input.closest('.kbf-form')
    expect(form?.classList.contains('kbf-form-single')).toBe(true)
  })

  it('creates a folder inside the selected folder and renames it inline', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.click(screen.getByText('英雄联盟'))
    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    fireEvent.click(screen.getByRole('button', { name: '新建文件夹' }))

    await waitFor(() =>
      expect(apiMock.kbFolderCreate).toHaveBeenCalledWith({ name: '新建文件夹', parentId: 'f-lol' })
    )
    const input = await screen.findByLabelText('重命名文件夹')
    expect((input as HTMLInputElement).value).toBe('新建文件夹')
    fireEvent.change(input, { target: { value: '设置2' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() =>
      expect(apiMock.kbFolderUpdate).toHaveBeenCalledWith('f-new-1', { name: '设置2' })
    )
    expect(screen.queryByText('已重命名')).toBeNull()
  })

  it('clears the selected folder on a blank click and creates the next folder at the root', async () => {
    const { container } = render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.click(screen.getByText('英雄联盟'))
    fireEvent.click(container.querySelector('.kbf-list') as Element)
    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    fireEvent.click(screen.getByRole('button', { name: '新建文件夹' }))
    await waitFor(() =>
      expect(apiMock.kbFolderCreate).toHaveBeenCalledWith({ name: '新建文件夹', parentId: null })
    )
  })

  it('creates a new Markdown file in the selected folder without a folder selector', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.click(screen.getByText('英雄联盟'))
    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Markdown 文档' }))
    expect(await screen.findByRole('heading', { name: '新建 Markdown 文档' })).toBeTruthy()
    expect(screen.queryByText('文件夹')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(apiMock.kbCreate).toHaveBeenCalled())
    expect(apiMock.kbCreate.mock.calls[0][0]).toMatchObject({
      folderId: 'f-lol',
      title: '未命名 Markdown 文档.md'
    })
  })

  it('numbers the default Markdown title when it is already taken', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Markdown 文档' }))
    await screen.findByRole('heading', { name: '新建 Markdown 文档' })
    expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('未命名 Markdown 文档.md')
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await screen.findByText('未命名 Markdown 文档.md')
    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Markdown 文档' }))
    await screen.findByRole('heading', { name: '新建 Markdown 文档' })
    expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe(
      '未命名 Markdown 文档 (2).md'
    )
  })

  it('renames a file with F2 even while a folder is selected', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.click(screen.getByText('英雄联盟'))
    const rowMain = screen.getByText('根目录文档.txt').closest('.kbf-row-main') as HTMLElement
    rowMain.focus()
    fireEvent.keyDown(rowMain, { key: 'F2' })
    const input = await screen.findByLabelText('重命名文档')
    fireEvent.change(input, { target: { value: '目录文档改名.txt' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() =>
      expect(apiMock.kbRenameDocument).toHaveBeenCalledWith('kb-root', '目录文档改名.txt')
    )
  })

  it('selecting a file clears the selected folder highlight', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.click(screen.getByText('英雄联盟'))
    const folderRow = screen.getByText('英雄联盟').closest('.kbf-row') as HTMLElement
    expect(folderRow.classList.contains('selected')).toBe(true)
    const fileRow = screen.getByText('根目录文档.txt').closest('.kbf-row') as HTMLElement
    fireEvent.click(screen.getByText('根目录文档.txt'))
    expect(fileRow.classList.contains('selected')).toBe(true)
    expect(folderRow.classList.contains('selected')).toBe(false)
    fireEvent.contextMenu(screen.getByText('英雄联盟'))
    fireEvent.contextMenu(screen.getByText('根目录文档.txt'))
    expect(folderRow.classList.contains('selected')).toBe(false)
  })

  it('renames a file from its row menu', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('根目录文档.txt')
    fireEvent.contextMenu(screen.getByText('根目录文档.txt'))
    expect(screen.getByRole('menuitem', { name: '重命名' })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
    const input = await screen.findByLabelText('重命名文档')
    fireEvent.change(input, { target: { value: '菜单改名.txt' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() =>
      expect(apiMock.kbRenameDocument).toHaveBeenCalledWith('kb-root', '菜单改名.txt')
    )
  })

  it('renames a file after selecting it and clicking its name again', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('根目录文档.txt')
    const file = screen.getByText('根目录文档.txt')
    fireEvent.click(file)
    expect(file.closest('.kbf-row')?.classList.contains('selected')).toBe(true)
    fireEvent.click(file)
    const input = await screen.findByLabelText('重命名文档')
    fireEvent.change(input, { target: { value: '单击重命名.txt' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() =>
      expect(apiMock.kbRenameDocument).toHaveBeenCalledWith('kb-root', '单击重命名.txt')
    )
  })

  it('does not show a raw parse error when viewing an unreadable file', async () => {
    const doc = state.docs.find((item) => item.id === 'kb-word')!
    apiMock.kbGet.mockResolvedValueOnce({
      ok: true,
      document: {
        ...doc,
        versions: [
          {
            version: 1,
            current: true,
            slug: doc.title,
            title: doc.title,
            aliases: [],
            tags: [],
            source: 'import',
            body: '',
            createdAt: '2026-12-20T00:00:00.000Z',
            updatedAt: '2026-12-20T00:00:00.000Z',
            parseStatus: 'failed',
            parseError: 'End of data reached (data length = 0, asked index = 4). Corrupted zip ?',
            index: { status: 'failed', stage: 'fts', attempts: 0 },
            originalFiles: []
          }
        ]
      }
    })
    const { container } = render(createElement(Knowledge, { active: true }))
    await screen.findByText('说明.docx')
    fireEvent.doubleClick(screen.getByText('说明.docx'))
    await screen.findByRole('heading', { name: '查看文档' })
    expect(screen.queryByText(/End of data/)).toBeNull()
    expect(container.querySelector('.kbf-file-view .error')).toBeNull()
    expect(screen.getByText(/暂时无法解析出正文/)).toBeTruthy()
  })

  it('shows row menu actions on right click and a simple upload modal', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.contextMenu(screen.getByText('英雄联盟'))
    expect(screen.getByRole('menuitem', { name: '重命名' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /移动到/ })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '删除' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })

    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    fireEvent.click(screen.getByRole('button', { name: '上传文件' }))
    expect(await screen.findByRole('heading', { name: '添加文档' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '选择文件' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '选择文件夹' })).toBeTruthy()
    expect(screen.queryByText(/支持 Markdown/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '选择文件夹' }))
    await waitFor(() => expect(apiMock.kbImportFolder).toHaveBeenCalledWith({ folderId: 'f-lol' }))
  })

  it('stages dropped files and imports only after confirmation', async () => {
    const { container } = render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    fireEvent.click(screen.getByRole('button', { name: '上传文件' }))
    await screen.findByRole('heading', { name: '添加文档' })

    const paths = ['E:\\资料\\报告.docx', 'E:\\资料\\说明.pdf']
    apiMock.kbPathsFromFiles.mockReturnValueOnce(paths)
    apiMock.kbImportFiles.mockResolvedValueOnce({
      ok: true,
      results: [{ ok: true, documentId: 'new-doc' }]
    })
    fireEvent.drop(container.querySelector('.kbf-drop') as Element, {
      dataTransfer: { files: [{ name: '报告.docx' }, { name: '说明.pdf' }] }
    })

    expect(screen.getByText('报告.docx')).toBeTruthy()
    expect(screen.getByText('说明.pdf')).toBeTruthy()
    expect(apiMock.kbImportFiles).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '确认上传' }))
    await waitFor(() =>
      expect(apiMock.kbImportConflicts).toHaveBeenCalledWith({ paths, folderId: null })
    )
    await waitFor(() =>
      expect(apiMock.kbImportFiles).toHaveBeenCalledWith({ paths, folderId: null })
    )
  })

  it('cancels dropped files without importing', async () => {
    const { container } = render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    fireEvent.click(screen.getByRole('button', { name: '上传文件' }))
    await screen.findByRole('heading', { name: '添加文档' })

    apiMock.kbPathsFromFiles.mockReturnValueOnce(['E:\\资料\\报告.docx'])
    fireEvent.drop(container.querySelector('.kbf-drop') as Element, {
      dataTransfer: { files: [{ name: '报告.docx' }] }
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: '添加文档' })).toBeNull()
    )
    expect(apiMock.kbImportConflicts).not.toHaveBeenCalled()
    expect(apiMock.kbImportFiles).not.toHaveBeenCalled()
  })

  it('asks before overwriting a same-name upload', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    fireEvent.click(screen.getByRole('button', { name: '上传文件' }))
    await screen.findByRole('heading', { name: '添加文档' })

    apiMock.kbPickFiles.mockResolvedValueOnce({
      ok: true,
      canceled: false,
      paths: ['E:\\资料\\报告.docx']
    })
    apiMock.kbImportConflicts.mockResolvedValueOnce({
      ok: true,
      conflicts: [
        {
          path: 'E:\\资料\\报告.docx',
          filename: '报告.docx',
          documentId: 'kb-word',
          title: '报告',
          duplicateCount: 1
        }
      ]
    })
    apiMock.kbImportFiles.mockResolvedValueOnce({
      ok: true,
      results: [{ ok: true, documentId: 'kb-word' }]
    })

    fireEvent.click(screen.getByRole('button', { name: '选择文件' }))
    expect(await screen.findByRole('heading', { name: '确认覆盖文件' })).toBeTruthy()
    expect(apiMock.kbImportFiles).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '覆盖' }))
    await waitFor(() =>
      expect(apiMock.kbImportFiles).toHaveBeenCalledWith({
        paths: ['E:\\资料\\报告.docx'],
        folderId: null,
        overwriteIds: { 'E:\\资料\\报告.docx': 'kb-word' }
      })
    )
  })

  it('shows import failures in a dialog instead of a top banner', async () => {
    const { container } = render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    fireEvent.click(screen.getByRole('button', { name: /新建/ }))
    fireEvent.click(screen.getByRole('button', { name: '上传文件' }))
    await screen.findByRole('heading', { name: '添加文档' })

    apiMock.kbPickFiles.mockResolvedValueOnce({
      ok: true,
      canceled: false,
      paths: ['E:\\资料\\好文件.txt', 'E:\\资料\\坏文件.png']
    })
    apiMock.kbImportFiles.mockResolvedValueOnce({
      ok: true,
      results: [
        { ok: true, documentId: 'new-doc' },
        { ok: false, path: 'E:\\资料\\坏文件.png', error: '不支持的文件格式' }
      ]
    })

    fireEvent.click(screen.getByRole('button', { name: '选择文件' }))
    expect(await screen.findByRole('heading', { name: '提示' })).toBeTruthy()
    expect(screen.getByText(/部分文件失败/)).toBeTruthy()
    expect(container.querySelector('.kbf-banner')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '知道了' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: '提示' })).toBeNull())
  })

  it('moves a root file into a folder by drag and drop', async () => {
    render(createElement(Knowledge, { active: true }))
    await screen.findByText('英雄联盟')
    const dataTransfer = {
      types: ['application/x-feiyu-kb-item'],
      setData: vi.fn(),
      getData: vi.fn(() => ''),
      effectAllowed: '',
      dropEffect: ''
    }
    fireEvent.dragStart(screen.getByText('根目录文档.txt'), { dataTransfer })
    fireEvent.dragOver(screen.getByText('英雄联盟'), { dataTransfer })
    fireEvent.drop(screen.getByText('英雄联盟'), { dataTransfer })
    await waitFor(() => expect(apiMock.kbMoveDocument).toHaveBeenCalledWith('kb-root', 'f-lol'))
  })
})
