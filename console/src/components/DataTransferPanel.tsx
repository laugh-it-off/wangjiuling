import { useState } from 'react'
import { api, type PersonalDataExportOptions } from '../api'
import { useEscapeKey } from '../hooks/useEscapeKey'

type ExportGroupKey =
  | 'chatMemory'
  | 'persona'
  | 'knowledge'
  | 'model'
  | 'settings'
  | 'stickers'
  | 'runs'
  | 'logs'

type ExportGroups = Record<ExportGroupKey, boolean>

const DEFAULT_GROUPS: ExportGroups = {
  chatMemory: true,
  persona: true,
  knowledge: true,
  model: true,
  settings: true,
  stickers: true,
  runs: false,
  logs: false
}

const GROUPS: Array<{ key: ExportGroupKey; label: string }> = [
  { key: 'chatMemory', label: '聊天记录与记忆' },
  { key: 'stickers', label: '表情包' },
  { key: 'knowledge', label: '知识库' },
  { key: 'model', label: '模型配置' },
  { key: 'persona', label: '人设' },
  { key: 'settings', label: '设置' },
  { key: 'runs', label: '运行记录' },
  { key: 'logs', label: '日志' }
]

function toExportOptions(groups: ExportGroups): PersonalDataExportOptions {
  return {
    config: groups.settings,
    models: groups.model,
    apiKeys: groups.model,
    permissions: groups.settings,
    persona: groups.persona,
    memory: groups.chatMemory,
    knowledge: groups.knowledge,
    stickers: groups.stickers,
    appCatalog: false,
    runs: groups.runs,
    logs: groups.logs
  }
}

interface ImportCandidate {
  filePath: string
  sections: string[]
}

const SECTION_MODULE_LABELS: Record<string, string> = {
  config: '设置',
  permissions: '设置',
  models: '模型配置',
  apiKeys: '模型配置',
  persona: '人设',
  memory: '聊天记录与记忆',
  knowledge: '知识库',
  stickers: '表情包',
  appCatalog: '应用目录',
  runs: '运行记录',
  logs: '日志'
}

const MODULE_ORDER = GROUPS.map((item) => item.label)

function replacedModules(sections: string[]): string[] {
  const selected = new Set<string>()
  for (const section of sections) {
    const label = SECTION_MODULE_LABELS[section]
    if (label) selected.add(label)
  }
  const ordered = MODULE_ORDER.filter((label) => selected.has(label))
  if (selected.has('应用目录')) ordered.push('应用目录')
  return ordered
}

