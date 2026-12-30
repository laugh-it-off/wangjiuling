import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import AdmZip from 'adm-zip'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DataTransferError,
  applyPendingImport,
  defaultPersonalDataOptions,
  exportPersonalData,
  inspectPersonalDataArchive,
  normalizePersonalDataOptions,
  stagePersonalDataImport,
  writePendingImport
} from '../app/core/personal-data.mjs'

function makeCodec(prefix: string) {
  return {
    isEncryptionAvailable: () => true,
    decryptString: (buffer: Buffer) => {
      const text = buffer.toString('utf8')
      if (!text.startsWith(prefix)) throw new Error('wrong key')
      return text.slice(prefix.length)
    },
    encryptString: (text: string) => Buffer.from(prefix + text, 'utf8')
  }
}

function json(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8')
}

function makeSqlite(file: string, rows: string[]) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT);')
  const insert = db.prepare('INSERT INTO notes(text) VALUES (?)')
  for (const row of rows) insert.run(row)
  db.close()
}

function makeSource(root: string) {
  const data = path.join(root, 'source-data')
  fs.mkdirSync(data, { recursive: true })
  json(path.join(data, 'config.json'), {
    skin: 'INTP',
    scale: 0.6,
    window: { x: 1, y: 2, width: 300, height: 400 },
    consoleWindow: { dx: 5, dy: 6 }
  })
  json(path.join(data, 'prompts.json'), { monologue: '自定义主动说话' })
  json(path.join(data, 'web-tool-usage.json'), { count: 2 })
  json(path.join(data, 'models.json'), {
    version: 2,
    modelEnabled: true,
    providers: [
      {
        id: 'p1',
        name: '供应商一',
        protocol: 'openai-completions',
        baseURL: 'https://example.test/v1',
        keyEnc: Buffer.from('source:sk-one', 'utf8').toString('base64'),
        keyTail: 'one'
      },
      {
        id: 'p2',
        name: '供应商二',
        protocol: 'openai-completions',
        baseURL: 'https://example.test/v1',
        keyPlain: 'sk-two',
        keyTail: 'two'
      }
    ],
    models: [{ id: 'p1/m1', providerId: 'p1', model: 'm1' }],
    routing: { online: 'p1/m1', local: '', visionOnline: '', visionLocal: '' }
  })
  json(path.join(data, 'permissions.json'), { version: 1, masterEnabled: true })
  json(path.join(data, 'persona', 'INTP', 'card.json'), { name: 'INTP' })
  json(path.join(data, 'stickers', 'dafeiyu', 'pack.json'), { name: '大肥鱼' })
  json(path.join(data, 'app-catalog', 'apps.json'), { apps: [] })
  json(path.join(data, 'runs', 'task-1', 'task.json'), { ok: true })
  json(path.join(data, 'logs', 'p0.log'), { notJson: true })
  json(path.join(data, 'skins', 'demo', 'skin.json'), {
    name: '演示形象',
    renderer: 'sprite'
  })
  fs.writeFileSync(path.join(data, 'skins', 'demo', 'idle.webm'), 'demo-action')
  json(path.join(data, 'skin-action-state.json'), {
    version: 1,
    fired: { 'demo:custom.moon:mid-autumn:2026-09-25': 123 }
  })
  makeSqlite(path.join(data, 'memory.db'), ['memory-one', 'memory-two'])
  makeSqlite(path.join(data, 'knowledge', 'knowledge.db'), ['doc-one'])
  fs.mkdirSync(path.join(data, 'knowledge', 'documents', 'kb-1'), { recursive: true })
  fs.writeFileSync(path.join(data, 'knowledge', 'documents', 'kb-1', 'v1.md'), '# 文档', 'utf8')
  return data
}

