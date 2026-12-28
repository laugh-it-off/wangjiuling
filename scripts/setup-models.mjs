import AdmZip from 'adm-zip'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifestPath = path.join(root, 'hands', 'model-integrity.json')
const cacheDir = path.join(root, '.cache', 'models')
const piperDir = path.join(root, 'hands', 'piper')

const OCR_FILES = [
  {
    url: 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/det/PP-OCRv6_det_tiny.onnx',
    path: 'hands/ocr-models/ppocrv6-tiny/PP-OCRv6_det_tiny.onnx'
  },
  {
    url: 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/rec/PP-OCRv6_rec_tiny.onnx',
    path: 'hands/ocr-models/ppocrv6-tiny/PP-OCRv6_rec_tiny.onnx'
  },
  {
    url: 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv4/cls/ch_ppocr_mobile_v2.0_cls_mobile.onnx',
    path: 'hands/ocr-models/ppocrv6-tiny/ch_ppocr_mobile_v2.0_cls_mobile.onnx'
  },
  {
    url: 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/paddle/PP-OCRv6/rec/PP-OCRv6_rec_tiny/ppocrv6_tiny_dict.txt',
    path: 'hands/ocr-models/ppocrv6-tiny/multi_PP-OCRv6_rec_tiny-dictionary.txt'
  }
]

const VOICE_FILES = [
  {
    urls: [
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx',
      'https://hf-mirror.com/rhasspy/piper-voices/resolve/v1.0.0/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx'
    ],
    path: 'hands/piper/voices/zh_CN-huayan-medium.onnx'
  },
  {
    urls: [
      'https://huggingface.co/rhasspy/piper-voices/resolve/main/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx.json',
      'https://hf-mirror.com/rhasspy/piper-voices/resolve/v1.0.0/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx.json'
    ],
    path: 'hands/piper/voices/zh_CN-huayan-medium.onnx.json'
  }
]

const ASR_FILES = [
  {
    urls: [
      'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx',
      'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx'
    ],
    path: 'hands/asr-models/sensevoice-small-int8/model.int8.onnx'
  },
  {
    urls: [
      'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt',
      'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt'
    ],
    path: 'hands/asr-models/sensevoice-small-int8/tokens.txt'
  }
]

const PIPER_RELEASE = {
  name: 'Piper 2023.11.14-2 Windows x64',
  archiveName: 'piper_windows_amd64.zip',
  url: 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip',
  size: 22477236,
  sha256: 'f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea',
  files: [
    { path: 'piper.exe', size: 509952, sha256: '96f3da3811151580073e40bb4dd20eb0fb8115f5f5f76e2fb54282b3edfa5c1f' },
    { path: 'espeak-ng.dll', size: 380928, sha256: '9588480f8197df62fd8461a8431f8eaec6e8e7749c5ffcbe7fee656fe40a2189' },
    { path: 'libtashkeel_model.ort', size: 10261536, sha256: '9f27090af3e0f661913af048a739632a3f577b3233512551d8c90580ccad4aa8' },
    { path: 'onnxruntime.dll', size: 9271704, sha256: 'a630f67f4a82b6689e4178bf81d362d945522dd907b2a92cb43cebf72c83a06f' },
    { path: 'onnxruntime_providers_shared.dll', size: 22424, sha256: '71705b9bd76baced583eb37fe5ec2101946b4de50f1e9bdb156109f7e8082980' },
    { path: 'piper_phonemize.dll', size: 407040, sha256: '4b5f344b2f31204a8a94a0bf485f93e4971671e81188a0d67f326e113bfb0b2e' }
  ]
}

function readManifest() {
  const data = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  if (!data || !Array.isArray(data.files)) throw new Error('hands/model-integrity.json 格式无效')
  return data
}

