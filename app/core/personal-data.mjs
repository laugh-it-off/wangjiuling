import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import AdmZip from 'adm-zip'

const require = createRequire(import.meta.url)

export const PERSONAL_DATA_FORMAT = 'wangjiuling-personal-data'
export const PERSONAL_DATA_VERSION = 1
export const PENDING_IMPORT_FILE = 'pending-import.json'
export const SECRETS_FILE = 'secrets.json'
export const PAYLOAD_PREFIX = 'payload/'

const SECTION_DEFS = [
  { key: 'config', label: '设置与提示词', defaultSelected: true },
  { key: 'models', label: '模型与供应商配置', defaultSelected: true },
  { key: 'apiKeys', label: '模型 API 密钥', defaultSelected: true, requires: 'models' },
  { key: 'permissions', label: '权限与白名单', defaultSelected: true },
  { key: 'persona', label: '人设', defaultSelected: true },
  { key: 'memory', label: '聊天记录与记忆', defaultSelected: true },
  { key: 'knowledge', label: '知识库', defaultSelected: true },
  { key: 'stickers', label: '表情包', defaultSelected: true },
  { key: 'appCatalog', label: '应用目录', defaultSelected: false },
  { key: 'runs', label: '运行记录、截图和录屏', defaultSelected: false },
  { key: 'logs', label: '日志', defaultSelected: false }
]

export const DATA_SECTIONS = SECTION_DEFS.map((item) => ({ ...item }))
const SECTION_KEYS = new Set(SECTION_DEFS.map((item) => item.key))
const SECTION_LABELS = new Map(SECTION_DEFS.map((item) => [item.key, item.label]))
const CONFIG_FILES = ['config.json', 'prompts.json', 'web-tool-usage.json']
const MEMORY_SIDECARS = ['memory.db', 'memory.db-wal', 'memory.db-shm', 'memory.db-journal']
const DIRECTORY_SECTIONS = {
  persona: 'persona',
  knowledge: 'knowledge',
  stickers: 'stickers',
  appCatalog: 'app-catalog',
  runs: 'runs',
  logs: 'logs'
}
const KNOWLEDGE_DB_SKIP = new Set(['knowledge.db', 'knowledge.db-wal', 'knowledge.db-shm', 'knowledge.db-journal'])

const KDF = {
  name: 'scrypt',
  n: 32768,
  r: 8,
  p: 1,
  keyLength: 32,
  maxmem: 128 * 1024 * 1024
}
const SECRET_BOX_FORMAT = 'feiyu-secrets'
const SECRET_BOX_VERSION = 1

function pad(value) {
  return String(value).padStart(2, '0')
}

function localTimestamp(date = new Date()) {
  return (
    date.getFullYear() +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    '-' +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  )
}

export class DataTransferError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'DataTransferError'
    this.code = code
  }
}

function fail(code, message) {
  throw new DataTransferError(code, message)
}

export function defaultPersonalDataOptions() {
  return Object.fromEntries(SECTION_DEFS.map((item) => [item.key, item.defaultSelected]))
}

export function normalizePersonalDataOptions(input) {
  const src = input && typeof input === 'object' ? input : {}
  const options = {}
  for (const item of SECTION_DEFS) {
    options[item.key] = typeof src[item.key] === 'boolean' ? src[item.key] : item.defaultSelected
  }
  if (!options.models) options.apiKeys = false
  return options
}

export function sectionLabel(key) {
  return SECTION_LABELS.get(key) || String(key || '')
}

function cloneJson(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function safeRelativePath(rel) {
  const raw = String(rel || '').replace(/\\/g, '/')
  if (!raw || raw.startsWith('/') || raw.includes('\0') || /^[a-zA-Z]:/.test(raw)) {
    fail('DATA_ARCHIVE_INVALID', '导出包里有不安全的文件路径')
  }
  const parts = raw.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    fail('DATA_ARCHIVE_INVALID', '导出包里有不安全的文件路径')
  }
  return parts.join('/')
}

