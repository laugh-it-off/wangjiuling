import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..')
const DEFAULT_CASES = path.join(SCRIPT_DIR, 'rag-eval-cases.json')
const THRESHOLD_METRICS = new Set([
  'hitAt1',
  'hitAt5',
  'mrr',
  'recallAt1',
  'recallAt5',
  'noAnswerPassRate',
  'stepCoverage',
  'sourceFieldsValidRate'
])

const USAGE = `用法：node scripts/rag-eval.mjs [选项]
默认评测内置的 5 篇基础知识文档；如需评测真实文档，使用 --docs 指向 Markdown/文本/PDF/Word/Excel 文件夹，并用 --cases 提供对应问题集。

选项：
  --cases <path>       问题集 JSON，默认 scripts/rag-eval-cases.json
  --docs <dir>         从这个文件夹导入文档，不再使用内置基础知识文档
  --embedding off|local 默认 off（只用 FTS）；local 会先跑 FTS，再用本地 Ollama 跑 hybrid
  --model <name>       本地嵌入模型，默认 bge-m3
  --ollama <url>       Ollama 地址，默认 http://127.0.0.1:11434
  --scoring <path>     检索评分 JSON；复制到临时知识库的 search-scoring.json，不传则用代码默认值
  --limit <n>          每次取前 n 个文档，默认 5
  --repeat <n>         每个问题重复次数，用于 P50/P95 延迟，默认 1（最大 20）
  --workdir <dir>      临时知识库目录，默认 data/rag-eval-tmp
  --out <path>         结果 JSON 路径，默认 <workdir>/result.json
  -h, --help           显示帮助

问题集格式：
{
  "thresholds": { "hitAt5": 1, "mrr": 0.85, "noAnswerPassRate": 1 },
  "cases": [
    {
      "id": "case-1",
      "query": "问题文本",
      "expectDocs": ["文档标题.md"],
      "expectSteps": ["可选：流程步骤动作文本"],
      "expectNoMatch": false
    }
  ]
}
expectDocs 是一组相关文档；Hit@1/5 与 MRR 按第一个命中的相关文档计，Recall@5 按整组相关文档计；
expectNoMatch 为 true 时按聊天/CUA 自动注入阈值检查不应返回结果；
expectSteps 会按 CUA 预算（6000 字、最多 3 篇）检查步骤文本是否完整且按顺序出现。
thresholds 可选，值为 0–1 的比率；设置后低于阈值会让命令返回非 0 退出码。
`

function formatDuration(ms) {
  return `${Number(ms).toFixed(1)}ms`
}

function parseCli() {
  let values
  try {
    const parsed = parseArgs({
      args: process.argv.slice(2),
      options: {
        cases: { type: 'string' },
        docs: { type: 'string' },
        embedding: { type: 'string' },
        model: { type: 'string' },
        ollama: { type: 'string' },
        scoring: { type: 'string' },
        limit: { type: 'string' },
        repeat: { type: 'string' },
        workdir: { type: 'string' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h' }
      },
      allowPositionals: false
    })
    values = parsed.values
  } catch (e) {
    throw new Error(e && e.message ? e.message : String(e))
  }
  return {
    cases: values.cases ? path.resolve(values.cases) : DEFAULT_CASES,
    docs: values.docs ? path.resolve(values.docs) : '',
    embedding: values.embedding || 'off',
    model: values.model || 'bge-m3',
    ollama: values.ollama || 'http://127.0.0.1:11434',
    scoring: values.scoring ? path.resolve(values.scoring) : '',
    limit: Math.max(1, Math.min(50, Number(values.limit) || 5)),
    repeat: Math.max(1, Math.min(20, Math.floor(Number(values.repeat) || 1))),
    workdir: values.workdir
      ? path.resolve(values.workdir)
      : process.env.WANGJIULING_RAG_EVAL_DIR
        ? path.resolve(process.env.WANGJIULING_RAG_EVAL_DIR)
        : path.join(PROJECT_ROOT, 'data', 'rag-eval-tmp'),
    out: values.out ? path.resolve(values.out) : '',
    help: values.help === true
  }
}

function parseThresholds(raw) {
  if (raw == null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('thresholds 必须是 { 指标: 比率 } 对象')
  }
  const out = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!THRESHOLD_METRICS.has(key)) throw new Error(`未知的评测阈值：${key}`)
    const number = Number(value)
    if (!Number.isFinite(number) || number < 0 || number > 1) {
      throw new Error(`阈值 ${key} 必须在 0 到 1 之间`)
    }
    out[key] = number
  }
  return out
}

