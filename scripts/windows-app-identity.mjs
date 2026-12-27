import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { editWindowsResources } = require('app-builder-lib/out/util/resEdit.js')

function toWindowsVersion(version) {
  const parts = String(version).split('.').map((part) => Number.parseInt(part, 10))
  if (parts.some((part) => Number.isNaN(part))) return String(version)
  while (parts.length < 4) parts.push(0)
  return parts.slice(0, 4).join('.')
}

/**
 * 把 Windows 可执行文件的名称/说明统一为英文品牌 Wangjiuling。
 * 只改版本资源；不会改 manifest 的 requestedExecutionLevel。
 */
export async function applyWangjiulingIdentity(file, { version, iconPath } = {}) {
  if (!version) throw new Error('version is required')
  await editWindowsResources({
    file,
    versionStrings: {
      FileDescription: 'Wangjiuling',
      ProductName: 'Wangjiuling',
      InternalName: 'Wangjiuling',
      OriginalFilename: 'Wangjiuling.exe'
    },
    fileVersion: String(version),
    productVersion: toWindowsVersion(version),
    iconPath
  })
}