function sectionForPayloadRel(rel) {
  if (rel === SECRETS_FILE) return 'apiKeys'
  if (CONFIG_FILES.includes(rel)) return 'config'
  if (rel === 'models.json') return 'models'
  if (rel === 'permissions.json') return 'permissions'
  if (rel === 'memory.db') return 'memory'
  if (rel.startsWith('voice-messages/')) return 'memory'
  if (rel === 'skin-action-state.json') return 'memory'
  if (rel.startsWith('skins/')) return 'memory'
  for (const [section, dir] of Object.entries(DIRECTORY_SECTIONS)) {
    if (rel.startsWith(dir + '/')) return section
  }
  return ''
}

function validateSectionList(sections) {
  if (!Array.isArray(sections) || !sections.length) {
    fail('DATA_ARCHIVE_INVALID', '导出包没有声明要迁移的内容')
  }
  const seen = new Set()
  for (const item of sections) {
    const key = String(item || '')
    if (!SECTION_KEYS.has(key) || seen.has(key)) {
      fail('DATA_ARCHIVE_INVALID', '导出包包含未知的迁移项')
    }
    seen.add(key)
  }
  if (seen.has('apiKeys') && !seen.has('models')) {
    fail('DATA_ARCHIVE_INVALID', 'API 密钥必须和模型配置一起迁移')
  }
  return [...seen]
}

function selectedSections(options) {
  return SECTION_DEFS.filter((item) => options[item.key]).map((item) => item.key)
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  const fd = fs.openSync(filePath, 'r')
  const buffer = Buffer.alloc(1024 * 1024)
  try {
    let read = 0
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, read))
    }
  } finally {
    try {
      fs.closeSync(fd)
    } catch {}
  }
  return hash.digest('hex')
}

function walkFiles(root) {
  const out = []
  function walk(dir) {
    let entries = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) out.push(full)
    }
  }
  walk(root)
  return out.sort()
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

function readJsonIfExists(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

function readJsonStrict(filePath, message) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    fail('DATA_FILE_INVALID', message)
  }
}

function copyFileIfExists(from, to) {
  if (!fs.existsSync(from)) return false
  let st
  try {
    st = fs.statSync(from)
  } catch {
    return false
  }
  if (!st.isFile()) return false
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
  return true
}

function copyDirectory(from, to, skipName = () => false) {
  if (!fs.existsSync(from)) return false
  let st
  try {
    st = fs.statSync(from)
  } catch {
    return false
  }
  if (!st.isDirectory()) return false
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skipName(entry.name)) continue
    const src = path.join(from, entry.name)
    const dst = path.join(to, entry.name)
    if (entry.isDirectory()) copyDirectory(src, dst, skipName)
    else if (entry.isFile()) fs.copyFileSync(src, dst)
  }
  return true
}

function removePath(target) {
  try {
    fs.rmSync(target, { recursive: true, force: true })
  } catch {}
}

function copyPathIfExists(from, to) {
  if (!fs.existsSync(from)) return false
  const st = fs.statSync(from)
  if (st.isDirectory()) return copyDirectory(from, to)
  if (st.isFile()) return copyFileIfExists(from, to)
  return false
}

function snapshotSqlite(srcFile, destFile) {
  if (!fs.existsSync(srcFile)) return false
  const { DatabaseSync } = require('node:sqlite')
  fs.mkdirSync(path.dirname(destFile), { recursive: true })
  removePath(destFile)
  const source = new DatabaseSync(srcFile, { readOnly: true })
  try {
    source.exec(`VACUUM INTO '${String(destFile).replace(/'/g, "''")}'`)
  } catch (e) {
    fail('DATA_DB_SNAPSHOT_FAILED', '数据库快照失败：' + (e && e.message ? e.message : String(e)))
  } finally {
    try {
      source.close()
    } catch {}
  }
  return fs.existsSync(destFile)
}

export function sanitizeConfigForTransfer(value) {
  if (!isPlainObject(value)) return value
  const copy = cloneJson(value)
  delete copy.window
  delete copy.consoleWindow
  return copy
}

function providerHasSecret(provider) {
  return !!(provider && (provider.keyEnc || provider.keyPlain))
}

function readProviderSecret(provider, safeStorage) {
  if (provider.keyEnc) {
    if (safeStorage && typeof safeStorage.decryptString === 'function') {
      try {
        return String(safeStorage.decryptString(Buffer.from(String(provider.keyEnc), 'base64')) || '')
      } catch {}
    }
  }
  if (typeof provider.keyPlain === 'string' && provider.keyPlain) return provider.keyPlain
  return ''
}