function readCases(file) {
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`问题集读取失败：${file}（${e && e.message ? e.message : String(e)}）`)
  }
  const rows = Array.isArray(raw) ? raw : raw && Array.isArray(raw.cases) ? raw.cases : null
  if (!rows) throw new Error('问题集必须是数组，或 { cases: [...] }')
  const cases = rows.map((item, index) => {
    const row = item && typeof item === 'object' ? item : {}
    const id = String(row.id || `case-${index + 1}`)
    const query = String(row.query || '').trim()
    if (!query) throw new Error(`问题 ${id} 缺少 query`)
    const expectDocs = row.expectDocs == null ? [] : Array.isArray(row.expectDocs) ? row.expectDocs : [row.expectDocs]
    const expectedDocs = expectDocs.map((title) => String(title || '').trim()).filter(Boolean)
    const expectedSteps = Array.isArray(row.expectSteps)
      ? row.expectSteps.map((text) => String(text || '').trim()).filter(Boolean)
      : []
    const expectNoMatch = row.expectNoMatch === true
    if (!expectedDocs.length && !expectNoMatch) {
      throw new Error(`问题 ${id} 需要 expectDocs 或 expectNoMatch`)
    }
    if (expectedDocs.length && expectNoMatch) {
      throw new Error(`问题 ${id} 不能同时有 expectDocs 和 expectNoMatch`)
    }
    return {
      id,
      query,
      expectedDocs,
      expectedSteps,
      expectNoMatch,
      raw: row
    }
  })
  return {
    cases,
    thresholds: parseThresholds(raw && !Array.isArray(raw) ? raw.thresholds : {})
  }
}

function collectFiles(root, allowedExts) {
  const out = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.isFile() && allowedExts.has(path.extname(entry.name).toLowerCase())) {
        out.push(full)
      }
    }
  }
  walk(root)
  return out.sort((a, b) => a.localeCompare(b))
}

function normalizeTitle(value) {
  return String(value || '').trim().toLowerCase()
}

function percentile(values, p) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]
}

function summarizeRows(rows, latencies) {
  const positive = rows.filter((row) => !row.noAnswer)
  const negative = rows.filter((row) => row.noAnswer)
  const stepRows = rows.filter((row) => row.expectedSteps.length)
  const stepTotal = stepRows.reduce((sum, row) => sum + row.expectedSteps.length, 0)
  const stepHit = stepRows.reduce((sum, row) => sum + (Number(row.stepsFound) || 0), 0)
  const validSources = rows.filter((row) => row.sourceFieldsValid).length
  const timings = latencies.length ? latencies : rows.map((row) => row.ms)
  return {
    cases: rows.length,
    positive: positive.length,
    hitAt1: positive.filter((row) => row.hitAt1).length,
    hitAt5: positive.filter((row) => row.hitAt5).length,
    mrr: Number(
      (
        positive.reduce((sum, row) => sum + (row.rank ? 1 / row.rank : 0), 0) /
        Math.max(1, positive.length)
      ).toFixed(4)
    ),
    recallAt1: Number(
      (
        positive.reduce((sum, row) => sum + (Number(row.recallAt1) || 0), 0) /
        Math.max(1, positive.length)
      ).toFixed(4)
    ),
    recallAt5: Number(
      (
        positive.reduce((sum, row) => sum + (Number(row.recallAt5) || 0), 0) /
        Math.max(1, positive.length)
      ).toFixed(4)
    ),
    noAnswerCases: negative.length,
    noAnswerPassed: negative.filter((row) => row.passed).length,
    sourceFieldsValidRate: rows.length
      ? Number((validSources / rows.length).toFixed(4))
      : 1,
    stepCases: stepRows.length,
    stepCoverage: stepTotal ? Number((stepHit / stepTotal).toFixed(4)) : null,
    stepCasesPassed: stepRows.filter((row) => row.stepsPassed).length,
    averageMs: Number(
      (timings.reduce((sum, value) => sum + value, 0) / Math.max(1, timings.length)).toFixed(1)
    ),
    p50Ms: Number(percentile(timings, 50).toFixed(1)),
    p95Ms: Number(percentile(timings, 95).toFixed(1)),
    samples: timings.length,
    errors: rows.filter((row) => row.error).length
  }
}

