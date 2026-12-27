import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'

function inside(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  const stream = fs.createReadStream(filePath)
  for await (const chunk of stream) hash.update(chunk)
  return hash.digest('hex')
}

function failure(message, checkedAt) {
  return {
    state: 'failed',
    checkedAt,
    error: message,
    expected: 0,
    ok: 0,
    files: []
  }
}

/**
 * 校验随应用分发的 OCR / 本地语音模型文件。
 * 只读取清单和模型文件，不修改任何数据。
 */
export async function verifyModelIntegrity({ appRoot, manifestFile } = {}) {
  const root = String(appRoot || '')
  const file = String(manifestFile || path.join(root, 'hands', 'model-integrity.json'))
  const checkedAt = new Date().toISOString()
  if (!root) return failure('未提供应用目录', checkedAt)
  let manifest
  try {
    manifest = JSON.parse(await fsp.readFile(file, 'utf8'))
  } catch {
    return failure('模型完整性清单缺失或无法读取', checkedAt)
  }
  if (!manifest || !Array.isArray(manifest.files) || !manifest.files.length) {
    return failure('模型完整性清单格式不正确', checkedAt)
  }
  const files = []
  let ok = 0
  for (const item of manifest.files) {
    const rel = String(item && item.path ? item.path : '')
    const expectedSize = Number(item && item.size)
    const expectedSha = String(item && item.sha256 ? item.sha256 : '').toLowerCase()
    const abs = path.resolve(root, rel)
    const result = {
      path: rel,
      expectedSize: Number.isFinite(expectedSize) ? expectedSize : null,
      actualSize: null,
      expectedSha256: expectedSha,
      actualSha256: '',
      status: 'missing'
    }
    if (!rel || !inside(root, abs) || !/^[a-f0-9]{64}$/.test(expectedSha)) {
      result.status = 'invalid'
      files.push(result)
      continue
    }
    try {
      const st = await fsp.stat(abs)
      result.actualSize = st.size
      if (!st.isFile()) {
        result.status = 'missing'
      } else if (result.expectedSize !== null && st.size !== result.expectedSize) {
        result.status = 'mismatch'
      } else {
        result.actualSha256 = await sha256File(abs)
        result.status = result.actualSha256 === expectedSha ? 'ok' : 'mismatch'
        if (result.status === 'ok') ok += 1
      }
    } catch {
      result.status = 'missing'
    }
    files.push(result)
  }
  const failed = files.filter((item) => item.status !== 'ok')
  return {
    state: failed.length ? 'failed' : 'ok',
    checkedAt,
    error: failed.length ? `发现 ${failed.length} 个模型文件不完整` : '',
    expected: files.length,
    ok,
    files
  }
}