function attachProviderSecret(provider, key, safeStorage) {
  const text = String(key || '')
  if (!text) return
  provider.keyTail = text.slice(-4)
  if (
    safeStorage &&
    typeof safeStorage.isEncryptionAvailable === 'function' &&
    safeStorage.isEncryptionAvailable() &&
    typeof safeStorage.encryptString === 'function'
  ) {
    try {
      provider.keyEnc = safeStorage.encryptString(text).toString('base64')
      delete provider.keyPlain
      return
    } catch {}
  }
  provider.keyPlain = text
  delete provider.keyEnc
}

function prepareModelsForExport(raw, includeKeys, safeStorage) {
  const config = cloneJson(raw)
  const providers = Array.isArray(config.providers) ? config.providers : []
  const providerKeys = {}
  const warnings = []
  for (const provider of providers) {
    if (!provider || typeof provider !== 'object') continue
    const id = String(provider.id || '')
    if (includeKeys && providerHasSecret(provider)) {
      const key = readProviderSecret(provider, safeStorage)
      if (key && id) providerKeys[id] = key
      else if (id) warnings.push(`${id} 的 API 密钥无法读取，未导出`)
    }
    delete provider.keyEnc
    delete provider.keyPlain
    delete provider.keyTail
  }
  return { config, providerKeys, warnings }
}

function mergeProviderKeys(importedConfig, providerKeys, localConfig, safeStorage) {
  const config = cloneJson(importedConfig)
  const providers = Array.isArray(config.providers) ? config.providers : []
  const localProviders = new Map()
  for (const provider of Array.isArray(localConfig?.providers) ? localConfig.providers : []) {
    if (provider && provider.id) localProviders.set(String(provider.id), provider)
  }
  for (const provider of providers) {
    if (!provider || typeof provider !== 'object') continue
    const id = String(provider.id || '')
    delete provider.keyEnc
    delete provider.keyPlain
    delete provider.keyTail
    const incoming = id && providerKeys ? providerKeys[id] : ''
    if (incoming) {
      attachProviderSecret(provider, incoming, safeStorage)
      continue
    }
    const old = id ? localProviders.get(id) : null
    if (!old) continue
    if (old.keyEnc) provider.keyEnc = old.keyEnc
    if (old.keyPlain) provider.keyPlain = old.keyPlain
    if (old.keyTail) provider.keyTail = old.keyTail
  }
  return config
}

function encryptSecretBox(providerKeys, passphrase) {
  const secret = String(passphrase || '')
  const salt = crypto.randomBytes(16)
  const iv = crypto.randomBytes(12)
  const key = crypto.scryptSync(secret, salt, KDF.keyLength, {
    N: KDF.n,
    r: KDF.r,
    p: KDF.p,
    maxmem: KDF.maxmem
  })
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const plain = Buffer.from(JSON.stringify({ version: 1, providers: providerKeys }), 'utf8')
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()])
  return {
    format: SECRET_BOX_FORMAT,
    version: SECRET_BOX_VERSION,
    kdf: KDF.name,
    kdfParams: { n: KDF.n, r: KDF.r, p: KDF.p, keyLength: KDF.keyLength },
    cipher: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: ciphertext.toString('base64')
  }
}