function thresholdActual(summary, metric) {
  switch (metric) {
    case 'hitAt1':
      return summary.positive ? summary.hitAt1 / summary.positive : 1
    case 'hitAt5':
      return summary.positive ? summary.hitAt5 / summary.positive : 1
    case 'mrr':
      return summary.mrr
    case 'recallAt1':
      return summary.recallAt1
    case 'recallAt5':
      return summary.recallAt5
    case 'noAnswerPassRate':
      return summary.noAnswerCases
        ? summary.noAnswerPassed / summary.noAnswerCases
        : 1
    case 'stepCoverage':
      return summary.stepCoverage == null ? 1 : summary.stepCoverage
    case 'sourceFieldsValidRate':
      return summary.sourceFieldsValidRate
    default:
      return 1
  }
}

function thresholdFailures(summary, thresholds) {
  return Object.entries(thresholds)
    .map(([metric, threshold]) => ({
      metric,
      threshold,
      actual: Number(thresholdActual(summary, metric).toFixed(4))
    }))
    .filter((item) => item.actual + 1e-9 < item.threshold)
}

async function main() {
  const opts = parseCli()
  if (opts.help) {
    console.log(USAGE)
    return
  }
  if (!['off', 'local'].includes(opts.embedding)) {
    throw new Error('--embedding 只能是 off 或 local')
  }
  if (opts.docs && !fs.existsSync(opts.docs)) throw new Error(`文档目录不存在：${opts.docs}`)
  if (opts.scoring && !fs.existsSync(opts.scoring)) {
    throw new Error(`评分配置文件不存在：${opts.scoring}`)
  }
  const { cases, thresholds } = readCases(opts.cases)

  const kbPath = path.join(PROJECT_ROOT, 'dist', 'kb', 'index.js')
  if (!fs.existsSync(kbPath)) {
    throw new Error('dist/kb 不存在，请先运行 npm run build')
  }
  const { KnowledgeService, ALLOWED_IMPORT_EXTS, SEARCH_SCORING_FILE_NAME } = await import(
    pathToFileURL(kbPath).href
  )
  const { formatKnowledgeContext, KNOWLEDGE_AUTO_MIN_SCORE } = await import(
    pathToFileURL(path.join(PROJECT_ROOT, 'app', 'features', 'knowledge-retrieval.mjs')).href
  )
  const { createEmbeddingProvider } = await import(
    pathToFileURL(path.join(PROJECT_ROOT, 'app', 'features', 'embedding-provider.mjs')).href
  )

  const knowledgeRoot = path.join(opts.workdir, 'knowledge')
  if (path.resolve(knowledgeRoot) === path.resolve(PROJECT_ROOT, 'data', 'knowledge')) {
    throw new Error('拒绝把生产知识库 data/knowledge 当作评测临时目录；请给 --workdir 指定专用目录')
  }
  fs.rmSync(knowledgeRoot, { recursive: true, force: true })
  fs.mkdirSync(knowledgeRoot, { recursive: true })
  if (opts.scoring) {
    fs.copyFileSync(opts.scoring, path.join(knowledgeRoot, SEARCH_SCORING_FILE_NAME))
  }
  const loadStarted = performance.now()
  const logs = []
  const svc = new KnowledgeService({
    root: knowledgeRoot,
    log: (message) => logs.push(String(message)),
    seedBasicKnowledge: !opts.docs,
    projectRoot: PROJECT_ROOT
  })
  const result = {
    generatedAt: new Date().toISOString(),
    options: {
      cases: opts.cases,
      docs: opts.docs,
      embedding: opts.embedding,
      model: opts.model,
      limit: opts.limit,
      repeat: opts.repeat,
      workdir: opts.workdir,
      thresholds,
      scoring: opts.scoring,
      scoringConfig: svc.getSearchScoringConfig(),
      noAnswerMinScore: KNOWLEDGE_AUTO_MIN_SCORE
    },
    corpus: { mode: opts.docs ? 'docs' : 'basic', imported: 0, failed: 0, errors: [] },
    modes: []
  }
  try {
    if (opts.docs) {
      const files = collectFiles(opts.docs, ALLOWED_IMPORT_EXTS)
      if (!files.length) throw new Error(`文档目录里没有可导入的文件：${opts.docs}`)
      for (const file of files) {
        try {
          const imported = await svc.importFile(file, {})
          if (imported?.ok) result.corpus.imported += 1
          else {
            result.corpus.failed += 1
            result.corpus.errors.push(`${path.basename(file)}：${imported?.error || '导入失败'}`)
          }
        } catch (e) {
          result.corpus.failed += 1
          result.corpus.errors.push(`${path.basename(file)}：${e && e.message ? e.message : String(e)}`)
        }
      }
      if (!result.corpus.imported) throw new Error('文档全部导入失败')
    }
    const db = svc.db
    result.corpus.documents = db
      .prepare('SELECT count(*) AS count FROM documents')
      .get().count
    result.corpus.chunks = db
      .prepare('SELECT count(*) AS count FROM chunks')
      .get().count
    result.corpus.loadMs = Number((performance.now() - loadStarted).toFixed(1))

    const titleRows = db
      .prepare(
        `SELECT DISTINCT v.title AS title FROM documents d
         JOIN document_versions v ON v.doc_id = d.id AND v.version = d.current_version`
      )
      .all()
    const knownTitles = new Set(titleRows.map((row) => normalizeTitle(row.title)))
    result.corpus.missingExpectedTitles = [
      ...new Set(
        cases.flatMap((item) => item.expectedDocs).filter((title) => !knownTitles.has(normalizeTitle(title)))
      )
    ]

    const runMode = async (modeName, searchFn) => {
      const rows = []
      const latencies = []
      for (const item of cases) {
        const searchOptions = {
          query: item.query,
          limit: opts.limit,
          includeProcedureDetail: true,
          ...(item.expectNoMatch
            ? { minScore: KNOWLEDGE_AUTO_MIN_SCORE, requireStrongEvidence: true }
            : {})
        }
        const samples = []
        let response
        let errorMessage = ''
        for (let iteration = 0; iteration < opts.repeat; iteration++) {
          const attemptStarted = performance.now()
          try {
            response = await searchFn(searchOptions)
            const sample = performance.now() - attemptStarted
            samples.push(sample)
            latencies.push(sample)
          } catch (e) {
            errorMessage = e && e.message ? e.message : String(e)
            break
          }
        }
        const ms = Number(
          (
            samples.length
              ? samples.reduce((sum, value) => sum + value, 0) / samples.length
              : 0
          ).toFixed(1)
        )
        if (errorMessage) {
          rows.push({
            id: item.id,
            query: item.query,
            expectedDocs: item.expectedDocs,
            expectedSteps: item.expectedSteps,
            noAnswer: item.expectNoMatch,
            titles: [],
            top: [],
            rank: null,
            hitAt1: false,
            hitAt5: false,
            recallAt1: 0,
            recallAt5: 0,
            sourceFieldsValid: false,
            stepsFound: 0,
            stepsOrdered: false,
            stepsPassed: false,
            error: errorMessage,
            ms,
            passed: false
          })
          continue
        }
        const results = Array.isArray(response?.results) ? response.results : []
        const titles = results.map((hit) => hit.title)
        const top = results.slice(0, 5).map((hit) => ({
          title: hit.title,
          docId: hit.docId,
          version: hit.version,
          source: hit.source,
          channels: hit.channels,
          score: hit.score
        }))
        const sourceFieldsValid =
          results.length === 0 ||
          results
            .slice(0, 5)
            .every(
              (hit) =>
                hit &&
                hit.docId &&
                hit.title &&
                Number(hit.version) > 0 &&
                hit.source
            )
        if (item.expectNoMatch) {
          rows.push({
            id: item.id,
            query: item.query,
            expectedDocs: [],
            expectedSteps: [],
            noAnswer: true,
            titles,
            top,
            resultCount: results.length,
            sourceFieldsValid,
            ms,
            passed: results.length === 0 && sourceFieldsValid
          })
          continue
        }
        const expected = new Set(item.expectedDocs.map(normalizeTitle))
        const rank = titles.findIndex((title) => expected.has(normalizeTitle(title))) + 1
        const matchedAt5 = new Set(
          titles
            .slice(0, 5)
            .map(normalizeTitle)
            .filter((title) => expected.has(title))
        ).size
        const row = {
          id: item.id,
          query: item.query,
          expectedDocs: item.expectedDocs,
          expectedSteps: item.expectedSteps,
          noAnswer: false,
          titles,
          top,
          rank: rank || null,
          hitAt1: rank === 1,
          hitAt5: rank > 0 && rank <= 5,
          recallAt1: expected.size
            ? (rank === 1 ? 1 : 0) / expected.size
            : 0,
          recallAt5: expected.size ? matchedAt5 / expected.size : 0,
          sourceFieldsValid,
          ms
        }
        if (item.expectedSteps.length) {
          const formatted = formatKnowledgeContext(results, {
            maxChars: 6000,
            maxDocs: 3,
            maxChunksPerDoc: 5,
            maxChunkChars: 700
          })
          const positions = item.expectedSteps.map((step) => formatted.text.indexOf(step))
          row.stepsFound = positions.filter((index) => index >= 0).length
          row.stepsOrdered =
            positions.every((index) => index >= 0) &&
            positions.every((index, i) => i === 0 || positions[i - 1] <= index)
          row.stepsPassed =
            row.stepsFound === item.expectedSteps.length && row.stepsOrdered === true
        } else {
          row.stepsPassed = true
        }
        row.passed = row.hitAt5 && row.stepsPassed && row.sourceFieldsValid
        rows.push(row)
      }
      const mode = {
        name: modeName,
        summary: summarizeRows(rows, latencies),
        cases: rows
      }
      result.modes.push(mode)
      return mode
    }

    await runMode('fts', (options) => svc.search(options))
    result.corpus.vectorsBeforeEmbedding = db
      .prepare('SELECT count(*) AS count FROM chunk_vectors')
      .get().count

    if (opts.embedding === 'local') {
      const { provider, error } = createEmbeddingProvider({
        modelEnabled: true,
        preferCloud: false,
        active: 'local',
        online: { providerId: '', baseURL: '', apiKey: '', model: '', error: '' },
        local: { baseURL: opts.ollama, model: opts.model, error: '' }
      })
      if (error || !provider) throw new Error(`本地嵌入不可用：${error || '未知错误'}`)
      const embeddingStarted = performance.now()
      svc.setEmbeddingProvider(provider)
      await svc.waitForEmbeddings()
      result.embeddingMs = Number((performance.now() - embeddingStarted).toFixed(1))
      const embeddingStatus = svc.getEmbeddingStatus()
      result.embedding = embeddingStatus
      result.corpus.vectors = db
        .prepare('SELECT count(*) AS count FROM chunk_vectors')
        .get().count
      if (embeddingStatus.status !== 'ready') {
        throw new Error(`本地嵌入未就绪：${embeddingStatus.error || embeddingStatus.status}`)
      }
      await runMode('hybrid-local', (options) => svc.searchHybrid(options))
    }
    try {
      const dbBase = path.join(knowledgeRoot, 'knowledge.db')
      result.corpus.databaseBytes = ['', '-wal'].reduce((sum, suffix) => {
        try {
          return sum + fs.statSync(dbBase + suffix).size
        } catch {
          return sum
        }
      }, 0)
    } catch {}
    for (const mode of result.modes) {
      const failures = thresholdFailures(mode.summary, thresholds)
      mode.thresholdCheck = {
        configured: Object.keys(thresholds).length,
        passed: failures.length === 0,
        failures
      }
    }
    if (result.modes.length) {
      result.summary = result.modes.map((mode) => ({
        mode: mode.name,
        ...mode.summary
      }))
    }
    const outputPath = opts.out || path.join(opts.workdir, 'result.json')
    fs.mkdirSync(path.dirname(outputPath), { recursive: true })
    fs.writeFileSync(outputPath, JSON.stringify(result, null, 2))
    console.log(
      `RAG eval：${result.corpus.documents} 篇文档 / ${result.corpus.chunks} 个切片` +
        (result.embedding ? ` / ${result.corpus.vectors || 0} 条向量` : '')
    )
    for (const mode of result.summary || []) {
      const stepPart = mode.stepCases
        ? `，步骤覆盖=${mode.stepCoverage}（${mode.stepCasesPassed}/${mode.stepCases} 例）`
        : ''
      console.log(
        `${mode.mode}：命中@1=${mode.hitAt1}/${mode.positive}，命中@5=${mode.hitAt5}/${mode.positive}，` +
          `MRR=${mode.mrr}，Recall@5=${mode.recallAt5}，无答案=${mode.noAnswerPassed}/${mode.noAnswerCases}` +
          `${stepPart}，来源字段=${mode.sourceFieldsValidRate}，平均=${formatDuration(mode.averageMs)}，` +
          `P50=${formatDuration(mode.p50Ms)}，P95=${formatDuration(mode.p95Ms)}`
      )
    }
    for (const mode of result.modes) {
      for (const failure of mode.thresholdCheck?.failures || []) {
        console.log(
          `${mode.name} 阈值未通过：${failure.metric} 实际 ${failure.actual} < ${failure.threshold}`
        )
      }
    }
    if (result.modes.some((mode) => mode.thresholdCheck && !mode.thresholdCheck.passed)) {
      process.exitCode = 1
    }
    if (result.corpus.missingExpectedTitles?.length) {
      console.log(`注意：问题集里有文档标题未找到：${result.corpus.missingExpectedTitles.join('、')}`)
    }
    console.log(`结果：${outputPath}`)
    if (result.corpus.failed) console.log(`导入失败 ${result.corpus.failed} 个文件，详见结果 JSON。`)
  } finally {
    svc.close()
  }
}

main().catch((e) => {
  console.error(`RAG eval 失败：${e && e.message ? e.message : String(e)}`)
  process.exitCode = 1
})
