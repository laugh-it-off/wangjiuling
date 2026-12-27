import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveAppCatalogDir, resolveDataDir } from '../src/knowledge/catalog-paths.js'

const oldDataDir = process.env.WANGJIULING_DATA_DIR
const oldUserData = process.env.WANGJIULING_USERDATA

afterEach(() => {
  if (oldDataDir === undefined) delete process.env.WANGJIULING_DATA_DIR
  else process.env.WANGJIULING_DATA_DIR = oldDataDir
  if (oldUserData === undefined) delete process.env.WANGJIULING_USERDATA
  else process.env.WANGJIULING_USERDATA = oldUserData
})

describe('canonical app catalog paths', () => {
  it('defaults to data/app-catalog under the project root', () => {
    delete process.env.WANGJIULING_DATA_DIR
    delete process.env.WANGJIULING_USERDATA
    const root = path.join('workspace', 'project')
    expect(resolveDataDir(root)).toBe(path.join(root, 'data'))
    expect(resolveAppCatalogDir(root)).toBe(path.join(root, 'data', 'app-catalog'))
  })

  it('follows the configured data directory', () => {
    const dataDir = path.join('workspace', 'custom-data')
    process.env.WANGJIULING_DATA_DIR = dataDir
    expect(resolveDataDir('ignored-root')).toBe(dataDir)
    expect(resolveAppCatalogDir('ignored-root')).toBe(path.join(dataDir, 'app-catalog'))
  })
})
