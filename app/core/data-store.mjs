import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const APP_ROOT = path.join(__dirname, '..', '..')
export const DATA_DIR = process.env.WANGJIULING_DATA_DIR || process.env.WANGJIULING_USERDATA || path.join(APP_ROOT, 'data')
export const LEGACY_DATA_DIR = path.join(APP_ROOT, '.tmp', 'userdata')
export const DB_PATH = path.join(DATA_DIR, 'memory.db')
// 旧位置在 .tmp，清理临时目录会连带丢掉 Chromium 的 Local State，
// 里面存着 API-KEY 加密用的密钥，丢了以后已保存的 KEY 就再也解不开。
export const LEGACY_PROFILE_DIR = path.join(APP_ROOT, '.tmp', 'electron-profile')
export const PROFILE_DIR = process.env.WANGJIULING_PROFILE || path.join(DATA_DIR, 'electron-profile')
export const TMP_DIR = process.env.WANGJIULING_TMP || path.join(APP_ROOT, '.tmp')

/** 建持久 profile；首次升级时从旧 .tmp profile 搬 Local State。 */
export function ensureProfileDir() {
  fs.mkdirSync(PROFILE_DIR, { recursive: true })
  if (path.resolve(PROFILE_DIR) !== path.resolve(LEGACY_PROFILE_DIR)) {
    copyFileIfMissing(path.join(LEGACY_PROFILE_DIR, 'Local State'), path.join(PROFILE_DIR, 'Local State'))
  }
  return PROFILE_DIR
}

function copyFileIfMissing(from, to) {
  if (!fs.existsSync(from) || fs.existsSync(to)) return
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
}

function copyDirIfMissing(from, to) {
  if (!fs.existsSync(from)) return
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name)
    const dst = path.join(to, entry.name)
    if (entry.isDirectory()) copyDirIfMissing(src, dst)
    else if (entry.isFile()) copyFileIfMissing(src, dst)
  }
}

/** 把旧的 .tmp/userdata 迁到 data/；只迁用户数据，不带 Electron 缓存。 */
export function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  // 早期把 Electron profile 直接放在 data/，这里清掉旧缓存；正式数据不动
  for (const name of [
    'blob_storage',
    'Cache',
    'Code Cache',
    'DawnGraphiteCache',
    'DawnWebGPUCache',
    'Dictionaries',
    'Extension State',
    'GPUCache',
    'GPUPersistentCache',
    'GrShaderCache',
    'Local Storage',
    'Network',
    'Session Storage',
    'ShaderCache',
    'Shared Dictionary',
    'shared_proto_db',
    'VideoDecodeStats',
    'declarative_performance_observer.db',
    'declarative_performance_observer.db-journal',
    'DIPS',
    'DIPS-wal',
    'Local State',
    'lockfile',
    'Preferences'
  ]) {
    try {
      fs.rmSync(path.join(DATA_DIR, name), { recursive: true, force: true })
    } catch {}
  }
  const hasConfig = fs.existsSync(path.join(DATA_DIR, 'config.json'))
  const customDir = !!process.env.WANGJIULING_DATA_DIR || !!process.env.WANGJIULING_USERDATA
  if (!customDir) {
    // 旧版把学习记录/运行历史/日志当临时文件放在 .tmp，升级时搬到正式目录
    for (const name of ['learn', 'runs']) {
      const src = path.join(APP_ROOT, '.tmp', name)
      const dst = path.join(DATA_DIR, name)
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        try {
          fs.renameSync(src, dst)
        } catch {
          copyDirIfMissing(src, dst)
        }
      }
    }
    const oldLog = path.join(APP_ROOT, '.tmp', 'p0.log')
    const newLog = path.join(DATA_DIR, 'logs', 'p0.log')
    if (fs.existsSync(oldLog) && !fs.existsSync(newLog)) {
      try {
        fs.mkdirSync(path.dirname(newLog), { recursive: true })
        fs.copyFileSync(oldLog, newLog)
      } catch {}
    }
  }
  if (!hasConfig && !customDir && fs.existsSync(LEGACY_DATA_DIR)) {
    copyFileIfMissing(path.join(LEGACY_DATA_DIR, 'config.json'), path.join(DATA_DIR, 'config.json'))
    copyFileIfMissing(path.join(LEGACY_DATA_DIR, 'models.json'), path.join(DATA_DIR, 'models.json'))
    copyDirIfMissing(path.join(LEGACY_DATA_DIR, 'persona'), path.join(DATA_DIR, 'persona'))
    copyDirIfMissing(path.join(LEGACY_DATA_DIR, 'memory'), path.join(DATA_DIR, 'memory'))
    fs.writeFileSync(
      path.join(DATA_DIR, 'MIGRATED.txt'),
      `migrated from ${LEGACY_DATA_DIR} at ${new Date().toISOString()}\n`,
      'utf8'
    )
  }
  return DATA_DIR
}

