import path from 'node:path'

/** 便携包里的标记文件；有它就把数据放程序旁边，不写用户目录。 */
export const PORTABLE_MARKER = 'portable.txt'

/**
 * 打包后的数据目录：
 * - 便携包：<exe 目录>/data
 * - 安装版：%LOCALAPPDATA%/Wangjiuling/data
 * 开发模式返回空串，保持项目 data/ 的原有行为。
 */
export function resolvePackagedDataDir({
  isPackaged = false,
  portableMarker = false,
  executableDir = '',
  localAppData = '',
  homeDir = ''
} = {}) {
  if (!isPackaged) return ''
  if (portableMarker) return path.join(executableDir, 'data')
  const local = localAppData || path.join(homeDir || '', 'AppData', 'Local')
  return path.join(local, 'Wangjiuling', 'data')
}

/**
 * 找到便携模式的根目录：标记既可能在启动器旁边，也可能在 runtime 子目录的上一级。
 * 优先使用 exe 所在目录。
 */
export function resolvePortableRoot({ executableDir = '', hasMarker = () => false } = {}) {
  if (!executableDir) return ''
  if (hasMarker(executableDir)) return executableDir
  const parent = path.dirname(executableDir)
  if (parent && parent !== executableDir && hasMarker(parent)) return parent
  return ''
}

/**
 * 自定义启动器会把打包后的 Electron 运行时目录改名成版本目录，运行时 exe 名为 Wangjiuling.exe。
 * 这种情况下 app.isPackaged 可能仍是 false，所以再用 exe 同目录的 resources/app 布局确认。
 */
export function hasPackagedAppResources({ executableDir = '', exists = () => false } = {}) {
  if (!executableDir) return false
  const resources = path.join(executableDir, 'resources')
  return exists(path.join(resources, 'app')) || exists(path.join(resources, 'app.asar'))
}

/** 数据目录下固定放临时文件，避免安装版去写只读程序目录。 */
export function packagedTmpDir(dataDir) {
  return path.join(String(dataDir || ''), 'tmp')
}