export default function DataTransferPanel({ notify }: { notify: (message: string) => void }) {
  const [groups, setGroups] = useState<ExportGroups>(DEFAULT_GROUPS)
  const [exportPassphrase, setExportPassphrase] = useState('')
  const [confirmPassphrase, setConfirmPassphrase] = useState('')
  const [showExportPassword, setShowExportPassword] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [importPassphrase, setImportPassphrase] = useState('')
  const [importCandidate, setImportCandidate] = useState<ImportCandidate | null>(null)
  const [dialog, setDialog] = useState<'export' | 'import' | null>(null)
  const [busy, setBusy] = useState<'export' | 'import' | 'apply' | ''>('')
  const [error, setError] = useState('')

  useEscapeKey(Boolean(dialog), closeDialog)

  function resetExportPassphrase() {
    setExportPassphrase('')
    setConfirmPassphrase('')
    setShowExportPassword(false)
    setPasswordOpen(false)
  }

  function openDialog(next: 'export' | 'import') {
    if (busy) return
    setError('')
    setImportCandidate(null)
    setDialog(next)
  }

  function closeDialog() {
    if (busy) return
    setDialog(null)
    setError('')
    resetExportPassphrase()
    setImportPassphrase('')
    setImportCandidate(null)
  }

  function setGroup(key: ExportGroupKey, checked: boolean) {
    setError('')
    setGroups((current) => ({ ...current, [key]: checked }))
    if (key === 'model' && !checked) resetExportPassphrase()
  }

  async function exportData() {
    if (busy) return
    setError('')
    if (groups.model) {
      if (!exportPassphrase) {
        setPasswordOpen(true)
        setError('导出模型配置需要设置导出口令')
        return
      }
      if (!showExportPassword && exportPassphrase !== confirmPassphrase) {
        setError('两次导出口令不一致')
        return
      }
    }
    setBusy('export')
    try {
      const result = await api.exportPersonalData(
        toExportOptions(groups),
        groups.model ? exportPassphrase : ''
      )
      if (result.canceled) return
      if (!result.ok) {
        if (result.needsPassphrase) setPasswordOpen(true)
        setError(
          result.needsPassphrase ? result.error || '请设置导出口令' : result.error || '导出失败'
        )
        return
      }
      setDialog(null)
      notify(
        '个人数据已导出' +
          (result.warnings && result.warnings.length ? `；警告：${result.warnings.join('；')}` : '')
      )
      resetExportPassphrase()
    } catch (e) {
      setError('导出失败：' + (e && (e as Error).message ? (e as Error).message : String(e)))
    } finally {
      setBusy('')
    }
  }

  async function pickImportData() {
    if (busy) return
    setError('')
    setBusy('import')
    try {
      const result = await api.pickPersonalDataImport(importPassphrase)
      if (result.canceled) return
      if (!result.ok) {
        setError(result.error || '读取导入包失败')
        return
      }
      if (!result.filePath) {
        setError('没有选择导入文件')
        return
      }
      setImportCandidate({
        filePath: result.filePath,
        sections: Array.isArray(result.sections) ? result.sections : []
      })
    } catch (e) {
      setError('读取导入包失败：' + (e && (e as Error).message ? (e as Error).message : String(e)))
    } finally {
      setBusy('')
    }
  }

  async function applyImportData() {
    if (busy || !importCandidate) return
    setError('')
    setBusy('apply')
    try {
      const result = await api.applyPersonalDataImport(importCandidate.filePath, importPassphrase)
      if (result.canceled) return
      if (!result.ok) {
        setError(result.error || '导入失败')
        return
      }
      setImportPassphrase('')
      setImportCandidate(null)
      setDialog(null)
      notify('导入包已准备，桌宠正在重启…')
    } catch (e) {
      setError('导入失败：' + (e && (e as Error).message ? (e as Error).message : String(e)))
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="panel data-transfer-panel">
      <h2>数据迁移</h2>
      <p className="hint">
        换电脑或重装时，可先导出个人数据包，之后再导入。
      </p>
      <div className="data-transfer-actions">
        <button
          className="btn primary"
          type="button"
          disabled={!!busy}
          onClick={() => openDialog('export')}
        >
          导出个人数据
        </button>
        <button
          className="btn danger"
          type="button"
          disabled={!!busy}
          onClick={() => openDialog('import')}
        >
          导入个人数据
        </button>
      </div>
      {dialog === 'export' && (
        <div className="modal-mask" onClick={closeDialog}>
          <div
            className="modal data-transfer-modal"
            role="dialog"
            aria-modal="true"
            aria-label="导出个人数据"
            onClick={(e) => e.stopPropagation()}
          >
            <h2>导出个人数据</h2>
            <p className="hint">
              选择要导出的内容；运行记录、截图、录屏和日志默认不导出。
            </p>
            <div className="data-transfer-options">
              {GROUPS.map((item) => (
                <label className="check" key={item.key}>
                  <input
                    type="checkbox"
                    checked={!!groups[item.key]}
                    onChange={(e) => setGroup(item.key, e.target.checked)}
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
            {groups.model && (
              <div className="data-transfer-passphrase">
                {!passwordOpen ? (
                  <button
                    className="btn"
                    type="button"
                    disabled={!!busy}
                    onClick={() => setPasswordOpen(true)}
                  >
                    设置口令
                  </button>
                ) : (
                  <>
                    <div className="data-transfer-secrets">
                      <label className="field-block">
                        <span>输入口令</span>
                        <input
                          className="text"
                          type={showExportPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={exportPassphrase}
                          onChange={(e) => {
                            setError('')
                            setExportPassphrase(e.target.value)
                          }}
                        />
                      </label>
                      {!showExportPassword && (
                        <label className="field-block">
                          <span>再次输入口令以确认</span>
                          <input
                            className="text"
                            type="password"
                            autoComplete="new-password"
                            value={confirmPassphrase}
                            onChange={(e) => {
                              setError('')
                              setConfirmPassphrase(e.target.value)
                            }}
                          />
                        </label>
                      )}
                    </div>
                    <div className="data-transfer-passphrase-tools">
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={showExportPassword}
                          onChange={(e) => {
                            setError('')
                            setShowExportPassword(e.target.checked)
                          }}
                        />
                        <span>显示密码</span>
                      </label>
                      <button
                        className="text-link"
                        type="button"
                        onClick={() => {
                          setError('')
                          resetExportPassphrase()
                        }}
                      >
                        不设置口令
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
            {error && <div className="error">{error}</div>}
            <div className="modal-actions">
              <button className="btn" type="button" disabled={!!busy} onClick={closeDialog}>
                取消
              </button>
              <button
                className="btn primary"
                type="button"
                disabled={!!busy}
                onClick={() => void exportData()}
              >
                {busy === 'export' ? '正在导出…' : '导出'}
              </button>
            </div>
          </div>
        </div>
      )}
      {dialog === 'import' && (
        <div className="modal-mask" onClick={closeDialog}>
          <div
            className="modal data-transfer-import-modal"
            role="dialog"
            aria-modal="true"
            aria-label="导入个人数据"
            onClick={(e) => e.stopPropagation()}
          >
            <h2>导入个人数据</h2>
            {importCandidate ? (
              <>
                <p>将替换以下内容：</p>
                <p className="data-transfer-replace-list">
                  {replacedModules(importCandidate.sections).join('、') || '未识别到内容'}
                </p>
                <p className="hint">导入前会自动备份当前数据，完成后桌宠会重启。</p>
              </>
            ) : (
              <>
                <p className="hint">
                  导入前会自动备份当前数据，完成后桌宠会重启；导出时包含 API 密钥才需要导入口令。
                </p>
                <label className="field-block">
                  <span>导入口令（导出时包含 API 密钥才需要）</span>
                  <input
                    className="text"
                    type="password"
                    autoComplete="current-password"
                    value={importPassphrase}
                    onChange={(e) => {
                      setError('')
                      setImportPassphrase(e.target.value)
                    }}
                  />
                </label>
              </>
            )}
            {error && <div className="error">{error}</div>}
            <div className="modal-actions">
              <button className="btn" type="button" disabled={!!busy} onClick={closeDialog}>
                取消
              </button>
              {importCandidate ? (
                <button
                  className="btn danger"
                  type="button"
                  disabled={!!busy}
                  onClick={() => void applyImportData()}
                >
                  {busy === 'apply' ? '正在导入…' : '导入并重启'}
                </button>
              ) : (
                <button
                  className="btn danger"
                  type="button"
                  disabled={!!busy}
                  onClick={() => void pickImportData()}
                >
                  {busy === 'import' ? '正在读取…' : '导入'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
