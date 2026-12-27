import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createKnowledgeBase } from '../app/features/knowledge-base.mjs'
import {
  buildChatKnowledgeQuery,
  buildKnowledgeQuery,
  createKnowledgeTools,
  formatKnowledgeContext,
  hasSpecificKnowledgeTerms,
  retrieveKnowledgeContext
} from '../app/features/knowledge-retrieval.mjs'

const TEST_BASE = path.join(process.cwd(), '.tmp', '阶段2知识库测试')

describe('知识库检索与聊天只读工具', () => {
  let dir = ''
  let base: any
  let docId = ''
  let folderId = ''

  beforeAll(async () => {
    fs.mkdirSync(TEST_BASE, { recursive: true })
    dir = fs.mkdtempSync(path.join(TEST_BASE, 'kb-retrieval-'))
    base = createKnowledgeBase({ dataDir: dir, log: () => {}, seedBasicKnowledge: false })
    const svc = base.getService()
    folderId = svc.createFolder({ name: '记事本' }).id
    const doc = await svc.createDocument({
      title: '记事本另存为流程',
      kind: 'procedure',
      folderId,
      goal: '把当前内容另存到指定位置',
      steps: [
        { action: '打开文件菜单，选择另存为', observation: '出现另存为对话框' },
        { action: '填写文件名并保存', observation: '对话框关闭' }
      ],
      aliases: ['另存为流程'],
      source: 'manual',
      body: ''
    })
    docId = doc.id
  })

  afterAll(() => {
    base?.close()
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  })

  it('格式化知识块时保留标题、版本、文件夹、来源和片段，并受预算限制', async () => {
    const response = await base.search({ query: '记事本怎么另存为', limit: 5 })
    const formatted = formatKnowledgeContext(response.results, {
      maxChars: 2000,
      maxDocs: 3,
      maxChunksPerDoc: 3,
      maxChunkChars: 300
    })
    expect(formatted.docs).toBeGreaterThan(0)
    expect(formatted.refs[0].docId).toBe(docId)
    expect(formatted.refs[0].version).toBe(1)
    expect(formatted.refs[0].folderPath).toBe('记事本')
    expect(formatted.text).toContain('记事本另存为流程')
    expect(formatted.text).toContain('v1')
    expect(formatted.chars).toBeLessThanOrEqual(2000)

    const withIds = formatKnowledgeContext(response.results, {
      maxChars: 2000,
      maxDocs: 3,
      maxChunksPerDoc: 3,
      maxChunkChars: 300,
      includeDocIds: true
    })
    expect(withIds.text).toContain(`id=${docId}`)
  })

  it('knowledge_search / knowledge_read 只读返回文档和来源引用', async () => {
    const [searchTool, readTool] = createKnowledgeTools(base, { log: () => {} })
    const searched = await searchTool.execute({}, { query: '记事本怎么另存为' })
    expect(searched.ok).toBe(true)
    expect(searched.value.knowledgeRefs[0].docId).toBe(docId)
    expect(searched.text).toContain('记事本另存为流程')
    expect(searched.text).toContain(`id=${docId}`)

    const read = await readTool.execute({}, { docId })
    expect(read.ok).toBe(true)
    expect(read.text).toContain('打开文件菜单，选择另存为')
    expect(read.value.knowledgeRefs[0].docId).toBe(docId)
    expect(read.value.knowledgeRefs[0].version).toBe(1)

    const missing = await readTool.execute({}, { docId: 'kb-not-exists' })
    expect(missing.ok).toBe(false)
  })

  it('分享检索查询时带上最近聊天上下文', () => {
    const query = buildKnowledgeQuery('那微信呢', [
      { role: 'user', content: '先看看记事本怎么另存为' },
      { role: 'assistant', content: '可以按步骤操作' }
    ])
    expect(query.startsWith('那微信呢')).toBe(true)
    expect(query).toContain('记事本怎么另存为')
    expect(query).toContain('那微信呢')
  })

  it('聊天自动检索：当前问题有具体词时不带上一轮话题，代词追问才带上下文', async () => {
    const recent = [
      { role: 'user', content: '记事本怎么另存为' },
      { role: 'assistant', content: '打开文件菜单，选择另存为' }
    ]
    const weatherQuery = buildChatKnowledgeQuery(base, '今天嘉兴天气怎么样', recent)
    expect(weatherQuery).toBe('今天嘉兴天气怎么样')
    expect(weatherQuery).not.toContain('记事本')

    const weatherResponse = await base.search({
      query: weatherQuery,
      limit: 5,
      minScore: 6,
      requireStrongEvidence: true
    })
    expect(weatherResponse.results).toHaveLength(0)

    const followUpQuery = buildChatKnowledgeQuery(base, '怎么弄', recent)
    expect(followUpQuery.startsWith('怎么弄')).toBe(true)
    expect(followUpQuery).toContain('记事本怎么另存为')

    expect(hasSpecificKnowledgeTerms(['今天嘉', '天嘉兴'])).toBe(true)
    expect(hasSpecificKnowledgeTerms(['微信'])).toBe(true)
    expect(hasSpecificKnowledgeTerms(['然后呢', '继续'])).toBe(false)
    expect(hasSpecificKnowledgeTerms(['弄'])).toBe(false)
  })

  it('injects a complete ordered procedure without duplicate generated body chunks', async () => {
    const svc = base.getService()
    const actions = Array.from(
      { length: 15 },
      (_, index) => `第${index + 1}步：在门禁系统里完成第${index + 1}项操作`
    )
    const procedure = await svc.createDocument({
      title: '门禁授权流程',
      kind: 'procedure',
      goal: '为指定人员配置指定门禁',
      prerequisites: '已登录门禁系统，已确认人员、门禁和有效期',
      validation: '人员权限列表显示目标门禁且状态生效',
      steps: actions.map((action, index) => ({
        action,
        observation: `页面显示第${index + 1}项已处理`,
        branch: '找不到入口时返回首页重新进入',
        recovery: '刷新页面后重试',
        note: '不要跳过验证信息'
      })),
      body: '',
      source: 'manual'
    })
    const rows = (svc as any).db
      .prepare('SELECT chunk_kind AS kind, count(*) AS count FROM chunks WHERE doc_id = ? GROUP BY chunk_kind')
      .all(procedure.id) as Array<{ kind: string; count: number }>
    expect(rows.some((row) => row.kind === 'procedure_body')).toBe(false)

    const cua = await retrieveKnowledgeContext(
      base,
      { query: '门禁授权流程' },
      { maxChars: 6000, maxDocs: 3, maxChunksPerDoc: 5, maxChunkChars: 700 }
    )
    expect(cua.refs.some((ref: any) => ref.docId === procedure.id)).toBe(true)
    expect(actions.every((action) => cua.text.includes(action))).toBe(true)
    const positions = actions.map((action) => cua.text.indexOf(action))
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)

    const chat = await retrieveKnowledgeContext(
      base,
      { query: '门禁授权流程' },
      { maxChars: 1800, maxDocs: 3, maxChunksPerDoc: 3, maxChunkChars: 500 }
    )
    expect(actions.every((action) => chat.text.includes(action))).toBe(true)
  })
})
