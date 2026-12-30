import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { useEscapeKey } from '../hooks/useEscapeKey'
import {
  api,
  type KbDocDetail,
  type KbDocSummary,
  type KbFolder,
  type KbImportConflict,
  type KbVersion
} from '../api'

type Props = { active: boolean }
type FileMode = 'view' | 'edit' | 'new'
type FileType = 'word' | 'excel' | 'ppt' | 'markdown' | 'html' | 'text' | 'csv' | 'other'
type NewFileType = 'markdown'

interface FileForm {
  title: string
  aliases: string
  body: string
}

interface ImportRow {
  path?: string
  ok?: boolean
  error?: string
  documentId?: string
  title?: string
  parseStatus?: string
}

interface ConfirmState {
  kind: 'file' | 'folder'
  title: string
  message: string
  label: string
  docId?: string
  folderId?: string
}

interface FolderMergeState {
  sourceId: string
  sourceName: string
  targetId: string
  targetName: string
  targetPath: string
  payload: { name?: string; parentId?: string | null }
}

interface ImportConflictState {
  paths: string[]
  conflicts: KbImportConflict[]
}

interface RowMenuState {
  kind: 'folder' | 'doc'
  id: string
  x: number
  y: number
}

interface RenameState {
  kind: 'folder' | 'doc'
  id: string
  value: string
}

interface DragItemState {
  kind: 'folder' | 'doc'
  id: string
}

const FILE_TYPE_LABEL: Record<NewFileType, string> = {
  markdown: 'Markdown 文档'
}

const NEW_FILE_DEFAULTS: Record<NewFileType, { title: string; body: string }> = {
  markdown: { title: '未命名 Markdown 文档.md', body: '# 未命名 Markdown 文档\n\n' }
}

function fileTypeFromTitle(title: string): FileType {
  const ext = String(title || '')
    .toLowerCase()
    .match(/\.([a-z0-9]+)$/)?.[1]
  if (ext === 'doc' || ext === 'docx') return 'word'
  if (ext === 'xls' || ext === 'xlsx') return 'excel'
  if (ext === 'ppt' || ext === 'pptx') return 'ppt'
  if (ext === 'md' || ext === 'markdown') return 'markdown'
  if (ext === 'html' || ext === 'htm') return 'html'
  if (ext === 'txt') return 'text'
  if (ext === 'csv') return 'csv'
  return 'other'
}

function isEditableFile(title: string): boolean {
  const type = fileTypeFromTitle(title)
  return type === 'markdown' || type === 'text'
}

function timeText(iso?: string): string {
  if (!iso) return '—'
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return iso
  return new Date(t).toLocaleString('zh-CN', { hour12: false })
}

function splitAliases(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of String(text || '').split(/[,\n，、]/)) {
    const v = raw.trim()
    if (!v || seen.has(v)) continue
    seen.add(v)
    out.push(v)
  }
  return out
}

function subtreeIds(folders: KbFolder[], rootId: string): string[] {
  const out = [rootId]
  for (let i = 0; i < out.length; i++) {
    for (const folder of folders) {
      if (folder.parentId === out[i] && !out.includes(folder.id)) out.push(folder.id)
    }
  }
  return out
}

function nextFolderName(folders: KbFolder[], parentId: string | null): string {
  const base = '新建文件夹'
  const names = new Set(
    folders
      .filter((folder) => (folder.parentId || null) === parentId)
      .map((folder) => folder.name.trim().toLowerCase())
  )
  for (let i = 1; i < 1000; i++) {
    const candidate = i === 1 ? base : `${base} (${i})`
    if (!names.has(candidate.toLowerCase())) return candidate
  }
  return `${base} (${Date.now()})`
}

function folderConflict(
  folders: KbFolder[],
  parentId: string | null,
  name: string,
  excludeId?: string
): KbFolder | undefined {
  const key = name.trim().toLowerCase()
  return folders.find(
    (folder) =>
      folder.id !== excludeId &&
      (folder.parentId || null) === (parentId || null) &&
      folder.name.trim().toLowerCase() === key
  )
}

function pinnedFolderOrder(a: KbFolder, b: KbFolder): number {
  return Number(!!b.isSystem) - Number(!!a.isSystem)
}

function fileNameFromPath(file: string): string {
  const parts = String(file || '').split(/[\\/]/)
  return parts[parts.length - 1] || file
}

function nextNewFileTitle(base: string, existingTitles: string[]): string {
  const taken = new Set(existingTitles.map((title) => title.trim().toLowerCase()))
  if (!taken.has(base.trim().toLowerCase())) return base
  const dot = base.lastIndexOf('.')
  const ext = dot > 0 ? base.slice(dot) : ''
  const stem = ext ? base.slice(0, dot) : base
  let index = 2
  while (taken.has(`${stem} (${index})${ext}`.toLowerCase())) index++
  return `${stem} (${index})${ext}`
}

function currentVersion(detail: KbDocDetail | null): KbVersion | undefined {
  if (!detail) return undefined
  return detail.versions.find((v) => v.current) || detail.versions[0]
}