function decryptSecretBox(box, passphrase) {
  if (!isPlainObject(box) || box.format !== SECRET_BOX_FORMAT) {
    fail('DATA_ARCHIVE_INVALID', '导出包里的密钥数据格式不正确')
  }
  if (Number(box.version) !== SECRET_BOX_VERSION) {
    fail('DATA_ARCHIVE_VERSION_UNSUPPORTED', '导出包的密钥数据版本不受支持')
  }
  const p = isPlainObject(box.kdfParams) ? box.kdfParams : {}
  const n = Number(p.n)
  const r = Number(p.r)
  const pi = Number(p.p)
  const keyLength = Number(p.keyLength)
  if (
    box.kdf !== 'scrypt' ||
    !Number.isInteger(n) ||
    n < 1024 ||
    n > 1048576 ||
    !Number.isInteger(r) ||
    r < 1 ||
    r > 32 ||
    !Number.isInteger(pi) ||
    pi < 1 ||
    pi > 8 ||
    !Number.isInteger(keyLength) ||
    keyLength < 16 ||
    keyLength > 64
  ) {
    fail('DATA_ARCHIVE_INVALID', '导出包的密钥加密参数不正确')
  }
  let key
  try {
    key = crypto.scryptSync(String(passphrase || ''), Buffer.from(String(box.salt || ''), 'base64'), keyLength, {
      N: n,
      r,
      p: pi,
      maxmem: KDF.maxmem
    })
  } catch {
    fail('DATA_PASSPHRASE_INVALID', '导出口令不正确，或导出包已损坏')
  }
  try {
    const iv = Buffer.from(String(box.iv || ''), 'base64')
    const tag = Buffer.from(String(box.tag || ''), 'base64')
    const ciphertext = Buffer.from(String(box.data || ''), 'base64')
    if (iv.length !== 12 || tag.length !== 16 || !ciphertext.length) throw new Error('bad encrypted data')
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    const parsed = JSON.parse(plain)
    if (!isPlainObject(parsed) || !isPlainObject(parsed.providers)) throw new Error('bad secret payload')
    const providers = {}
    for (const [id, secret] of Object.entries(parsed.providers)) {
      if (typeof id === 'string' && id && typeof secret === 'string' && secret) providers[id] = secret
    }
    return providers
  } catch {
    fail('DATA_PASSPHRASE_INVALID', '导出口令不正确，或导出包已损坏')
  }
}

function validateArchive(filePath, passphrase) {
  let zip
  try {
    zip = new AdmZip(filePath)
  } catch {
    fail('DATA_ARCHIVE_INVALID', '不是有效的个人数据导出包')
  }
  const manifestEntry = zip.getEntry('manifest.json')
  if (!manifestEntry) fail('DATA_ARCHIVE_INVALID', '导出包缺少 manifest.json')
  let manifest
  try {
    manifest = JSON.parse(manifestEntry.getData().toString('utf8'))
  } catch {
    fail('DATA_ARCHIVE_INVALID', '导出包的 manifest.json 无法解析')
  }
  if (!isPlainObject(manifest) || manifest.format !== PERSONAL_DATA_FORMAT) {
    fail('DATA_ARCHIVE_INVALID', '这不是王久灵的个人数据导出包')
  }
  const version = Number(manifest.version)
  if (!Number.isInteger(version) || version < 1) {
    fail('DATA_ARCHIVE_INVALID', '导出包版本不正确')
  }
  if (version > PERSONAL_DATA_VERSION) {
    fail('DATA_ARCHIVE_VERSION_UNSUPPORTED', '导出包来自更新的版本，请先升级桌宠再导入')
  }
  const sections = validateSectionList(manifest.sections)
  const sectionSet = new Set(sections)
  const records = Array.isArray(manifest.files) ? manifest.files : []
  const fileMap = new Map()
  for (const record of records) {
    if (!isPlainObject(record) || typeof record.path !== 'string') {
      fail('DATA_ARCHIVE_INVALID', '导出包的文件清单不正确')
    }
    const full = safeRelativePath(record.path)
    if (!full.startsWith(PAYLOAD_PREFIX)) {
      fail('DATA_ARCHIVE_INVALID', '导出包里有不在 payload 目录的文件')
    }
    const rel = safeRelativePath(full.slice(PAYLOAD_PREFIX.length))
    const section = sectionForPayloadRel(rel)
    if (!section) fail('DATA_ARCHIVE_INVALID', '导出包里有未知的数据文件')
    if (!sectionSet.has(section)) {
      fail('DATA_ARCHIVE_INVALID', '导出包里有未选中的迁移内容')
    }
    if (section === 'apiKeys' && !sectionSet.has('models')) {
      fail('DATA_ARCHIVE_INVALID', 'API 密钥必须和模型配置一起导入')
    }
    if (fileMap.has(full)) fail('DATA_ARCHIVE_INVALID', '导出包里有重复的文件记录')
    const size = Number(record.size)
    if (!Number.isInteger(size) || size < 0 || !/^[a-f0-9]{64}$/i.test(String(record.sha256 || ''))) {
      fail('DATA_ARCHIVE_INVALID', '导出包的文件校验信息不正确')
    }
    fileMap.set(full, { full, rel, section, size, sha256: String(record.sha256).toLowerCase() })
  }

  const entries = new Map()
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue
    const name = String(entry.entryName || '').replace(/\\/g, '/')
    if (name === 'manifest.json') continue
    if (!fileMap.has(name)) {
      fail('DATA_ARCHIVE_INVALID', '导出包里有多余的文件')
    }
    entries.set(name, entry)
  }
  for (const full of fileMap.keys()) {
    if (!entries.has(full)) fail('DATA_ARCHIVE_INVALID', '导出包缺少文件')
  }

  let totalBytes = 0
  const fileData = new Map()
  for (const [full, record] of fileMap) {
    const entry = entries.get(full)
    let data
    try {
      data = entry.getData()
    } catch {
      fail('DATA_ARCHIVE_INVALID', '导出包里的文件无法读取')
    }
    if (data.length !== record.size || sha256(data) !== record.sha256) {
      fail('DATA_ARCHIVE_INVALID', '导出包已损坏：文件校验失败')
    }
    totalBytes += data.length
    fileData.set(full, data)
  }

  const requiresPassphrase = entries.has(PAYLOAD_PREFIX + SECRETS_FILE)
  let providerKeys = null
  if (requiresPassphrase) {
    if (!String(passphrase || '')) {
      fail('DATA_PASSPHRASE_REQUIRED', '这个导出包包含 API 密钥，请输入导出口令')
    }
    const secretData = fileData.get(PAYLOAD_PREFIX + SECRETS_FILE)
    let box
    try {
      box = JSON.parse(secretData.toString('utf8'))
    } catch {
      fail('DATA_ARCHIVE_INVALID', '导出包里的密钥数据无法解析')
    }
    providerKeys = decryptSecretBox(box, passphrase)
  }

  return {
    zip,
    manifest,
    sections,
    records: records.map((record) => {
      const full = String(record.path)
      return { ...fileMap.get(full), data: fileData.get(full) }
    }),
    entries,
    requiresPassphrase,
    providerKeys,
    totalBytes
  }
}

