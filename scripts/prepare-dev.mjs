import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkModels, setupModels } from './setup-models.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function runNpmScript(script) {
  console.log(`\n[dev] npm run ${script}`)
  const npmCli = process.env.npm_execpath
  const useNpmCli = Boolean(npmCli && fs.existsSync(npmCli))
  const result = useNpmCli
    ? spawnSync(process.execPath, [npmCli, 'run', script], { cwd: root, stdio: 'inherit', env: process.env })
    : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', script], {
        cwd: root,
        stdio: 'inherit',
        env: process.env,
        shell: process.platform === 'win32'
      })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

async function prepareModels() {
  if (process.env.WANGJIULING_SKIP_MODELS === '1') {
    console.log('[dev] 已设置 WANGJIULING_SKIP_MODELS=1，跳过可选模型下载')
    return
  }
  try {
    const checked = await checkModels()
    if (checked.ok) {
      console.log('[dev] 本地 OCR/Piper/ASR 模型已就绪')
      return
    }
    console.log('[dev] 缺少本地模型，尝试从上游下载；可用 WANGJIULING_SKIP_MODELS=1 跳过')
    const result = await setupModels()
    if (!result.ok) {
      console.warn('[dev] 模型未完整，继续启动；本地 OCR、离线 TTS、语音输入暂时不可用')
      console.warn('[dev] 稍后可运行 npm run setup:models 重试')
    }
  } catch (error) {
    console.warn(`[dev] 可选模型准备失败，继续启动：${error.message}`)
    console.warn('[dev] 稍后可运行 npm run setup:models 重试')
  }
}

async function main() {
  await prepareModels()
  runNpmScript('build')
  runNpmScript('console:build')
  runNpmScript('build:hands')
  console.log('\n[dev] 构建完成，启动 Electron')
}

try {
  await main()
} catch (error) {
  console.error(`[dev] 准备失败：${error.message}`)
  process.exitCode = 1
}