function expectedFile(manifest, relPath) {
  const entry = manifest.files.find((item) => item.path === relPath)
  if (!entry) throw new Error(`model-integrity.json 缺少 ${relPath}`)
  return entry
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

async function fileMatches(filePath, expected) {
  try {
    const stat = await fs.promises.stat(filePath)
    if (!stat.isFile() || stat.size !== expected.size) return false
    return (await sha256File(filePath)) === expected.sha256
  } catch {
    return false
  }
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.ceil(bytes / 1024)} KB`
  return `${bytes} B`
}

async function downloadToFile({ label, url, dest, expected, timeoutMs }) {
  await fs.promises.mkdir(path.dirname(dest), { recursive: true })
  await fs.promises.mkdir(cacheDir, { recursive: true })
  const tmp = `${dest}.part`
  await fs.promises.rm(tmp, { force: true })
  let host = '未知来源'
  try {
    host = new URL(url).host
  } catch {}
  console.log(`[models] 从 ${host} 下载 ${label}（${formatBytes(expected.size)}）`)

  let response
  try {
    response = await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': 'wangjiuling-model-setup/1.0' },
      signal: AbortSignal.timeout(timeoutMs)
    })
  } catch (error) {
    throw new Error(`${label} 下载失败：${error.message}`)
  }
  if (!response.ok || !response.body) {
    throw new Error(`${label} 下载失败：HTTP ${response.status} ${response.statusText}`)
  }

  const total = expected.size || Number(response.headers.get('content-length')) || 0
  let received = 0
  let lastStep = -1
  const progress = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.length
      if (total > 0) {
        const step = Math.floor((received / total) * 4)
        if (step > lastStep) {
          lastStep = step
          console.log(`[models]   ${label} ${Math.min(100, Math.round((received / total) * 100))}%`)
        }
      }
      callback(null, chunk)
    }
  })

  try {
    await pipeline(Readable.fromWeb(response.body), progress, fs.createWriteStream(tmp))
    const stat = await fs.promises.stat(tmp)
    if (stat.size !== expected.size) {
      throw new Error(`${label} 大小不符：期望 ${expected.size}，实际 ${stat.size}`)
    }
    const sha256 = await sha256File(tmp)
    if (sha256 !== expected.sha256) {
      throw new Error(`${label} SHA-256 不符：期望 ${expected.sha256}，实际 ${sha256}`)
    }
    await fs.promises.rm(dest, { force: true })
    await fs.promises.rename(tmp, dest)
    console.log(`[models] 完成 ${label}`)
  } catch (error) {
    await fs.promises.rm(tmp, { force: true })
    throw error
  }
}

function validateZipEntries(zip) {
  for (const entry of zip.getEntries()) {
    const name = entry.entryName.replaceAll('\\', '/')
    if (name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').includes('..')) {
      throw new Error(`Piper 压缩包包含不安全路径：${entry.entryName}`)
    }
  }
}

function extractPiperArchive(zipPath) {
  const zip = new AdmZip(zipPath)
  validateZipEntries(zip)
  const extractDir = path.join(cacheDir, 'piper-extract')
  fs.rmSync(extractDir, { recursive: true, force: true })
  fs.mkdirSync(extractDir, { recursive: true })
  try {
    zip.extractAllTo(extractDir, true)
    const nested = path.join(extractDir, 'piper')
    const sourceRoot = fs.existsSync(path.join(nested, 'piper.exe'))
      ? nested
      : fs.existsSync(path.join(extractDir, 'piper.exe'))
        ? extractDir
        : null
    if (!sourceRoot) throw new Error('Piper 压缩包内未找到 piper.exe')
    fs.mkdirSync(piperDir, { recursive: true })
    try {
      fs.cpSync(sourceRoot, piperDir, { recursive: true, force: true })
    } catch (error) {
      throw new Error(`无法写入 hands/piper，请先关闭正在运行的桌宠：${error.message}`)
    }
    console.log('[models] Piper 和 eSpeak 已解压到 hands/piper')
  } finally {
    fs.rmSync(extractDir, { recursive: true, force: true })
  }
}

async function piperCoreReady() {
  if (!fs.existsSync(path.join(piperDir, 'espeak-ng-data', 'phontab'))) return false
  for (const file of PIPER_RELEASE.files) {
    if (!(await fileMatches(path.join(piperDir, file.path), file))) return false
  }
  return true
}

async function ensurePiperCore({ timeoutMs, failures }) {
  if (await piperCoreReady()) {
    console.log('[models] 已存在 Piper / eSpeak')
    return 0
  }
  const zipPath = path.join(cacheDir, PIPER_RELEASE.archiveName)
  try {
    if (!(await fileMatches(zipPath, PIPER_RELEASE))) {
      await downloadToFile({
        label: PIPER_RELEASE.name,
        url: PIPER_RELEASE.url,
        dest: zipPath,
        expected: PIPER_RELEASE,
        timeoutMs
      })
    } else {
      console.log(`[models] 已有缓存 ${PIPER_RELEASE.archiveName}`)
    }
    extractPiperArchive(zipPath)
    if (!(await piperCoreReady())) throw new Error('Piper 解压后文件校验失败')
    return 1
  } catch (error) {
    failures.push(error.message)
    console.error(`[models] 失败：${PIPER_RELEASE.name}：${error.message}`)
    return 0
  }
}

async function ensureModelFile(file, manifest, timeoutMs, failures) {
  const expected = expectedFile(manifest, file.path)
  const dest = path.join(root, file.path)
  if (await fileMatches(dest, expected)) {
    console.log(`[models] 已存在 ${file.path}`)
    return 0
  }
  const urls = file.urls ?? [file.url]
  let lastError = null
  for (let index = 0; index < urls.length; index++) {
    try {
      await downloadToFile({
        label: file.path,
        url: urls[index],
        dest,
        expected,
        timeoutMs
      })
      return 1
    } catch (error) {
      lastError = error
      if (index < urls.length - 1) {
        console.warn(`[models] 主地址不可用，改用备用地址：${error.message}`)
      }
    }
  }
  failures.push(lastError?.message ?? `${file.path} 下载失败`)
  console.error(`[models] 失败：${file.path}：${lastError?.message ?? '下载失败'}`)
  return 0
}

export async function setupModels({ timeoutMs = 15 * 60 * 1000 } = {}) {
  const manifest = readManifest()
  const failures = []
  let downloaded = 0
  for (const file of OCR_FILES) {
    downloaded += await ensureModelFile(file, manifest, timeoutMs, failures)
  }
  downloaded += await ensurePiperCore({ timeoutMs, failures })
  for (const file of VOICE_FILES) {
    downloaded += await ensureModelFile(file, manifest, timeoutMs, failures)
  }
  for (const file of ASR_FILES) {
    downloaded += await ensureModelFile(file, manifest, timeoutMs, failures)
  }
  if (failures.length > 0) console.error(`[models] 未完成：${failures.length} 项失败`)
  else console.log(downloaded > 0 ? `[models] 可选模型已就绪（下载/解压 ${downloaded} 项）` : '[models] 可选模型已完整')
  return { ok: failures.length === 0, downloaded, failures }
}

export async function checkModels() {
  const manifest = readManifest()
  const missing = []
  for (const file of [...OCR_FILES, ...VOICE_FILES, ...ASR_FILES]) {
    const expected = expectedFile(manifest, file.path)
    if (!(await fileMatches(path.join(root, file.path), expected))) missing.push(file.path)
  }
  if (!(await piperCoreReady())) missing.push('hands/piper（Piper/eSpeak 可执行文件）')
  return { ok: missing.length === 0, missing }
}

async function main() {
  if (process.argv.includes('--help')) {
    console.log('用法：npm run setup:models [-- --check]')
    console.log('下载并校验可选本地 OCR/Piper/ASR 模型到 hands/ocr-models、hands/piper 和 hands/asr-models。')
    return
  }
  if (process.argv.includes('--check')) {
    const result = await checkModels()
    if (result.ok) {
      console.log('[models] 可选本地模型完整')
      return
    }
    console.error('[models] 缺少或校验不通过：')
    for (const item of result.missing) console.error(`  - ${item}`)
    process.exitCode = 1
    return
  }
  console.log('[models] 检查可选本地 OCR/Piper 模型')
  const result = await setupModels()
  if (!result.ok) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main()
  } catch (error) {
    console.error(`[models] ${error.message}`)
    process.exitCode = 1
  }
}