export function inspectPersonalDataArchive(filePath, { passphrase = '' } = {}) {
  const checked = validateArchive(filePath, passphrase)
  const labels = checked.sections.map(sectionLabel)
  return {
    manifest: checked.manifest,
    sections: checked.sections,
    labels,
    fileCount: checked.records.length,
    totalBytes: checked.totalBytes,
    requiresPassphrase: checked.requiresPassphrase,
    providerKeyCount: checked.providerKeys ? Object.keys(checked.providerKeys).length : 0,
    appVersion: String(checked.manifest.appVersion || ''),
    exportedAt: String(checked.manifest.exportedAt || '')
  }
}

function stageDirectory(dataDir) {
  const root = path.join(dataDir, 'tmp')
  fs.mkdirSync(root, { recursive: true })
  return fs.mkdtempSync(path.join(root, 'import-'))
}

function extractSelectedFiles(checked, stageDir) {
  const payloadDir = path.join(stageDir, 'payload')
  fs.mkdirSync(payloadDir, { recursive: true })
  for (const record of checked.records) {
    if (record.rel === SECRETS_FILE) continue
    const dest = path.join(payloadDir, ...record.rel.split('/'))
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, record.data)
  }
  return payloadDir
}

function prepareConfigImport(payloadDir) {
  const file = path.join(payloadDir, 'config.json')
  if (!fs.existsSync(file)) return
  const value = readJsonStrict(file, 'config.json 无法解析')
  writeJson(file, sanitizeConfigForTransfer(value))
}

function prepareModelsImport({ payloadDir, dataDir, providerKeys, safeStorage }) {
  const file = path.join(payloadDir, 'models.json')
  const imported = fs.existsSync(file) ? readJsonStrict(file, 'models.json 无法解析') : null
  if (providerKeys && Object.keys(providerKeys).length && !imported) {
    fail('DATA_ARCHIVE_INVALID', '导出包包含 API 密钥但缺少模型配置')
  }
  if (!imported) return
  const local = readJsonIfExists(path.join(dataDir, 'models.json'))
  const merged = mergeProviderKeys(imported, providerKeys || {}, local, safeStorage)
  writeJson(file, merged)
}

