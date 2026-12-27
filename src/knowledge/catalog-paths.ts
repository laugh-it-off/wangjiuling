import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..')

/** 运行数据根目录，与 app/core/data-store.mjs 的 DATA_DIR 保持一致。 */
export function resolveDataDir(projectRoot = PROJECT_ROOT): string {
  return (
    process.env.WANGJIULING_DATA_DIR ||
    process.env.WANGJIULING_USERDATA ||
    path.join(projectRoot, 'data')
  )
}

/** 规范应用目录：原根目录 knowledge\，现在放在 data 下并改名为 app-catalog。 */
export function resolveAppCatalogDir(projectRoot = PROJECT_ROOT): string {
  return path.join(resolveDataDir(projectRoot), 'app-catalog')
}