describe('personal data export/import', () => {
  let root = ''
  let source = ''

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(process.cwd(), '.tmp', `personal-data-test-${process.pid}-`))
    source = makeSource(root)
  })

  afterEach(() => {
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {}
  })

  it('uses optional sections with runs, recordings and logs off by default', () => {
    const defaults = defaultPersonalDataOptions()
    expect(defaults.models).toBe(true)
    expect(defaults.apiKeys).toBe(true)
    expect(defaults.runs).toBe(false)
    expect(defaults.logs).toBe(false)
    expect(defaults.appCatalog).toBe(false)
    expect(normalizePersonalDataOptions({ models: false, apiKeys: true }).apiKeys).toBe(false)
  })

  it('exports selected data, strips machine positions and provider secrets, and records key metadata', () => {
    const out = path.join(root, '个人数据.zip')
    const result = exportPersonalData({
      dataDir: source,
      tmpDir: path.join(root, 'tmp'),
      outFile: out,
      options: defaultPersonalDataOptions(),
      passphrase: 'correct-horse',
      safeStorage: makeCodec('source:'),
      appVersion: '0.1.0'
    })

    expect(result.ok).toBe(true)
    expect(result.sections).toContain('apiKeys')
    expect(result.sections).not.toContain('runs')
    expect(result.sections).not.toContain('logs')
    expect(result.sections).not.toContain('appCatalog')
    expect(result.requiresPassphrase).toBe(true)
    expect(result.providerKeyCount).toBe(2)

    const zip = new AdmZip(out)
    const config = JSON.parse(zip.readAsText('payload/config.json'))
    expect(config.skin).toBe('INTP')
    expect(config.window).toBeUndefined()
    expect(config.consoleWindow).toBeUndefined()

    const models = JSON.parse(zip.readAsText('payload/models.json'))
    for (const provider of models.providers) {
      expect(provider.keyEnc).toBeUndefined()
      expect(provider.keyPlain).toBeUndefined()
      expect(provider.keyTail).toBeUndefined()
    }

    expect(zip.getEntry('payload/persona/INTP/card.json')).toBeTruthy()
    expect(zip.getEntry('payload/stickers/dafeiyu/pack.json')).toBeTruthy()
    expect(zip.getEntry('payload/memory.db')).toBeTruthy()
    expect(zip.getEntry('payload/skins/demo/idle.webm')).toBeTruthy()
    expect(zip.getEntry('payload/skin-action-state.json')).toBeTruthy()
    expect(zip.getEntry('payload/knowledge/knowledge.db')).toBeTruthy()
    expect(zip.getEntry('payload/runs/task-1/task.json')).toBeNull()
    expect(zip.getEntry('payload/logs/p0.log')).toBeNull()
    expect(zip.getEntry('payload/app-catalog/apps.json')).toBeNull()

    const info = inspectPersonalDataArchive(out, { passphrase: 'correct-horse' })
    expect(info.labels).toContain('模型 API 密钥')
    expect(info.providerKeyCount).toBe(2)
    expect(info.requiresPassphrase).toBe(true)

    expect(() => inspectPersonalDataArchive(out)).toThrow(DataTransferError)
    expect(() => inspectPersonalDataArchive(out, { passphrase: 'wrong' })).toThrow(DataTransferError)
  })

  it('can export without API keys and without a passphrase', () => {
    const out = path.join(root, 'no-keys.zip')
    const result = exportPersonalData({
      dataDir: source,
      tmpDir: path.join(root, 'tmp'),
      outFile: out,
      options: normalizePersonalDataOptions({ apiKeys: false }),
      passphrase: '',
      safeStorage: makeCodec('source:')
    })
    expect(result.requiresPassphrase).toBe(false)
    expect(result.providerKeyCount).toBe(0)
    const zip = new AdmZip(out)
    expect(zip.getEntry('payload/secrets.json')).toBeNull()
    const info = inspectPersonalDataArchive(out)
    expect(info.requiresPassphrase).toBe(false)
  })

  it('requires a passphrase when keys are exported', () => {
    expect(() =>
      exportPersonalData({
        dataDir: source,
        tmpDir: path.join(root, 'tmp'),
        outFile: path.join(root, 'missing-pass.zip'),
        options: defaultPersonalDataOptions(),
        passphrase: '',
        safeStorage: makeCodec('source:')
      })
    ).toThrow(/口令/)
  })

  it('allows a short non-empty passphrase when keys are exported', () => {
    const out = path.join(root, 'short-pass.zip')
    const result = exportPersonalData({
      dataDir: source,
      tmpDir: path.join(root, 'tmp'),
      outFile: out,
      options: defaultPersonalDataOptions(),
      passphrase: 'x',
      safeStorage: makeCodec('source:')
    })
    expect(result.requiresPassphrase).toBe(true)
    expect(result.providerKeyCount).toBe(2)
    const info = inspectPersonalDataArchive(out, { passphrase: 'x' })
    expect(info.requiresPassphrase).toBe(true)
    expect(info.providerKeyCount).toBe(2)
  })

  it('stages and applies selected sections into a fresh data directory with backup', () => {
    const out = path.join(root, 'full.zip')
    exportPersonalData({
      dataDir: source,
      tmpDir: path.join(root, 'tmp'),
      outFile: out,
      options: defaultPersonalDataOptions(),
      passphrase: 'correct-horse',
      safeStorage: makeCodec('source:'),
      appVersion: '0.1.0'
    })

    const target = path.join(root, 'target-data')
    fs.mkdirSync(target, { recursive: true })
    json(path.join(target, 'config.json'), { skin: '旧形象', window: { old: true } })
    json(path.join(target, 'prompts.json'), { monologue: '旧提示' })
    json(path.join(target, 'models.json'), {
      version: 2,
      providers: [{ id: 'p1', keyEnc: 'old-key', keyTail: 'old' }],
      models: []
    })
    json(path.join(target, 'runs', 'keep', 'task.json'), { keep: true })
    json(path.join(target, 'app-catalog', 'apps.json'), { keep: true })
    json(path.join(target, 'logs', 'p0.log'), { keep: true })
    json(path.join(target, 'persona', 'old', 'card.json'), { keep: true })
    json(path.join(target, 'skins', 'old', 'skin.json'), { old: true })
    json(path.join(target, 'skin-action-state.json'), { old: true })
    makeSqlite(path.join(target, 'memory.db'), ['old-memory'])

    const targetCodec = makeCodec('target:')
    const staged = stagePersonalDataImport({
      filePath: out,
      dataDir: target,
      passphrase: 'correct-horse',
      safeStorage: targetCodec,
      appVersion: '0.1.0'
    })
    writePendingImport(target, staged)
    const applied = applyPendingImport(target)
    expect(applied.applied).toBe(true)
    expect(applied.backupDir && fs.existsSync(applied.backupDir)).toBe(true)
    expect(path.basename(applied.backupDir)).toMatch(/^import-\d{8}-\d{6}$/)

    const config = JSON.parse(fs.readFileSync(path.join(target, 'config.json'), 'utf8'))
    expect(config.skin).toBe('INTP')
    expect(config.window).toBeUndefined()
    const prompts = JSON.parse(fs.readFileSync(path.join(target, 'prompts.json'), 'utf8'))
    expect(prompts.monologue).toBe('自定义主动说话')
    const models = JSON.parse(fs.readFileSync(path.join(target, 'models.json'), 'utf8'))
    const p1 = models.providers.find((p: any) => p.id === 'p1')
    const p2 = models.providers.find((p: any) => p.id === 'p2')
    expect(Buffer.from(p1.keyEnc, 'base64').toString('utf8')).toBe('target:sk-one')
    expect(Buffer.from(p2.keyEnc, 'base64').toString('utf8')).toBe('target:sk-two')
    expect(p1.keyTail).toBe('-one')
    expect(p2.keyTail).toBe('-two')

    expect(fs.existsSync(path.join(target, 'persona', 'INTP', 'card.json'))).toBe(true)
    expect(fs.existsSync(path.join(target, 'persona', 'old'))).toBe(false)
    expect(fs.existsSync(path.join(target, 'runs', 'keep', 'task.json'))).toBe(true)
    expect(fs.existsSync(path.join(target, 'logs', 'p0.log'))).toBe(true)
    expect(fs.existsSync(path.join(target, 'app-catalog', 'apps.json'))).toBe(true)
    expect(fs.existsSync(path.join(target, 'memory.db'))).toBe(true)
    const memory = new DatabaseSync(path.join(target, 'memory.db'), { readOnly: true })
    const rows = memory.prepare('SELECT text FROM notes ORDER BY id').all() as Array<{ text: string }>
    memory.close()
    expect(rows.map((row) => row.text)).toEqual(['memory-one', 'memory-two'])
    expect(fs.existsSync(path.join(target, 'skins', 'demo', 'idle.webm'))).toBe(true)
    expect(fs.existsSync(path.join(target, 'skins', 'old'))).toBe(false)
    expect(JSON.parse(fs.readFileSync(path.join(target, 'skin-action-state.json'), 'utf8'))).toEqual({
      version: 1,
      fired: { 'demo:custom.moon:mid-autumn:2026-09-25': 123 }
    })
    expect(fs.existsSync(path.join(target, 'pending-import.json'))).toBe(false)
  })

  it('keeps local provider keys when the archive did not carry API keys', () => {
    const out = path.join(root, 'no-keys-import.zip')
    exportPersonalData({
      dataDir: source,
      tmpDir: path.join(root, 'tmp'),
      outFile: out,
      options: normalizePersonalDataOptions({ apiKeys: false }),
      passphrase: ''
    })

    const target = path.join(root, 'target-keep-keys')
    fs.mkdirSync(target, { recursive: true })
    json(path.join(target, 'models.json'), {
      version: 2,
      providers: [{ id: 'p1', keyEnc: 'local-encrypted', keyTail: 'ocal' }],
      models: []
    })
    const staged = stagePersonalDataImport({
      filePath: out,
      dataDir: target,
      passphrase: '',
      safeStorage: makeCodec('target:')
    })
    writePendingImport(target, staged)
    expect(applyPendingImport(target).applied).toBe(true)
    const models = JSON.parse(fs.readFileSync(path.join(target, 'models.json'), 'utf8'))
    const p1 = models.providers.find((p: any) => p.id === 'p1')
    expect(p1.keyEnc).toBe('local-encrypted')
    expect(p1.keyTail).toBe('ocal')
  })
})