export function stagePersonalDataImport({
  filePath,
  dataDir,
  passphrase = '',
  safeStorage = null,
  appVersion = ''
}) {
  const checked = validateArchive(filePath, passphrase)
  const stageDir = stageDirectory(dataDir)
  try {
    const payloadDir = extractSelectedFiles(checked, stageDir)
    prepareConfigImport(payloadDir)
    if (checked.sections.includes('models')) {
      prepareModelsImport({
        payloadDir,
        dataDir,
        providerKeys: checked.providerKeys || {},
        safeStorage
      })
    }
    return {
      sections: checked.sections,
      labels: checked.sections.map(sectionLabel),
      requiresPassphrase: checked.requiresPassphrase,
      providerKeyCount: checked.providerKeys ? Object.keys(checked.providerKeys).length : 0,
      stageDir,
      manifest: { ...checked.manifest, appVersion: checked.manifest.appVersion || appVersion }
    }
  } catch (e) {
    removePath(stageDir)
    throw e
  }
}

export function writePendingImport(dataDir, { stageDir, sections }) {
  const markerFile = path.join(dataDir, PENDING_IMPORT_FILE)
  const rel = path.relative(dataDir, stageDir)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    fail('DATA_IMPORT_INVALID', '导入临时目录不在数据目录内')
  }
  const marker = {
    version: 1,
    createdAt: new Date().toISOString(),
    stageDir: rel.split(path.sep).join('/'),
    sections: validateSectionList(sections)
  }
  writeJson(markerFile + '.tmp', marker)
  try {
    fs.rmSync(markerFile, { force: true })
  } catch {}
  fs.renameSync(markerFile + '.tmp', markerFile)
  return markerFile
}

function backupPathList(section) {
  if (section === 'config') return CONFIG_FILES.map((name) => ({ rel: name, kind: 'file' }))
  if (section === 'models') return [{ rel: 'models.json', kind: 'file' }]
  if (section === 'permissions') return [{ rel: 'permissions.json', kind: 'file' }]
  if (section === 'memory') {
    return [
      ...MEMORY_SIDECARS.map((name) => ({ rel: name, kind: 'file' })),
      { rel: 'voice-messages', kind: 'dir' },
      { rel: 'skins', kind: 'dir' },
      { rel: 'skin-action-state.json', kind: 'file' }
    ]
  }
  if (section === 'apiKeys') return []
  if (section === 'persona') return [{ rel: 'persona', kind: 'dir' }]
  if (section === 'knowledge') return [{ rel: 'knowledge', kind: 'dir' }]
  if (section === 'stickers') return [{ rel: 'stickers', kind: 'dir' }]
  if (section === 'appCatalog') return [{ rel: 'app-catalog', kind: 'dir' }]
  if (section === 'runs') return [{ rel: 'runs', kind: 'dir' }]
  if (section === 'logs') return [{ rel: 'logs', kind: 'dir' }]
  return []
}

function backupSections(dataDir, backupDir, sections) {
  for (const section of sections) {
    for (const item of backupPathList(section)) {
      const from = path.join(dataDir, item.rel)
      const to = path.join(backupDir, item.rel)
      if (!fs.existsSync(from)) continue
      copyPathIfExists(from, to)
    }
  }
}

function restoreSections(dataDir, backupDir, sections) {
  let restored = true
  for (const section of sections) {
    for (const item of backupPathList(section)) {
      const target = path.join(dataDir, item.rel)
      const from = path.join(backupDir, item.rel)
      try {
        removePath(target)
        if (fs.existsSync(from)) copyPathIfExists(from, target)
      } catch {
        restored = false
      }
    }
  }
  return restored
}