let db = null

/** P3 记忆库：动态数据进 SQLite，静态配置仍留 JSON。 */
export function openDb() {
  if (db) return db
  ensureDataDir()
  // 延迟 require，避免启动时就把 sqlite 实验警告打出来
  const { DatabaseSync } = require('node:sqlite')
  db = new DatabaseSync(DB_PATH)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL DEFAULT 'preference',
      text TEXT NOT NULL,
      tags TEXT NOT NULL DEFAULT '',
      importance REAL NOT NULL DEFAULT 0.5,
      source TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      last_used_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_memories_created ON memories(created_at);
    CREATE INDEX IF NOT EXISTS idx_memories_kind ON memories(kind);
    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
      text, tags, content='memories', content_rowid='id'
    );
    CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
      INSERT INTO memories_fts(rowid, text, tags) VALUES (new.id, new.text, new.tags);
    END;
    CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, text, tags) VALUES('delete', old.id, old.text, old.tags);
    END;
    CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, text, tags) VALUES('delete', old.id, old.text, old.tags);
      INSERT INTO memories_fts(rowid, text, tags) VALUES (new.id, new.text, new.tags);
    END;
    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      sticker TEXT NOT NULL DEFAULT '',
      knowledge_refs TEXT NOT NULL DEFAULT '[]',
      web_refs TEXT NOT NULL DEFAULT '[]',
      source TEXT NOT NULL DEFAULT 'chat',
      audio TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id, id);
    CREATE TABLE IF NOT EXISTS core_memory (
      key TEXT PRIMARY KEY,
      content TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS daily_summary (
      date TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      content TEXT NOT NULL DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memory_daily (
      date TEXT PRIMARY KEY,
      last_message_id INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
  `)
  // 旧库升级：之前聊天记录只存文字，表情包消息从 2026-12-15 起单独存一列
  try {
    const cols = db.prepare('PRAGMA table_info(chat_messages)').all()
    if (!cols.some((c) => c.name === 'sticker')) {
      db.exec("ALTER TABLE chat_messages ADD COLUMN sticker TEXT NOT NULL DEFAULT ''")
    }
    if (!cols.some((c) => c.name === 'knowledge_refs')) {
      db.exec("ALTER TABLE chat_messages ADD COLUMN knowledge_refs TEXT NOT NULL DEFAULT '[]'")
    }
    if (!cols.some((c) => c.name === 'web_refs')) {
      db.exec("ALTER TABLE chat_messages ADD COLUMN web_refs TEXT NOT NULL DEFAULT '[]'")
    }
    if (!cols.some((c) => c.name === 'source')) {
      db.exec("ALTER TABLE chat_messages ADD COLUMN source TEXT NOT NULL DEFAULT 'chat'")
    }
    if (!cols.some((c) => c.name === 'audio')) {
      db.exec("ALTER TABLE chat_messages ADD COLUMN audio TEXT NOT NULL DEFAULT ''")
    }
  } catch {}
  // 旧表和旧列清理：会话摘要/任务队列/运行索引数据库版都不再使用，运行历史走 data/runs 文件
  try {
    db.exec('DROP TABLE IF EXISTS summary_jobs; DROP TABLE IF EXISTS run_steps; DROP TABLE IF EXISTS runs; DROP TABLE IF EXISTS sessions;')
  } catch {}
  try {
    const cols = db.prepare('PRAGMA table_info(chat_messages)').all()
    if (cols.some((c) => c.name === 'summarized')) {
      db.exec('ALTER TABLE chat_messages DROP COLUMN summarized')
    }
  } catch {}
  return db
}

export function closeDb() {
  if (!db) return
  try {
    db.close()
  } catch {}
  db = null
}
