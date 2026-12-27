import { describe, expect, it } from 'vitest'
import path from 'node:path'
import {
  hasPackagedAppResources,
  PORTABLE_MARKER,
  packagedTmpDir,
  resolvePackagedDataDir,
  resolvePortableRoot
} from '../app/core/runtime-paths.mjs'

describe('packaged runtime paths', () => {
  it('keeps the development data directory unchanged', () => {
    expect(resolvePackagedDataDir({ isPackaged: false, portableMarker: true })).toBe('')
  })

  it('uses data beside the exe for a portable package', () => {
    const dir = resolvePackagedDataDir({
      isPackaged: true,
      portableMarker: true,
      executableDir: 'E:\\portable\\Wangjiuling',
      localAppData: 'C:\\Users\\me\\AppData\\Local',
      homeDir: 'C:\\Users\\me'
    })
    expect(dir).toBe('E:\\portable\\Wangjiuling\\data')
    expect(PORTABLE_MARKER).toBe('portable.txt')
  })

  it('uses LocalAppData for an installed package', () => {
    const dir = resolvePackagedDataDir({
      isPackaged: true,
      portableMarker: false,
      executableDir: 'C:\\Users\\me\\AppData\\Local\\Programs\\Wangjiuling',
      localAppData: 'C:\\Users\\me\\AppData\\Local',
      homeDir: 'C:\\Users\\me'
    })
    expect(dir).toBe('C:\\Users\\me\\AppData\\Local\\Wangjiuling\\data')
  })

  it('falls back to the home LocalAppData path', () => {
    const dir = resolvePackagedDataDir({
      isPackaged: true,
      portableMarker: false,
      executableDir: 'C:\\install',
      localAppData: '',
      homeDir: 'C:\\Users\\me'
    })
    expect(dir).toBe('C:\\Users\\me\\AppData\\Local\\Wangjiuling\\data')
  })

  it('puts temporary files under the user data directory', () => {
    expect(packagedTmpDir('C:\\Users\\me\\AppData\\Local\\Wangjiuling\\data')).toBe(
      'C:\\Users\\me\\AppData\\Local\\Wangjiuling\\data\\tmp'
    )
  })

  it('detects a packaged app layout even when Electron reports unpackaged', () => {
    const runtimeDir = path.join('C:\\Program Files', 'Wangjiuling', '0.1.0')
    const appDir = path.join(runtimeDir, 'resources', 'app')
    const asarFile = path.join(runtimeDir, 'resources', 'app.asar')
    expect(
      hasPackagedAppResources({
        executableDir: runtimeDir,
        exists: (candidate) => candidate === appDir
      })
    ).toBe(true)
    expect(
      hasPackagedAppResources({
        executableDir: runtimeDir,
        exists: (candidate) => candidate === asarFile
      })
    ).toBe(true)
    expect(
      hasPackagedAppResources({
        executableDir: path.join('E:\\repo', 'node_modules', 'electron', 'dist'),
        exists: () => false
      })
    ).toBe(false)
  })

  it('does not treat stock Electron with default_app.asar as a packaged app', () => {
    const runtimeDir = path.join('E:\\repo', '.cache', 'electron-dev')
    const defaultAppAsar = path.join(runtimeDir, 'resources', 'default_app.asar')
    expect(
      hasPackagedAppResources({
        executableDir: runtimeDir,
        exists: (candidate) => candidate === defaultAppAsar
      })
    ).toBe(false)
  })

  it('finds the portable marker beside the exe or one directory above the runtime', () => {
    const marked = (dir: string) => dir === 'E:\\portable'
    expect(resolvePortableRoot({ executableDir: 'E:\\portable', hasMarker: marked })).toBe('E:\\portable')
    expect(resolvePortableRoot({ executableDir: 'E:\\portable\\runtime', hasMarker: marked })).toBe(
      'E:\\portable'
    )
    expect(resolvePortableRoot({ executableDir: 'C:\\install\\runtime', hasMarker: marked })).toBe('')
  })
})