function applySections(dataDir, stageDir, sections) {
  const payloadDir = path.join(stageDir, 'payload')
  for (const section of sections) {
    for (const item of backupPathList(section)) {
      if (item.kind === 'file' && section === 'memory' && item.rel !== 'memory.db') {
        removePath(path.join(dataDir, item.rel))
      }
    }
    if (section === 'config') {
      for (const name of CONFIG_FILES) removePath(path.join(dataDir, name))
      for (const name of CONFIG_FILES) copyFileIfExists(path.join(payloadDir, name), path.join(dataDir, name))
      continue
    }
    if (section === 'models') {
      removePath(path.join(dataDir, 'models.json'))
      copyFileIfExists(path.join(payloadDir, 'models.json'), path.join(dataDir, 'models.json'))
      continue
    }
    if (section === 'permissions') {
      removePath(path.join(dataDir, 'permissions.json'))
      copyFileIfExists(path.join(payloadDir, 'permissions.json'), path.join(dataDir, 'permissions.json'))
      continue
    }
    if (section === 'memory') {
      for (const name of MEMORY_SIDECARS) removePath(path.join(dataDir, name))
      copyFileIfExists(path.join(payloadDir, 'memory.db'), path.join(dataDir, 'memory.db'))
      removePath(path.join(dataDir, 'voice-messages'))
      copyDirectory(path.join(payloadDir, 'voice-messages'), path.join(dataDir, 'voice-messages'))
      removePath(path.join(dataDir, 'skins'))
      copyDirectory(path.join(payloadDir, 'skins'), path.join(dataDir, 'skins'))
      removePath(path.join(dataDir, 'skin-action-state.json'))
      copyFileIfExists(path.join(payloadDir, 'skin-action-state.json'), path.join(dataDir, 'skin-action-state.json'))
      continue
    }
    if (section === 'apiKeys') continue
    const dir = DIRECTORY_SECTIONS[section]
    if (!dir) continue
    const target = path.join(dataDir, dir)
    removePath(target)
    copyDirectory(path.join(payloadDir, dir), target)
  }
}

export function applyPendingImport(dataDir) {
  const markerFile = path.join(dataDir, PENDING_IMPORT_FILE)
  if (!fs.existsSync(markerFile)) return { applied: false }
  let marker
  try {
    marker = JSON.parse(fs.readFileSync(markerFile, 'utf8'))
  } catch {
    removePath(markerFile)
    return { applied: false, error: '导入标记无法解析，已取消' }
  }
  let stageDir = ''
  try {
    if (!isPlainObject(marker) || Number(marker.version) !== 1) throw new Error('导入标记版本不正确')
    const sections = validateSectionList(marker.sections)
    const rel = safeRelativePath(marker.stageDir)
    stageDir = path.resolve(dataDir, rel)
    const dataRoot = path.resolve(dataDir)
    if (stageDir !== dataRoot && !stageDir.startsWith(dataRoot + path.sep)) {
      throw new Error('导入临时目录不在数据目录内')
    }
    if (!fs.existsSync(path.join(stageDir, 'payload'))) throw new Error('导入临时文件缺失')
    const backupDir = path.join(
      dataDir,
      'backups',
      'import-' + localTimestamp()
    )
    fs.mkdirSync(backupDir, { recursive: true })
    backupSections(dataDir, backupDir, sections)
    try {
      applySections(dataDir, stageDir, sections)
    } catch (e) {
      restoreSections(dataDir, backupDir, sections)
      throw e
    }
    removePath(stageDir)
    removePath(markerFile)
    return { applied: true, backupDir, sections }
  } catch (e) {
    try {
      removePath(markerFile)
      if (stageDir) removePath(stageDir)
    } catch {}
    return { applied: false, error: e && e.message ? e.message : String(e) }
  }
}