function FolderGlyph() {
  return (
    <svg className="kbf-icon kbf-folder-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M3 6.5A2.5 2.5 0 0 1 5.5 4h4.1c.65 0 1.27.3 1.68.82l1.2 1.5h6.02A2.5 2.5 0 0 1 21 8.82v8.68A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function FileGlyph() {
  return (
    <svg className="kbf-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M6 3h7l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm7 1.5V9h4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function FileTypeBadge(props: { type: FileType }) {
  if (props.type === 'other') return <FileGlyph />
  const letters: Record<Exclude<FileType, 'other'>, string> = {
    word: 'W',
    excel: 'X',
    ppt: 'P',
    markdown: 'M',
    html: '<>',
    text: 'T',
    csv: 'C'
  }
  return (
    <span className={`kbf-type-badge kbf-type-${props.type}`} aria-hidden="true">
      {letters[props.type]}
    </span>
  )
}

function SearchGlyph() {
  return (
    <svg className="kbf-search-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="m16 16 4.2 4.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

function ModalFrame(props: {
  title: string
  onClose: () => void
  busy: boolean
  wide?: boolean
  children: ReactNode
}) {
  useEscapeKey(true, () => {
    if (!props.busy) props.onClose()
  })

  return (
    <div
      className="modal-mask"
      onClick={() => {
        if (!props.busy) props.onClose()
      }}
    >
      <div
        className={`modal${props.wide ? ' kbf-modal' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="kbf-modal-head">
          <h2>{props.title}</h2>
          <button className="kbf-x" onClick={props.onClose} disabled={props.busy} aria-label="关闭">
            ×
          </button>
        </div>
        {props.children}
      </div>
    </div>
  )
}

function Field(props: { label: string; children: ReactNode }) {
  return (
    <label className="field-block">
      <span>{props.label}</span>
      {props.children}
    </label>
  )
}

export default function Knowledge({ active }: Props) {
  const [folders, setFolders] = useState<KbFolder[]>([])
  const [docs, setDocs] = useState<KbDocSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [modalError, setModalError] = useState('')
  const [query, setQuery] = useState('')
  const [searchDocs, setSearchDocs] = useState<KbDocSummary[] | null>(null)
  const [searchFolders, setSearchFolders] = useState<KbFolder[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)
  const [expanded, setExpanded] = useState<string[]>([])
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const [fileOpen, setFileOpen] = useState(false)
  const [fileLoading, setFileLoading] = useState(false)
  const [fileMode, setFileMode] = useState<FileMode>('view')
  const [fileDetail, setFileDetail] = useState<KbDocDetail | null>(null)
  const [fileForm, setFileForm] = useState<FileForm>({ title: '', aliases: '', body: '' })
  const [newFileType, setNewFileType] = useState<NewFileType | null>(null)

  const [uploadOpen, setUploadOpen] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [uploadPaths, setUploadPaths] = useState<string[]>([])
  const [importConflict, setImportConflict] = useState<ImportConflictState | null>(null)

  const [webOpen, setWebOpen] = useState(false)
  const [webUrl, setWebUrl] = useState('')

  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null)
  const [folderMerge, setFolderMerge] = useState<FolderMergeState | null>(null)
  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null)
  const [moveMenuOpen, setMoveMenuOpen] = useState(false)
  const [renameState, setRenameState] = useState<RenameState | null>(null)
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null)
  const [dragItem, setDragItem] = useState<DragItemState | null>(null)
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null)
  const [rootDragOver, setRootDragOver] = useState(false)

  const renameInputRef = useRef<HTMLInputElement | null>(null)
  const folderClickTimer = useRef<number | null>(null)
  const fileClickTimer = useRef<number | null>(null)
  const skipRenameBlur = useRef(false)
  const renameSavingRef = useRef(false)
  const saveFileRef = useRef(false)

  function refresh() {
    setReloadTick((v) => v + 1)
  }

  function closeMenu() {
    setMenuOpen(false)
  }

  function handleBlankClick(e: ReactMouseEvent) {
    if (fileOpen || uploadOpen || webOpen || confirmState || folderMerge) return
    const target = e.target instanceof Element ? e.target : null
    if (!target) return
    if (
      target.closest(
        '.kbf-row, button, input, textarea, select, a, .kbf-menu, .kbf-row-menu, .kbf-menu-backdrop, .modal-mask, .modal'
      )
    ) {
      return
    }
    if (folderClickTimer.current) {
      window.clearTimeout(folderClickTimer.current)
      folderClickTimer.current = null
    }
    if (fileClickTimer.current) {
      window.clearTimeout(fileClickTimer.current)
      fileClickTimer.current = null
    }
    setSelectedDocId(null)
    setCurrentFolderId(null)
    closeRowMenu()
  }

  useEffect(() => {
    if (!active) return
    let alive = true
    setLoading(true)
    void Promise.all([api.kbFolders(), api.kbList({})])
      .then(([folderResult, docResult]) => {
        if (!alive) return
        if (folderResult.ok && folderResult.folders) setFolders(folderResult.folders)
        else if (folderResult.error) setError(folderResult.error)
        if (docResult.ok && docResult.items) setDocs(docResult.items)
        else if (docResult.error) setError(docResult.error)
        if (currentFolderId && folderResult.folders && !folderResult.folders.some((f) => f.id === currentFolderId)) {
          setCurrentFolderId(null)
        }
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [active, reloadTick])

  useEffect(() => {
    if (!active) return
    const q = query.trim()
    if (!q) {
      setSearchDocs(null)
      setSearchFolders(null)
      setSearching(false)
      return
    }
    let alive = true
    setSearching(true)
    setSearchDocs(null)
    setSearchFolders(null)
    const timer = setTimeout(() => {
      void api
        .kbList({ query: q })
        .then((r) => {
          if (!alive) return
          if (r.ok) {
            setSearchDocs(r.items || [])
            setSearchFolders(r.folders || [])
          }
          else if (r.error) setError(r.error)
        })
        .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
        .finally(() => {
          if (alive) setSearching(false)
        })
    }, 180)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [active, query, reloadTick])

  useEffect(() => {
    if (!rowMenu) return
    function onMouseDown(e: MouseEvent) {
      const target = e.target instanceof Element ? e.target : null
      if (target && target.closest('.kbf-row-menu')) return
      closeRowMenu()
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') closeRowMenu()
    }
    function onScroll() {
      closeRowMenu()
    }
    window.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('wheel', onScroll, true)
    window.addEventListener('resize', onScroll)
    window.addEventListener('blur', onScroll)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('wheel', onScroll, true)
      window.removeEventListener('resize', onScroll)
      window.removeEventListener('blur', onScroll)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [rowMenu])

  useEffect(() => {
    if (!renameState) return
    const timer = window.setTimeout(() => {
      renameInputRef.current?.focus()
      renameInputRef.current?.select()
    }, 30)
    return () => window.clearTimeout(timer)
  }, [renameState?.kind, renameState?.id, folders, reloadTick])

  useEffect(() => {
    if (!active) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'F2') return
      const target = e.target instanceof Element ? e.target : null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (fileOpen || uploadOpen || webOpen || confirmState || folderMerge) return
      const docHost = target?.closest('[data-kb-doc-id]') as HTMLElement | null
      const docId = docHost?.getAttribute('data-kb-doc-id') || ''
      if (docId) {
        const doc =
          docs.find((item) => item.id === docId) ||
          (searchDocs || []).find((item) => item.id === docId)
        if (doc) {
          e.preventDefault()
          beginRename('doc', doc.id, doc.title)
          return
        }
      }
      if (!currentFolderId) return
      const folder = folders.find((item) => item.id === currentFolderId)
      if (!folder || folder.isSystem) return
      e.preventDefault()
      beginRename('folder', folder.id, folder.name)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    active,
    currentFolderId,
    folders,
    docs,
    searchDocs,
    fileOpen,
    uploadOpen,
    webOpen,
    confirmState,
    folderMerge,
    rowMenu
  ])

  useEffect(
    () => () => {
      if (folderClickTimer.current) window.clearTimeout(folderClickTimer.current)
      if (fileClickTimer.current) window.clearTimeout(fileClickTimer.current)
    },
    []
  )

  useEffect(() => {
    if (!fileOpen && !uploadOpen && !webOpen && !confirmState && !folderMerge && !rowMenu) return
    if (folderClickTimer.current) {
      window.clearTimeout(folderClickTimer.current)
      folderClickTimer.current = null
    }
  }, [fileOpen, uploadOpen, webOpen, confirmState, folderMerge, rowMenu])

  const childrenFolders = useMemo(() => {
    const map = new Map<string, KbFolder[]>()
    for (const folder of folders) {
      const key = folder.parentId || ''
      const list = map.get(key) || []
      list.push(folder)
      map.set(key, list)
    }
    for (const list of map.values()) {
      list.sort((a, b) => pinnedFolderOrder(a, b) || a.name.localeCompare(b.name, 'zh-CN'))
    }
    return map
  }, [folders])

  const docsByFolder = useMemo(() => {
    const map = new Map<string, KbDocSummary[]>()
    for (const doc of docs) {
      const key = doc.folderId || ''
      const list = map.get(key) || []
      list.push(doc)
      map.set(key, list)
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
    }
    return map
  }, [docs])

  const docCounts = useMemo(() => {
    const direct = new Map<string, number>()
    for (const doc of docs) {
      const key = doc.folderId || ''
      direct.set(key, (direct.get(key) || 0) + 1)
    }
    const memo = new Map<string, number>()
    const count = (folderId: string): number => {
      if (memo.has(folderId)) return memo.get(folderId) || 0
      let n = direct.get(folderId) || 0
      for (const child of childrenFolders.get(folderId) || []) n += count(child.id)
      memo.set(folderId, n)
      return n
    }
    for (const folder of folders) count(folder.id)
    return memo
  }, [folders, docs, childrenFolders])

  const searchText = query.trim().toLowerCase()
  const searchMode = searchText.length > 0
  const searchResults = useMemo(() => {
    if (!searchMode) return { folders: [] as KbFolder[], docs: [] as KbDocSummary[] }
    return {
      folders: (searchFolders || []).slice().sort(
        (a, b) => pinnedFolderOrder(a, b) || a.path.localeCompare(b.path, 'zh-CN')
      ),
      docs: (searchDocs || []).slice().sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
    }
  }, [searchMode, searchFolders, searchDocs])

  function closeRowMenu() {
    setRowMenu(null)
    setMoveMenuOpen(false)
  }

  function showFolderMerge(
    source: KbFolder,
    target: KbFolder,
    payload: { name?: string; parentId?: string | null },
    cancelRenameInput = false
  ) {
    if (cancelRenameInput) {
      skipRenameBlur.current = true
      setRenameState(null)
    }
    setError('')
    setFolderMerge({
      sourceId: source.id,
      sourceName: source.name,
      targetId: target.id,
      targetName: target.name,
      targetPath: target.path || target.name,
      payload
    })
  }

  function beginRename(kind: 'folder' | 'doc', id: string, value: string) {
    if (folderClickTimer.current) {
      window.clearTimeout(folderClickTimer.current)
      folderClickTimer.current = null
    }
    if (fileClickTimer.current) {
      window.clearTimeout(fileClickTimer.current)
      fileClickTimer.current = null
    }
    if (kind === 'folder' && folders.find((folder) => folder.id === id)?.isSystem) return
    setSelectedDocId(kind === 'doc' ? id : null)
    if (kind === 'doc') setCurrentFolderId(null)
    setRowMenu(null)
    setMoveMenuOpen(false)
    skipRenameBlur.current = false
    setRenameState({ kind, id, value })
    setModalError('')
  }

  function cancelRename() {
    skipRenameBlur.current = true
    setRenameState(null)
  }

  async function commitRename() {
    if (!renameState || renameSavingRef.current) return
    if (skipRenameBlur.current) {
      skipRenameBlur.current = false
      return
    }
    const value = renameState.value.trim()
    if (!value) {
      setError(renameState.kind === 'folder' ? '文件夹名称不能为空' : '标题不能为空')
      window.setTimeout(() => renameInputRef.current?.focus(), 0)
      return
    }
    if (renameState.kind === 'folder') {
      const folder = folders.find((f) => f.id === renameState.id)
      if (folder && folder.name === value) {
        setRenameState(null)
        return
      }
      if (folder) {
        const target = folderConflict(folders, folder.parentId, value, folder.id)
        if (target) {
          showFolderMerge(folder, target, { name: value }, true)
          return
        }
      }
    } else {
      const doc =
        docs.find((d) => d.id === renameState.id) ||
        (searchDocs || []).find((d) => d.id === renameState.id)
      if (doc && doc.title === value) {
        setRenameState(null)
        return
      }
    }
    renameSavingRef.current = true
    setBusy(true)
    setError('')
    try {
      let ok = false
      let errorText = ''
      if (renameState.kind === 'folder') {
        const r = await api.kbFolderUpdate(renameState.id, { name: value })
        ok = r.ok
        errorText = r.error || ''
      } else {
        const r = await api.kbRenameDocument(renameState.id, value)
        ok = r.ok
        errorText = r.error || ''
      }
      if (!ok) {
        setError(errorText || '重命名失败')
        window.setTimeout(() => {
          renameInputRef.current?.focus()
          renameInputRef.current?.select()
        }, 0)
        return
      }
      skipRenameBlur.current = true
      setRenameState(null)
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      window.setTimeout(() => renameInputRef.current?.focus(), 0)
    } finally {
      renameSavingRef.current = false
      setBusy(false)
    }
  }

  async function createFolder() {
    if (busy) return
    closeMenu()
    setSelectedDocId(null)
    const parentId = currentFolderId || null
    const name = nextFolderName(folders, parentId)
    setBusy(true)
    setError('')
    try {
      const r = await api.kbFolderCreate({ name, parentId })
      if (!r.ok || !r.folder) {
        setError(r.error || '新建文件夹失败')
        return
      }
      if (query.trim()) setQuery('')
      if (parentId) setExpanded((prev) => (prev.includes(parentId) ? prev : [...prev, parentId]))
      setCurrentFolderId(r.folder.id)
      skipRenameBlur.current = false
      setRenameState({ kind: 'folder', id: r.folder.id, value: r.folder.name })
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function handleFileClick(doc: KbDocSummary) {
    if (folderClickTimer.current) {
      window.clearTimeout(folderClickTimer.current)
      folderClickTimer.current = null
    }
    if (selectedDocId !== doc.id) {
      if (fileClickTimer.current) {
        window.clearTimeout(fileClickTimer.current)
        fileClickTimer.current = null
      }
      setSelectedDocId(doc.id)
      setCurrentFolderId(null)
      return
    }
    if (fileClickTimer.current) {
      window.clearTimeout(fileClickTimer.current)
      fileClickTimer.current = null
      return
    }
    fileClickTimer.current = window.setTimeout(() => {
      fileClickTimer.current = null
      beginRename('doc', doc.id, doc.title)
    }, 450)
  }

  function handleFileDoubleClick(doc: KbDocSummary) {
    if (fileClickTimer.current) {
      window.clearTimeout(fileClickTimer.current)
      fileClickTimer.current = null
    }
    if (renameState?.kind === 'doc' && renameState.id === doc.id) return
    void openFile(doc.id)
  }

  function handleFolderClick(folder: KbFolder) {
    if (fileClickTimer.current) {
      window.clearTimeout(fileClickTimer.current)
      fileClickTimer.current = null
    }
    setSelectedDocId(null)
    if (currentFolderId !== folder.id) {
      if (folderClickTimer.current) {
        window.clearTimeout(folderClickTimer.current)
        folderClickTimer.current = null
      }
      setCurrentFolderId(folder.id)
      return
    }
    if (folder.isSystem) return
    if (folderClickTimer.current) {
      window.clearTimeout(folderClickTimer.current)
      folderClickTimer.current = null
      return
    }
    folderClickTimer.current = window.setTimeout(() => {
      folderClickTimer.current = null
      beginRename('folder', folder.id, folder.name)
    }, 450)
  }

  function handleFolderDoubleClick(folder: KbFolder) {
    if (folderClickTimer.current) {
      window.clearTimeout(folderClickTimer.current)
      folderClickTimer.current = null
    }
    setExpanded((prev) =>
      prev.includes(folder.id) ? prev.filter((id) => id !== folder.id) : [...prev, folder.id]
    )
  }

  function toggleFolderExpanded(folderId: string) {
    setExpanded((prev) => (prev.includes(folderId) ? prev.filter((id) => id !== folderId) : [...prev, folderId]))
  }

  function renameInput() {
    if (!renameState) return null
    return (
      <input
        ref={renameInputRef}
        className="kbf-rename-input"
        value={renameState.value}
        maxLength={renameState.kind === 'folder' ? 100 : 200}
        placeholder={renameState.kind === 'folder' ? '文件夹名称' : '文档标题'}
        aria-label={renameState.kind === 'folder' ? '重命名文件夹' : '重命名文档'}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onChange={(e) =>
          setRenameState((prev) => (prev ? { ...prev, value: e.target.value } : prev))
        }
        onBlur={() => {
          if (skipRenameBlur.current) {
            skipRenameBlur.current = false
            return
          }
          void commitRename()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void commitRename()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            cancelRename()
          }
        }}
      />
    )
  }

  function openRowMenu(kind: 'folder' | 'doc', id: string, x: number, y: number) {
    if (folderClickTimer.current) {
      window.clearTimeout(folderClickTimer.current)
      folderClickTimer.current = null
    }
    if (fileClickTimer.current) {
      window.clearTimeout(fileClickTimer.current)
      fileClickTimer.current = null
    }
    if (kind === 'folder') {
      if (folders.find((folder) => folder.id === id)?.isSystem) return
      setSelectedDocId(null)
      setCurrentFolderId(id)
    } else {
      setSelectedDocId(id)
      setCurrentFolderId(null)
    }
    setMoveMenuOpen(false)
    setRowMenu({ kind, id, x, y })
  }

  function handleRowContextMenu(e: ReactMouseEvent, kind: 'folder' | 'doc', id: string) {
    const target = e.target instanceof Element ? e.target : null
    if (target && target.closest('input, textarea, [contenteditable="true"]')) return
    e.preventDefault()
    e.stopPropagation()
    if (kind === 'folder' && folders.find((folder) => folder.id === id)?.isSystem) return
    openRowMenu(kind, id, e.clientX, e.clientY)
  }

  function rowAction(kind: 'folder' | 'doc', id: string, label: string) {
    return (
      <button
        type="button"
        className="kbf-row-action"
        title="更多操作"
        aria-label={`${label} 的操作`}
        onClick={(e) => {
          e.stopPropagation()
          const rect = e.currentTarget.getBoundingClientRect()
          openRowMenu(kind, id, rect.right - 4, rect.bottom + 4)
        }}
      >
        ⋯
      </button>
    )
  }

  function rowMenuTargets(menu: RowMenuState): Array<{ id: string | null; label: string }> {
    const currentParent =
      menu.kind === 'folder'
        ? folders.find((folder) => folder.id === menu.id)?.parentId || null
        : docs.find((doc) => doc.id === menu.id)?.folderId ||
          (searchDocs || []).find((doc) => doc.id === menu.id)?.folderId ||
          null
    const blocked =
      menu.kind === 'folder' ? new Set(subtreeIds(folders, menu.id)) : new Set<string>()
    const targets: Array<{ id: string | null; label: string }> = []
    if (currentParent !== null) targets.push({ id: null, label: '根目录' })
    for (const folder of [...folders].sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'))) {
      if (blocked.has(folder.id) || folder.id === currentParent) continue
      targets.push({ id: folder.id, label: folder.path || folder.name })
    }
    return targets
  }

  function canDropInto(kind: 'folder' | 'doc', id: string, targetFolderId: string | null): boolean {
    if (kind === 'folder') {
      const folder = folders.find((item) => item.id === id)
      if (!folder || folder.isSystem) return false
      if (targetFolderId && subtreeIds(folders, id).includes(targetFolderId)) return false
      return (folder.parentId || null) !== targetFolderId
    }
    const doc =
      docs.find((item) => item.id === id) || (searchDocs || []).find((item) => item.id === id)
    if (!doc) return false
    return (doc.folderId || null) !== targetFolderId
  }

  async function moveItem(kind: 'folder' | 'doc', id: string, targetFolderId: string | null) {
    if (busy || !canDropInto(kind, id, targetFolderId)) return
    closeRowMenu()
    if (kind === 'folder') {
      const source = folders.find((item) => item.id === id)
      if (source) {
        const target = folderConflict(folders, targetFolderId, source.name, source.id)
        if (target) {
          showFolderMerge(source, target, { parentId: targetFolderId })
          return
        }
      }
    }
    setBusy(true)
    setError('')
    try {
      const r =
        kind === 'folder'
          ? await api.kbFolderUpdate(id, { parentId: targetFolderId })
          : await api.kbMoveDocument(id, targetFolderId)
      if (!r.ok) {
        setError(r.error || '移动失败')
        return
      }
      if (targetFolderId) {
        setExpanded((prev) => (prev.includes(targetFolderId) ? prev : [...prev, targetFolderId]))
      }
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function startRowDrag(kind: 'folder' | 'doc', id: string, e: DragEvent<HTMLDivElement>) {
    if (searchMode || busy || renameState) {
      e.preventDefault()
      return
    }
    const target = e.target as HTMLElement | null
    if (target && target.closest('button, input, textarea')) {
      e.preventDefault()
      return
    }
    if (kind === 'folder' && folders.find((folder) => folder.id === id)?.isSystem) {
      e.preventDefault()
      return
    }
    setDragItem({ kind, id })
    setDragOverTarget(null)
    setRootDragOver(false)
    try {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('application/x-feiyu-kb-item', JSON.stringify({ kind, id }))
    } catch {}
  }

  function endRowDrag() {
    setDragItem(null)
    setDragOverTarget(null)
    setRootDragOver(false)
  }

  function handleFolderDragOver(folderId: string, e: DragEvent<HTMLDivElement>) {
    if (!dragItem || !canDropInto(dragItem.kind, dragItem.id, folderId)) return
    e.preventDefault()
    e.stopPropagation()
    try {
      e.dataTransfer.dropEffect = 'move'
    } catch {}
    setDragOverTarget(folderId)
    setRootDragOver(false)
  }

  function handleFolderDrop(folderId: string, e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    e.stopPropagation()
    const item = dragItem
    endRowDrag()
    if (item) void moveItem(item.kind, item.id, folderId)
  }

  function handleRootDragOver(e: DragEvent<HTMLDivElement>) {
    if (!dragItem || !canDropInto(dragItem.kind, dragItem.id, null)) return
    e.preventDefault()
    setRootDragOver(true)
    setDragOverTarget(null)
  }

  function handleRootDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    const item = dragItem
    endRowDrag()
    if (item) void moveItem(item.kind, item.id, null)
  }

  function openNewFile(type: NewFileType) {
    closeRowMenu()
    const template = NEW_FILE_DEFAULTS[type]
    const existingTitles = (docsByFolder.get(currentFolderId || '') || []).map((doc) => doc.title)
    setNewFileType(type)
    setFileDetail(null)
    setFileMode('new')
    setFileForm({
      title: nextNewFileTitle(template.title, existingTitles),
      aliases: '',
      body: template.body
    })
    setModalError('')
    setFileOpen(true)
    closeMenu()
  }

  async function openFile(id: string) {
    closeRowMenu()
    closeMenu()
    setNewFileType(null)
    setModalError('')
    setFileOpen(true)
    setFileMode('view')
    setFileDetail(null)
    setFileLoading(true)
    try {
      const r = await api.kbGet(id)
      if (!r.ok || !r.document) {
        setModalError(r.error || '读取文档失败')
        return
      }
      const document = r.document
      setFileDetail(document)
      if (isEditableFile(document.title)) {
        const version = currentVersion(document)
        setFileForm({
          title: document.title,
          aliases: (document.aliases || []).join('，'),
          body: version?.body || ''
        })
        setFileMode('edit')
      }
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e))
    } finally {
      setFileLoading(false)
    }
  }

  function closeFilePage() {
    if (busy) return
    setFileOpen(false)
    setFileDetail(null)
    setFileMode('view')
    setNewFileType(null)
    setModalError('')
  }

  useEffect(() => {
    if (!active || !fileOpen) return
    const goBack = () => {
      if (!busy) closeFilePage()
    }
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 3) return
      e.preventDefault()
      goBack()
    }
    window.addEventListener('mouseup', onMouseUp)
    const off = api.onBack?.(goBack)
    return () => {
      window.removeEventListener('mouseup', onMouseUp)
      off?.()
    }
  }, [active, fileOpen, busy])

  async function saveFile() {
    if (saveFileRef.current) return
    if (!fileForm.title.trim()) {
      setModalError('标题不能为空')
      return
    }
    if (fileMode === 'edit' && !isEditableFile(fileForm.title.trim())) {
      setModalError('Markdown 或纯文本文件只能保留 .md、.markdown 或 .txt 扩展名')
      return
    }
    saveFileRef.current = true
    setBusy(true)
    setModalError('')
    try {
      const payload = {
        title: fileForm.title.trim(),
        ...(fileMode === 'new' ? { folderId: currentFolderId || null } : {}),
        aliases: splitAliases(fileForm.aliases),
        body: fileForm.body
      }
      const r = fileMode === 'edit' && fileDetail ? await api.kbUpdate(fileDetail.id, payload) : await api.kbCreate(payload)
      if (!r.ok) {
        setModalError(r.error || '保存失败')
        return
      }
      const wasNew = fileMode === 'new'
      setFileOpen(false)
      setFileDetail(null)
      setFileMode('view')
      setNewFileType(null)
      setModalError('')
      if (wasNew && currentFolderId) {
        setExpanded((prev) => (prev.includes(currentFolderId) ? prev : [...prev, currentFolderId]))
      }
      if (wasNew) setQuery('')
      refresh()
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e))
    } finally {
      saveFileRef.current = false
      setBusy(false)
    }
  }

  function requestDeleteDoc(doc: { id: string; title: string }) {
    setConfirmState({
      kind: 'file',
      title: '删除文件',
      message: `确定删除《${doc.title}》吗？文件和原件会被彻底删除，不能恢复。`,
      label: '确认删除',
      docId: doc.id
    })
    setModalError('')
    closeRowMenu()
  }

  function requestDeleteFile() {
    if (fileDetail) requestDeleteDoc({ id: fileDetail.id, title: fileDetail.title })
  }

  function requestDeleteFolder(folder: KbFolder) {
    if (folder.isSystem) return
    const ids = subtreeIds(folders, folder.id)
    const count = docs.filter((doc) => doc.folderId && ids.includes(doc.folderId)).length
    setConfirmState({
      kind: 'folder',
      title: '删除文件夹',
      message: `确定删除文件夹「${folder.name}」吗？会同时删除里面的 ${ids.length - 1} 个子文件夹和 ${count} 篇文档，不能恢复。`,
      label: '确认删除',
      folderId: folder.id
    })
    setModalError('')
    closeRowMenu()
  }

  async function runConfirm() {
    if (!confirmState) return
    setBusy(true)
    setModalError('')
    try {
      if (confirmState.kind === 'file' && confirmState.docId) {
        const r = await api.kbDelete(confirmState.docId)
        if (!r.ok) {
          setModalError(r.error || '删除失败')
          return
        }
        setFileOpen(false)
        setFileDetail(null)
        refresh()
      } else if (confirmState.kind === 'folder' && confirmState.folderId) {
        const r = await api.kbFolderDelete(confirmState.folderId, { recursive: true })
        if (!r.ok) {
          setModalError(r.error || '删除失败')
          return
        }
        if (currentFolderId) {
          const removed = subtreeIds(folders, confirmState.folderId)
          if (removed.includes(currentFolderId)) {
            const parentId = folders.find((folder) => folder.id === confirmState.folderId)?.parentId || null
            setCurrentFolderId(parentId)
          }
          if (renameState?.kind === 'folder' && removed.includes(renameState.id)) setRenameState(null)
        }
        refresh()
      }
      setConfirmState(null)
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function cancelFolderMerge() {
    if (busy) return
    setFolderMerge(null)
    setModalError('')
  }

  async function runFolderMerge() {
    if (!folderMerge || busy) return
    const pending = folderMerge
    setBusy(true)
    setModalError('')
    try {
      const r = await api.kbFolderUpdate(pending.sourceId, {
        ...pending.payload,
        merge: true
      })
      if (!r.ok || !r.folder) {
        setModalError(r.error || '合并文件夹失败')
        return
      }
      const merged = r.folder
      setFolderMerge(null)
      setError('')
      setCurrentFolderId(merged.id)
      setExpanded((prev) => {
        const next = prev.filter((id) => id !== pending.sourceId)
        if (merged.parentId && !next.includes(merged.parentId)) next.push(merged.parentId)
        if (!next.includes(merged.id)) next.push(merged.id)
        return next
      })
      refresh()
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function applyImportResults(rows: ImportRow[], skipped = 0) {
    const failures = rows.filter((row) => !row.ok)
    const successes = rows.filter((row) => row.ok)
    const skipNote = skipped > 0 ? `，另有 ${skipped} 个文件或目录未导入` : ''
    if (!successes.length) {
      setModalError(
        (failures.map((row) => row.error || row.path || '导入失败').join('；') || '导入失败') + skipNote
      )
      return
    }
    setUploadOpen(false)
    setUploadPaths([])
    setImportConflict(null)
    setModalError('')
    if (failures.length) {
      setError(
        `部分文件失败：${failures.map((row) => row.path || row.error || '未知').join('；')}`
      )
    } else {
      setError('')
    }
    if (currentFolderId) {
      setExpanded((prev) => (prev.includes(currentFolderId) ? prev : [...prev, currentFolderId]))
    }
    refresh()
  }

  async function runImportPaths(paths: string[], overwriteIds?: Record<string, string>) {
    if (!paths.length || busy) return
    setBusy(true)
    setModalError('')
    try {
      const r = await api.kbImportFiles({
        paths,
        folderId: currentFolderId || null,
        ...(overwriteIds && Object.keys(overwriteIds).length ? { overwriteIds } : {})
      })
      if (!r.ok) {
        setModalError(r.error || '导入失败')
        return
      }
      applyImportResults((r.results || []) as unknown as ImportRow[])
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function importWithConflictCheck(paths: string[]) {
    if (!paths.length || busy) return
    setBusy(true)
    setModalError('')
    let conflicts: KbImportConflict[] = []
    try {
      const checked = await api.kbImportConflicts({
        paths,
        folderId: currentFolderId || null
      })
      if (!checked.ok) {
        setModalError(checked.error || '检查同名文件失败')
        return
      }
      conflicts = checked.conflicts || []
      if (!conflicts.length) {
        const r = await api.kbImportFiles({
          paths,
          folderId: currentFolderId || null
        })
        if (!r.ok) {
          setModalError(r.error || '导入失败')
          return
        }
        applyImportResults((r.results || []) as unknown as ImportRow[])
      }
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
    if (conflicts.length) setImportConflict({ paths, conflicts })
  }

  async function pickUploadFiles() {
    if (busy) return
    setBusy(true)
    setModalError('')
    let paths: string[] = []
    try {
      const picked = await api.kbPickFiles()
      if (!picked.ok) {
        setModalError(picked.error || '选择文件失败')
        return
      }
      if (picked.canceled || !picked.paths?.length) return
      paths = picked.paths
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
    if (paths.length) await importWithConflictCheck(paths)
  }

  async function pickUploadFolder() {
    if (busy) return
    setBusy(true)
    setModalError('')
    try {
      const r = await api.kbImportFolder({ folderId: currentFolderId || null })
      if (!r.ok) {
        setModalError(r.error || '导入文件夹失败')
        return
      }
      if (r.canceled) return
      const rows = (r.results || []) as unknown as ImportRow[]
      if (!rows.length) {
        setModalError('文件夹里没有可导入的支持文件')
        return
      }
      applyImportResults(rows, Number(r.skipped) || 0)
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function appendDroppedFiles(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    if (busy) return
    const paths = api.kbPathsFromFiles(Array.from(e.dataTransfer.files))
    if (!paths.length) {
      setModalError('拖拽的文件没有读到路径，请用“选择文件”')
      return
    }
    const next = Array.from(new Set([...uploadPaths, ...paths]))
    if (next.length > 200) {
      setModalError('一次最多拖入 200 个文件')
      return
    }
    setUploadPaths(next)
    setModalError('')
  }

  async function confirmStagedUpload() {
    if (!uploadPaths.length || busy) return
    await importWithConflictCheck(uploadPaths)
  }

  function cancelImportConflict() {
    if (busy) return
    setImportConflict(null)
    setUploadPaths([])
    setModalError('')
  }

  async function confirmImportConflict() {
    if (!importConflict || busy) return
    const paths = importConflict.paths
    const overwriteIds: Record<string, string> = {}
    for (const conflict of importConflict.conflicts) {
      overwriteIds[conflict.path] = conflict.documentId
    }
    setImportConflict(null)
    await runImportPaths(paths, overwriteIds)
  }

  async function runWeb() {
    if (!webUrl.trim()) {
      setModalError('请填写网页地址')
      return
    }
    setBusy(true)
    setModalError('')
    try {
      const r = await api.kbImportWeb({ url: webUrl.trim(), folderId: currentFolderId || null })
      if (!r.ok) {
        setModalError(r.error || '网页导入失败')
        return
      }
      setWebOpen(false)
      setWebUrl('')
      refresh()
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function openUpload() {
    setDragOver(false)
    setUploadPaths([])
    setImportConflict(null)
    setModalError('')
    setUploadOpen(true)
    closeMenu()
  }

  function closeUpload() {
    if (busy) return
    setUploadOpen(false)
    setUploadPaths([])
    setImportConflict(null)
    setDragOver(false)
    setModalError('')
  }

  function openWeb() {
    setWebUrl('')
    setModalError('')
    setWebOpen(true)
    closeMenu()
  }

  function goToFolder(folder: KbFolder) {
    closeRowMenu()
    setSelectedDocId(null)
    setQuery('')
    setCurrentFolderId(folder.id)
    setExpanded((prev) => (prev.includes(folder.id) ? prev : [...prev, folder.id]))
    setError('')
  }

  function renderFileRow(doc: KbDocSummary, depth: number) {
    const isRenaming = renameState?.kind === 'doc' && renameState.id === doc.id
    const isDragging = dragItem?.kind === 'doc' && dragItem.id === doc.id
    const isSelected = selectedDocId === doc.id
    const editable = isEditableFile(doc.title)
    return (
      <div
        className={`kbf-row${isSelected ? ' selected' : ''}${isDragging ? ' dragging' : ''}`}
        style={{ paddingLeft: 10 + depth * 18 }}
        key={doc.id}
        data-kb-row
        data-kb-doc-id={doc.id}
        draggable={!searchMode && !isRenaming}
        onDragStart={(e) => startRowDrag('doc', doc.id, e)}
        onDragEnd={endRowDrag}
        onContextMenu={(e) => handleRowContextMenu(e, 'doc', doc.id)}
      >
        <div
          className="kbf-row-main"
          role="button"
          tabIndex={0}
          title={editable ? '双击编辑' : '双击查看'}
          onClick={(e) => {
            e.currentTarget.focus()
            handleFileClick(doc)
          }}
          onDoubleClick={() => handleFileDoubleClick(doc)}
        >
          <span className="kbf-caret" />
          <FileTypeBadge type={fileTypeFromTitle(doc.title)} />
          {isRenaming ? renameInput() : <span className="kbf-row-name">{doc.title}</span>}
          <span className="kbf-row-meta">{timeText(doc.updatedAt)}</span>
        </div>
        {rowAction('doc', doc.id, doc.title)}
      </div>
    )
  }

  function renderFolder(folder: KbFolder, depth: number): ReactNode {
    const isOpen = expanded.includes(folder.id)
    const isSelected = currentFolderId === folder.id
    const isRenaming = renameState?.kind === 'folder' && renameState.id === folder.id
    const isDragging = dragItem?.kind === 'folder' && dragItem.id === folder.id
    const isSystem = !!folder.isSystem
    const aliasText = folder.aliases
      .filter((alias) => alias.trim().toLowerCase() !== folder.name.trim().toLowerCase())
      .join(' · ')
    const childFolders = childrenFolders.get(folder.id) || []
    const childDocs = docsByFolder.get(folder.id) || []
    return (
      <Fragment key={folder.id}>
        <div
          className={`kbf-row kbf-folder-row${isSelected ? ' selected' : ''}${dragOverTarget === folder.id ? ' drop-target' : ''}${isDragging ? ' dragging' : ''}`}
          style={{ paddingLeft: 10 + depth * 18 }}
          data-kb-row
          draggable={!searchMode && !isRenaming && !isSystem}
          onDragStart={(e) => startRowDrag('folder', folder.id, e)}
          onDragEnd={endRowDrag}
          onDragOver={(e) => handleFolderDragOver(folder.id, e)}
          onDragLeave={() => setDragOverTarget((prev) => (prev === folder.id ? null : prev))}
          onDrop={(e) => handleFolderDrop(folder.id, e)}
          onContextMenu={(e) => handleRowContextMenu(e, 'folder', folder.id)}
        >
          <div
            className="kbf-row-main"
            role="button"
            tabIndex={0}
            onClick={() => {
              if (!isRenaming) handleFolderClick(folder)
            }}
            onDoubleClick={() => {
              if (!isRenaming) handleFolderDoubleClick(folder)
            }}
          >
            <button
              type="button"
              className="kbf-caret kbf-caret-btn"
              onClick={(e) => {
                e.stopPropagation()
                toggleFolderExpanded(folder.id)
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              aria-label={`展开或收起 ${folder.name}`}
            >
              {isOpen ? '▾' : '▸'}
            </button>
            <FolderGlyph />
            <span className="kbf-row-name-wrap">
              {isRenaming ? renameInput() : <span className="kbf-row-name">{folder.name}</span>}
              {!isRenaming && !!aliasText && (
                <span className="kbf-row-alias" title={aliasText}>
                  {aliasText}
                </span>
              )}
              {!isRenaming && isSystem && (
                <span
                  className="kbf-system-badge"
                  title="内置文件夹：置顶，不能重命名、移动或删除"
                >
                  置顶
                </span>
              )}
            </span>
            <span className="kbf-row-meta">{docCounts.get(folder.id) || 0} 篇</span>
          </div>
          {isSystem ? (
            <span className="kbf-row-action-spacer" aria-hidden="true" />
          ) : (
            rowAction('folder', folder.id, folder.name)
          )}
        </div>
        {isOpen && (
          <>
            {childFolders.map((child) => renderFolder(child, depth + 1))}
            {childDocs.map((doc) => renderFileRow(doc, depth + 1))}
          </>
        )}
      </Fragment>
    )
  }

  const rootFolders = childrenFolders.get('') || []
  const rootDocs = docsByFolder.get('') || []
  const fileVersion = currentVersion(fileDetail)
  const menuFolder =
    rowMenu?.kind === 'folder' ? folders.find((folder) => folder.id === rowMenu.id) : undefined
  const menuDoc =
    rowMenu?.kind === 'doc'
      ? docs.find((doc) => doc.id === rowMenu.id) ||
        (searchDocs || []).find((doc) => doc.id === rowMenu.id)
      : undefined
  const menuTargets = rowMenu ? rowMenuTargets(rowMenu) : []
  const menuTargetsOnLeft = rowMenu ? rowMenu.x > window.innerWidth - 460 : false

  function renderFilePage() {
    const heading = fileLoading
      ? '正在打开文档'
      : fileMode === 'new'
        ? `新建 ${newFileType ? FILE_TYPE_LABEL[newFileType] : '文档'}`
        : fileMode === 'edit'
          ? '编辑文档'
          : '查看文档'
    return (
      <div className="panel kbf-panel kbf-file-panel">
        <div className="kbf-file-head">
          <button className="btn" onClick={closeFilePage} disabled={busy}>
            ← 返回
          </button>
          <h2>{heading}</h2>
        </div>
        {fileLoading && <div className="kbf-empty">正在读取…</div>}
        {!fileLoading && fileMode === 'view' && fileDetail && (
          <div className="kbf-file-view">
            <div className="kbf-file-view-content">
              <h3>{fileDetail.title}</h3>
              <div className="kbf-file-meta">
                路径：{fileDetail.folderPath || '根目录'} · 更新于 {timeText(fileDetail.updatedAt)}
              </div>
              {!!fileDetail.aliases?.length && (
                <div className="kbf-file-meta">别名：{fileDetail.aliases.join('，')}</div>
              )}
              <div className="kbf-readonly-note">
                只读文件：只有 Markdown（.md / .markdown）和纯文本（.txt）可以双击编辑，Word、Excel、PDF 等文件不提供编辑入口。
              </div>
              {fileVersion?.parseWarning && <div className="kbf-warning">{fileVersion.parseWarning}</div>}
              {fileVersion?.parseStatus === 'failed' ? (
                <div className="kbf-empty">这个文件暂时无法解析出正文，原件已保留。</div>
              ) : fileVersion?.body?.trim() ? (
                <pre className="kbf-file-body">{fileVersion.body}</pre>
              ) : (
                <div className="kbf-empty">这个文件还没有正文。</div>
              )}
              {!!(fileVersion?.sourceUrl || fileVersion?.sources?.length || fileVersion?.originalFiles?.length) && (
                <details className="kbf-details">
                  <summary>来源与原件</summary>
                  {fileVersion?.sourceUrl && <div className="kbf-url">{fileVersion.sourceUrl}</div>}
                  {fileVersion?.sources?.map((source, i) => (
                    <div key={i} className="kbf-source-item">
                      <b>{source.title || source.url}</b>
                      <div className="kbf-url">{source.url}</div>
                      {source.fetchedAt && <div className="muted">获取时间：{timeText(source.fetchedAt)}</div>}
                      {source.quote && <div className="muted">引用：{source.quote}</div>}
                    </div>
                  ))}
                  {fileVersion?.originalFiles?.map((file) => (
                    <div key={file} className="mono kbf-original">
                      {file}
                    </div>
                  ))}
                </details>
              )}
              {modalError && <div className="error">{modalError}</div>}
            </div>
            <div className="modal-actions kbf-file-actions">
              <button className="btn danger" onClick={requestDeleteFile} disabled={busy}>
                删除
              </button>
            </div>
          </div>
        )}
        {!fileLoading && (fileMode === 'new' || fileMode === 'edit') && (
          <>
            <div className="kbf-form">
              <Field label="标题">
                <input
                  value={fileForm.title}
                  onChange={(e) => setFileForm((f) => ({ ...f, title: e.target.value }))}
                  maxLength={200}
                  placeholder="例如：操作手册"
                />
              </Field>
              <Field label="别名（可选，逗号分隔）">
                <input
                  value={fileForm.aliases}
                  onChange={(e) => setFileForm((f) => ({ ...f, aliases: e.target.value }))}
                  placeholder="另存为，Save As"
                />
              </Field>
            </div>
            <Field label="内容">
              <textarea
                className="kb-textarea kbf-body-editor"
                rows={16}
                value={fileForm.body}
                onChange={(e) => setFileForm((f) => ({ ...f, body: e.target.value }))}
              />
            </Field>
            {modalError && <div className="error">{modalError}</div>}
            <div className="modal-actions">
              <button className="btn" onClick={closeFilePage} disabled={busy}>
                取消
              </button>
              <button className="btn kbf-primary" onClick={() => void saveFile()} disabled={busy}>
                {busy ? '保存中…' : '保存'}
              </button>
            </div>
          </>
        )}
        {!fileLoading && fileMode === 'view' && !fileDetail && (
          modalError && <div className="error">{modalError}</div>
        )}
      </div>
    )
  }

  return (
    <div className="page kbf-page" onClick={handleBlankClick}>
      {!fileOpen && (
        <header className="page-head">
          <h1>知识库</h1>
          <div className="kbf-new-wrap">
            <button
              className="btn kbf-new-btn"
              onClick={() => {
                if (menuOpen) closeMenu()
                else setMenuOpen(true)
              }}
              disabled={busy}
              aria-expanded={menuOpen}
            >
              ＋ 新建
            </button>
            {menuOpen && (
              <>
                <div className="kbf-menu-backdrop" onClick={closeMenu} />
                <div className="kbf-menu" role="menu">
                  <button className="kbf-menu-item" onClick={() => openNewFile('markdown')}>
                    <FileTypeBadge type="markdown" />
                    Markdown 文档
                  </button>
                  <div className="kbf-menu-sep" />
                  <button className="kbf-menu-item" onClick={openUpload}>
                    <span className="kbf-menu-glyph" aria-hidden="true">
                      ⇪
                    </span>
                    上传文件
                  </button>
                  <button className="kbf-menu-item" onClick={openWeb}>
                    <span className="kbf-menu-glyph" aria-hidden="true">
                      ↗
                    </span>
                    添加链接
                  </button>
                  <div className="kbf-menu-sep" />
                  <button className="kbf-menu-item" onClick={() => void createFolder()} disabled={busy}>
                    <FolderGlyph />
                    新建文件夹
                  </button>
                </div>
              </>
            )}
          </div>
        </header>
      )}
      {fileOpen && renderFilePage()}
      {!fileOpen && (
        <div className="panel kbf-panel">
        <div className="kbf-search-row">
          <div className="kbf-search">
            <SearchGlyph />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索文档"
              aria-label="搜索文档"
            />
            {query && (
              <button className="kbf-search-clear" onClick={() => setQuery('')} aria-label="清空搜索">
                ×
              </button>
            )}
          </div>
        </div>

        <div
          className="kbf-list"
          onDragOver={(e) => {
            if (!dragItem && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault()
          }}
          onDrop={(e) => {
            if (!dragItem && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault()
          }}
        >
          {!searchMode && dragItem && canDropInto(dragItem.kind, dragItem.id, null) && (
            <div
              className={`kbf-root-drop${rootDragOver ? ' over' : ''}`}
              onDragOver={handleRootDragOver}
              onDragLeave={() => setRootDragOver(false)}
              onDrop={handleRootDrop}
            >
              拖到这里移动到根目录
            </div>
          )}
          {loading && !folders.length && !docs.length && <div className="kbf-empty">正在读取…</div>}
          {!loading && !searchMode && !rootFolders.length && !rootDocs.length && (
            <div className="kbf-empty">还没有文件或文件夹，点右上角“新建”。</div>
          )}
          {!searchMode &&
            rootFolders.map((folder) => renderFolder(folder, 0))}
          {!searchMode && rootDocs.map((doc) => renderFileRow(doc, 0))}

          {searchMode && (
            <>
              {searching && !searchResults.folders.length && !searchResults.docs.length && (
                <div className="kbf-empty">正在搜索…</div>
              )}
              {!searching && !searchResults.folders.length && !searchResults.docs.length && (
                <div className="kbf-empty">没有找到相关文件或文件夹。</div>
              )}
              {searchResults.folders.map((folder) => {
                const isRenaming = renameState?.kind === 'folder' && renameState.id === folder.id
                const isSystem = !!folder.isSystem
                return (
                  <div
                    className="kbf-row"
                    key={folder.id}
                    style={{ paddingLeft: 10 }}
                    data-kb-row
                    onContextMenu={(e) => handleRowContextMenu(e, 'folder', folder.id)}
                  >
                    <div
                      className="kbf-row-main"
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        if (!isRenaming) goToFolder(folder)
                      }}
                    >
                      <span className="kbf-caret" />
                      <FolderGlyph />
                      <span className="kbf-row-name-wrap">
                        {isRenaming ? renameInput() : <span className="kbf-row-name">{folder.name}</span>}
                        {!isRenaming && isSystem && (
                          <span
                            className="kbf-system-badge"
                            title="内置文件夹：置顶，不能重命名、移动或删除"
                          >
                            置顶
                          </span>
                        )}
                      </span>
                      <span className="kbf-row-meta">{folder.path}</span>
                    </div>
                    {isSystem ? (
                      <span className="kbf-row-action-spacer" aria-hidden="true" />
                    ) : (
                      rowAction('folder', folder.id, folder.name)
                    )}
                  </div>
                )
              })}
              {searchResults.docs.map((doc) => {
                const isRenaming = renameState?.kind === 'doc' && renameState.id === doc.id
                const isSelected = selectedDocId === doc.id
                return (
                  <div
                    className={`kbf-row${isSelected ? ' selected' : ''}`}
                    key={doc.id}
                    style={{ paddingLeft: 10 }}
                    data-kb-row
                    data-kb-doc-id={doc.id}
                    onContextMenu={(e) => handleRowContextMenu(e, 'doc', doc.id)}
                  >
                    <div
                      className="kbf-row-main"
                      role="button"
                      tabIndex={0}
                      title={isEditableFile(doc.title) ? '双击编辑' : '双击查看'}
                      onClick={(e) => {
                        e.currentTarget.focus()
                        handleFileClick(doc)
                      }}
                      onDoubleClick={() => handleFileDoubleClick(doc)}
                    >
                      <span className="kbf-caret" />
                      <FileTypeBadge type={fileTypeFromTitle(doc.title)} />
                      {isRenaming ? renameInput() : <span className="kbf-row-name">{doc.title}</span>}
                      <span className="kbf-row-meta">
                        {doc.folderPath || '根目录'} · {timeText(doc.updatedAt)}
                      </span>
                    </div>
                    {rowAction('doc', doc.id, doc.title)}
                  </div>
                )
              })}
            </>
          )}
          </div>
        </div>
      )}

      {uploadOpen && (
        <ModalFrame title="添加文档" onClose={closeUpload} busy={busy}>
          <div
            className={`kbf-drop${dragOver ? ' over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={appendDroppedFiles}
          >
            <div className="kbf-drop-icon">⇪</div>
            <div>
              {uploadPaths.length
                ? `已拖入 ${uploadPaths.length} 个文件，可继续拖入`
                : '拖拽文件到这里，确认后上传'}
            </div>
            {!uploadPaths.length && (
              <div className="kbf-drop-actions">
                <button
                  type="button"
                  className="btn kbf-primary"
                  onClick={() => void pickUploadFiles()}
                  disabled={busy}
                >
                  选择文件
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void pickUploadFolder()}
                  disabled={busy}
                >
                  选择文件夹
                </button>
              </div>
            )}
            {busy && !uploadPaths.length && <div className="muted">正在处理…</div>}
          </div>
          {!!uploadPaths.length && (
            <>
              <div className="muted">即将上传（{uploadPaths.length} 个）</div>
              <div className="kbf-selected-files">
                {uploadPaths.map((file) => (
                  <div className="kbf-selected-file" key={file}>
                    <span>{fileNameFromPath(file)}</span>
                  </div>
                ))}
              </div>
              {busy && <div className="muted">正在检查同名文件…</div>}
              <div className="modal-actions">
                <button className="btn" onClick={closeUpload} disabled={busy}>
                  取消
                </button>
                <button
                  className="btn kbf-primary"
                  onClick={() => void confirmStagedUpload()}
                  disabled={busy}
                >
                  {busy ? '上传中…' : '确认上传'}
                </button>
              </div>
            </>
          )}
          {modalError && <div className="error">{modalError}</div>}
        </ModalFrame>
      )}

      {importConflict && (
        <ModalFrame title="确认覆盖文件" onClose={cancelImportConflict} busy={busy}>
          <p>同目录已有同名文件：</p>
          <div className="kbf-selected-files">
            {importConflict.conflicts.map((conflict) => (
              <div key={conflict.path} className="kbf-selected-file">
                <b>{conflict.filename}</b>
                {conflict.duplicateCount > 1 && (
                  <span className="muted">已有 {conflict.duplicateCount} 份，覆盖最新一份</span>
                )}
              </div>
            ))}
          </div>
          <p className="muted">覆盖会更新原文档内容、版本和索引；取消则本次不导入。</p>
          {modalError && <div className="error">{modalError}</div>}
          <div className="modal-actions">
            <button className="btn" onClick={cancelImportConflict} disabled={busy} autoFocus>
              取消
            </button>
            <button
              className="btn kbf-primary"
              onClick={() => void confirmImportConflict()}
              disabled={busy}
            >
              {busy ? '覆盖中…' : '覆盖'}
            </button>
          </div>
        </ModalFrame>
      )}

      {webOpen && (
        <ModalFrame title="添加链接" onClose={() => !busy && setWebOpen(false)} busy={busy}>
          <div className="kbf-form kbf-form-single">
            <Field label="网页地址">
              <input
                value={webUrl}
                onChange={(e) => setWebUrl(e.target.value)}
                placeholder="https://..."
              />
            </Field>
          </div>
          <p className="muted">抓取网页正文转成 Markdown 存成知识文件，来源和抓取内容一起保留。</p>
          {modalError && <div className="error">{modalError}</div>}
          <div className="modal-actions">
            <button className="btn" onClick={() => setWebOpen(false)} disabled={busy}>
              取消
            </button>
            <button className="btn kbf-primary" onClick={() => void runWeb()} disabled={busy}>
              {busy ? '抓取中…' : '抓取并保存'}
            </button>
          </div>
        </ModalFrame>
      )}

      {confirmState && (
        <ModalFrame
          title={confirmState.title}
          onClose={() => {
            if (!busy) {
              setConfirmState(null)
              setModalError('')
            }
          }}
          busy={busy}
        >
          <p>{confirmState.message}</p>
          {modalError && <div className="error">{modalError}</div>}
          <div className="modal-actions">
            <button
              className="btn"
              onClick={() => {
                if (!busy) {
                  setConfirmState(null)
                  setModalError('')
                }
              }}
              disabled={busy}
            >
              取消
            </button>
            <button className="btn danger" onClick={() => void runConfirm()} disabled={busy}>
              {busy ? '处理中…' : confirmState.label}
            </button>
          </div>
        </ModalFrame>
      )}

      {folderMerge && (
        <ModalFrame title="确认文件夹合并" onClose={cancelFolderMerge} busy={busy}>
          <p>此位置已有同名文件夹「{folderMerge.targetName}」。</p>
          <p>
            要把「{folderMerge.sourceName}」合并到「{folderMerge.targetPath || folderMerge.targetName}」吗？
          </p>
          <p className="muted">
            合并后来源文件夹会移除，里面的文件和子文件夹都会保留；同名子文件夹会继续合并，文档不会被覆盖。
          </p>
          {modalError && <div className="error">{modalError}</div>}
          <div className="modal-actions">
            <button className="btn" onClick={cancelFolderMerge} disabled={busy} autoFocus>
              否
            </button>
            <button
              className="btn kbf-primary"
              onClick={() => void runFolderMerge()}
              disabled={busy}
            >
              {busy ? '合并中…' : '是'}
            </button>
          </div>
        </ModalFrame>
      )}

      {rowMenu &&
        createPortal(
          <div
            className="kbf-row-menu"
            role="menu"
            style={{
              left: Math.max(6, Math.min(rowMenu.x, window.innerWidth - 190)),
              top: Math.max(6, Math.min(rowMenu.y, window.innerHeight - 150))
            }}
          >
            <button
              type="button"
              role="menuitem"
              className="kbf-row-menu-item"
              onClick={() => {
                if (rowMenu.kind === 'folder' && menuFolder) {
                  beginRename('folder', menuFolder.id, menuFolder.name)
                } else if (rowMenu.kind === 'doc' && menuDoc) {
                  beginRename('doc', menuDoc.id, menuDoc.title)
                }
              }}
            >
              重命名
            </button>
            <div
              className="kbf-row-menu-wrap"
              onMouseEnter={() => setMoveMenuOpen(true)}
              onMouseLeave={() => setMoveMenuOpen(false)}
            >
              <button
                type="button"
                role="menuitem"
                className="kbf-row-menu-item"
                onClick={() => setMoveMenuOpen((value) => !value)}
              >
                <span>移动到</span>
                <span className="kbf-menu-arrow" aria-hidden="true">
                  ›
                </span>
              </button>
              {moveMenuOpen && (
                <div className={`kbf-row-submenu${menuTargetsOnLeft ? ' left' : ''}`} role="menu">
                  {menuTargets.length ? (
                    menuTargets.map((target) => (
                      <button
                        key={target.id || '__root__'}
                        type="button"
                        role="menuitem"
                        className="kbf-row-menu-item"
                        onClick={() => {
                          const item = rowMenu
                          closeRowMenu()
                          void moveItem(item.kind, item.id, target.id)
                        }}
                      >
                        {target.label}
                      </button>
                    ))
                  ) : (
                    <div className="kbf-row-menu-empty">没有其他位置</div>
                  )}
                </div>
              )}
            </div>
            <div className="kbf-row-menu-sep" />
            <button
              type="button"
              role="menuitem"
              className="kbf-row-menu-item danger"
              onClick={() => {
                if (rowMenu.kind === 'folder' && menuFolder) requestDeleteFolder(menuFolder)
                else if (rowMenu.kind === 'doc' && menuDoc) requestDeleteDoc(menuDoc)
              }}
            >
              删除
            </button>
          </div>,
          document.body
        )}

      {error && (
        <ModalFrame title="提示" onClose={() => setError('')} busy={false}>
          <div className="error">{error}</div>
          <div className="modal-actions">
            <button className="btn kbf-primary" onClick={() => setError('')} autoFocus>
              知道了
            </button>
          </div>
        </ModalFrame>
      )}
    </div>
  )
}