/** 导出个人数据：文件、数据和校验清单一起写成一个 zip。 */
export function exportPersonalData({
  dataDir,
  tmpDir,
  outFile,
  options,
  passphrase = '',
  safeStorage = null,
  appVersion = '',
  now = new Date()
}) {
  const normalized = normalizePersonalDataOptions(options)
  const sections = selectedSections(normalized)
  if (!sections.length) fail('DATA_NOTHING_SELECTED', '没有选择要导出的内容')
  if (!outFile) fail('DATA_FILE_REQUIRED', '没有选择导出文件路径')
  const workRoot = String(tmpDir || path.join(dataDir, 'tmp'))
  fs.mkdirSync(workRoot, { recursive: true })
  const stageDir = fs.mkdtempSync(path.join(workRoot, 'export-'))
  const warnings = []
  try {
    const payloadDir = path.join(stageDir, 'payload')
    fs.mkdirSync(payloadDir, { recursive: true })
    const selected = new Set(sections)

    if (selected.has('config')) {
      const configFile = path.join(dataDir, 'config.json')
      if (fs.existsSync(configFile)) {
        try {
          writeJson(path.join(payloadDir, 'config.json'), sanitizeConfigForTransfer(readJsonStrict(configFile, 'config.json 无法解析')))
        } catch {
          copyFileIfExists(configFile, path.join(payloadDir, 'config.json'))
          warnings.push('config.json 解析失败，已原样导出')
        }
      }
      copyFileIfExists(path.join(dataDir, 'prompts.json'), path.join(payloadDir, 'prompts.json'))
      copyFileIfExists(path.join(dataDir, 'web-tool-usage.json'), path.join(payloadDir, 'web-tool-usage.json'))
    }

    let providerKeys = {}
    if (selected.has('models')) {
      const modelsFile = path.join(dataDir, 'models.json')
      if (fs.existsSync(modelsFile)) {
        const raw = readJsonStrict(modelsFile, 'models.json 无法解析')
        const prepared = prepareModelsForExport(raw, normalized.apiKeys, safeStorage)
        writeJson(path.join(payloadDir, 'models.json'), prepared.config)
        providerKeys = prepared.providerKeys
        warnings.push(...prepared.warnings)
      }
    }
    if (normalized.apiKeys && Object.keys(providerKeys).length) {
      if (!String(passphrase || '')) {
        fail('DATA_PASSPHRASE_REQUIRED', '这个导出包含 API 密钥，请设置导出口令')
      }
      writeJson(path.join(payloadDir, SECRETS_FILE), encryptSecretBox(providerKeys, passphrase))
    }

    if (selected.has('permissions')) {
      copyFileIfExists(path.join(dataDir, 'permissions.json'), path.join(payloadDir, 'permissions.json'))
    }
    if (selected.has('memory')) {
      snapshotSqlite(path.join(dataDir, 'memory.db'), path.join(payloadDir, 'memory.db'))
      copyDirectory(path.join(dataDir, 'voice-messages'), path.join(payloadDir, 'voice-messages'))
      copyDirectory(path.join(dataDir, 'skins'), path.join(payloadDir, 'skins'))
      copyFileIfExists(path.join(dataDir, 'skin-action-state.json'), path.join(payloadDir, 'skin-action-state.json'))
    }
    if (selected.has('knowledge')) {
      const source = path.join(dataDir, 'knowledge')
      if (fs.existsSync(source)) {
        copyDirectory(source, path.join(payloadDir, 'knowledge'), (name) => KNOWLEDGE_DB_SKIP.has(name))
        snapshotSqlite(path.join(source, 'knowledge.db'), path.join(payloadDir, 'knowledge', 'knowledge.db'))
      }
    }
    for (const [section, dir] of Object.entries(DIRECTORY_SECTIONS)) {
      if (section === 'knowledge' || !selected.has(section)) continue
      copyDirectory(path.join(dataDir, dir), path.join(payloadDir, dir))
    }

    const payloadFiles = walkFiles(payloadDir)
    const manifestFiles = payloadFiles.map((file) => {
      const fullPath = path.relative(stageDir, file).split(path.sep).join('/')
      return {
        path: fullPath,
        size: fs.statSync(file).size,
        sha256: sha256File(file)
      }
    })
    const requiresPassphrase = manifestFiles.some((item) => item.path === PAYLOAD_PREFIX + SECRETS_FILE)
    const manifest = {
      format: PERSONAL_DATA_FORMAT,
      version: PERSONAL_DATA_VERSION,
      appVersion: String(appVersion || ''),
      exportedAt: now instanceof Date ? now.toISOString() : new Date(now).toISOString(),
      platform: process.platform,
      sections,
      requiresPassphrase,
      files: manifestFiles
    }
    writeJson(path.join(stageDir, 'manifest.json'), manifest)

    const zip = new AdmZip()
    for (const item of manifestFiles) {
      const local = path.join(stageDir, ...item.path.split('/'))
      const relDir = path.posix.dirname(item.path)
      zip.addLocalFile(local, relDir === '.' ? '' : relDir, path.posix.basename(item.path))
    }
    zip.addLocalFile(path.join(stageDir, 'manifest.json'))
    const tempOut = outFile + '.tmp'
    removePath(tempOut)
    zip.writeZip(tempOut)
    removePath(outFile)
    fs.renameSync(tempOut, outFile)
    return {
      ok: true,
      filePath: outFile,
      sections,
      labels: sections.map(sectionLabel),
      fileCount: manifestFiles.length,
      totalBytes: manifestFiles.reduce((sum, item) => sum + item.size, 0),
      requiresPassphrase,
      providerKeyCount: requiresPassphrase ? Object.keys(providerKeys).length : 0,
      warnings
    }
  } finally {
    removePath(stageDir)
  }
}
