import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { KnowledgeService } from '../src/kb/service.js'
import type { CreateDocumentInput } from '../src/kb/types.js'
import type { KnowledgeEntity } from '../src/kb/types.js'
import { SEED } from '../src/knowledge/seed.js'

const TEST_BASE = path.join(process.cwd(), '.tmp', '阶段2知识库测试')
const TEST_ENTITIES: KnowledgeEntity[] = SEED.map((entity) => ({
  ...entity,
  type: entity.type || 'desktop'
}))

function proc(overrides: Partial<CreateDocumentInput> = {}): CreateDocumentInput {
  return {
    title: '记事本另存为',
    kind: 'procedure',
    entityId: 'notepad',
    aliases: ['另存为', 'Save As'],
    tags: ['记事本'],
    source: 'manual',
    goal: '把当前记事本内容保存到指定位置',
    prerequisites: '记事本已打开并且有内容',
    validation: '另存为对话框关闭，目标文件保存成功',
    pitfalls: '不同 Windows 版本的记事本菜单可能略有差异',
    body: '',
    steps: [
      { action: '按 Ctrl+Shift+S，或点击“文件 → 另存为”', observation: '出现另存为对话框' },
      { action: '选择保存位置，输入文件名并点击“保存”', observation: '对话框关闭，标题栏显示新文件名' }
    ],
    ...overrides
  }
}

describe('knowledge base core', () => {
  let dir = ''
  let svc: KnowledgeService

  beforeAll(() => {
    fs.mkdirSync(TEST_BASE, { recursive: true })
    dir = fs.mkdtempSync(path.join(TEST_BASE, 'kb-core-'))
    svc = new KnowledgeService({
      root: path.join(dir, 'knowledge'),
      log: () => {},
      seedBasicKnowledge: false,
      entities: TEST_ENTITIES
    })
  })

  afterAll(() => {
    svc.close()
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  })

  it('保存即进入检索，中文短词和别名都能命中', async () => {
    const doc = await svc.createDocument(proc())
    expect(doc.versions).toHaveLength(1)
    const full = svc.search({ query: '记事本怎么另存为' })
    expect(full.results[0]?.docId).toBe(doc.id)
    expect(full.results[0]?.title).toBe('记事本另存为')
    expect(full.results[0]?.snippet.length).toBeGreaterThan(0)
    expect(svc.search({ query: '另存' }).results[0]?.docId).toBe(doc.id)
    expect(svc.search({ query: 'Save As' }).results[0]?.docId).toBe(doc.id)
  })

  it('修改后新版立即生效，旧内容不再出现在检索结果里', async () => {
    const input = proc({ title: '记事本另存为（新版）', validation: '旧版甲甲甲' })
    const doc = await svc.createDocument(input)
    const updated = await svc.updateDocument(doc.id, {
      ...input,
      title: '记事本另存为（新版）',
      validation: '新版乙乙乙',
      steps: [
        { action: '按 Ctrl+Shift+S', observation: '出现另存为对话框' },
        { action: '填写桌面路径并保存', observation: '对话框关闭，标题栏显示新文件名' }
      ]
    })
    expect(updated.versions.map((v) => v.version)).toEqual([2, 1])
    expect(updated.currentVersion).toBe(2)
    expect(svc.search({ query: '旧版甲甲甲' }).results).toHaveLength(0)
    expect(svc.search({ query: '新版乙乙乙' }).results[0]?.docId).toBe(doc.id)
    expect(svc.search({ query: '新版乙乙乙' }).results[0]?.version).toBe(2)
  })

  it('导入 Markdown 流程到文件夹，自动识别并保留原件', async () => {
    const folder = svc.createFolder({ name: '记事本' })
    expect(folder.entityId).toBe('notepad')
    const file = path.join(dir, '记事本另存为.md')
    fs.writeFileSync(
      file,
      `---\ntitle: 记事本另存为\ntype: procedure\naliases:\n  - 另存为\n  - Save As\ngoal: 把记事本内容保存到磁盘\nprerequisites: 记事本已打开\nsteps:\n  - action: 打开“文件”菜单\n    observation: 菜单出现“另存为”\n  - action: 点击“另存为”并保存\n    observation: 对话框关闭，标题栏显示新名字\nvalidation: 目标位置出现保存后的文件\n---\n\n## 目标\n\n把记事本内容保存到磁盘。\n\n## 验证\n\n目标文件存在。\n`,
      'utf8'
    )
    const result = await svc.importFile(file, { folderId: folder.id })
    expect(result.ok).toBe(true)
    expect(result.documentId).toBeTruthy()
    expect(result.kind).toBe('procedure')
    expect(result.entityId).toBe('notepad')
    const detail = svc.getDocument(result.documentId!)
    expect(detail.folderId).toBe(folder.id)
    expect(detail.folderPath).toBe('记事本')
    expect(detail.versions[0].steps?.length).toBe(2)
    expect(detail.versions[0].originalFiles.some((f) => f.endsWith('记事本另存为.md'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'knowledge', 'original', detail.id, 'v1', '记事本另存为.md'))).toBe(true)
    expect(svc.search({ query: '记事本另存为' }).results.some((r) => r.docId === detail.id)).toBe(true)
  })

  it('解析失败保留原件并标失败；索引失败可重试', async () => {
    const folder = svc.createFolder({ name: '损坏文档目录' })
    const bad = path.join(dir, '损坏的Word文档.docx')
    fs.writeFileSync(bad, '这不是一个真正的 docx 文件')
    const result = await svc.importFile(bad, { folderId: folder.id })
    expect(result.ok).toBe(true)
    expect(result.parseStatus).toBe('failed')
    const doc = svc.getDocument(result.documentId!)
    expect(doc.versions[0].parseStatus).toBe('failed')
    expect(doc.index.status).toBe('failed')
    expect(doc.versions[0].originalFiles.length).toBe(1)
    const retried = svc.retryIndex(doc.id)
    expect(retried.status).toBe('failed')
  })

  it('从 Markdown 重建后文档仍在，并保留所属文件夹和检索能力', async () => {
    const folder = svc.createFolder({ name: '微信' })
    const doc = await svc.createDocument(
      proc({
        title: '微信发消息',
        entityId: 'wechat',
        folderId: folder.id,
        goal: '给微信联系人发送一条文字消息',
        steps: [
          { action: '打开微信并进入联系人聊天', observation: '看到聊天窗口和输入框' },
          { action: '在输入框输入内容并点击发送', observation: '聊天区出现刚发送的消息' }
        ]
      })
    )
    const report = svc.rebuildIndex({ fromFiles: true })
    expect(report.documents).toBeGreaterThan(0)
    // 之前故意留下的损坏 docx 解析失败会如实记为 1 条错误，不影响其他文档。
    expect(report.errors.length).toBeLessThanOrEqual(1)
    expect(svc.search({ query: '微信 发消息' }).results[0]?.entityId).toBe('wechat')
    const after = svc.getDocument(doc.id)
    expect(after.folderId).toBe(folder.id)
    expect(after.folderPath).toBe('微信')
    expect(fs.existsSync(path.join(dir, 'knowledge', 'documents', doc.id, 'v1.md'))).toBe(true)
  })

  it('删除文档会移除索引和原件', async () => {
    const doc = await svc.createDocument(
      proc({
        title: '待删除流程',
        entityId: 'calc',
        steps: [{ action: '打开计算器', observation: '计算器窗口出现' }]
      })
    )
    expect(svc.search({ query: '待删除流程' }).results.length).toBe(1)
    const result = await svc.deleteDocument(doc.id)
    expect(result.warnings).toEqual([])
    expect(svc.search({ query: '待删除流程' }).results).toHaveLength(0)
    expect(fs.existsSync(path.join(dir, 'knowledge', 'documents', doc.id))).toBe(false)
    expect(fs.existsSync(path.join(dir, 'knowledge', 'original', doc.id))).toBe(false)
  })

  it('移动文件只改归属和作用域，不产生新版本，frontmatter 同步更新', async () => {
    const calc = svc.createFolder({ name: '计算器' })
    const temp = svc.createFolder({ name: '临时搬家夹' })
    expect(calc.entityId).toBe('calc')
    const doc = await svc.createDocument({
      title: '移动作用域测试',
      folderId: calc.id,
      body: '移动作用域唯一词丙丙丙，只有这篇文档有。',
      source: 'manual'
    })
    expect(doc.entityId).toBe('calc')
    const moved = svc.moveDocument(doc.id, temp.id)
    expect(moved.folderId).toBe(temp.id)
    expect(moved.folderPath).toBe('临时搬家夹')
    expect(moved.entityId).toBe('general')
    expect(moved.versions).toHaveLength(1)
    expect(moved.currentVersion).toBe(1)
    expect(
      svc.search({ query: '移动作用域唯一词丙丙丙', entityId: 'calc', includeGeneral: false }).results
    ).toHaveLength(0)
    expect(
      svc.search({ query: '移动作用域唯一词丙丙丙', entityId: 'general' }).results.some(
        (r) => r.docId === doc.id
      )
    ).toBe(true)
    const md = fs.readFileSync(path.join(dir, 'knowledge', 'documents', doc.id, 'v1.md'), 'utf8')
    expect(md).toContain(`folder_id: ${temp.id}`)
    expect(md).toContain('entity_id: general')
    const back = svc.moveDocument(doc.id, calc.id)
    expect(back.entityId).toBe('calc')
    expect(
      svc.search({ query: '移动作用域唯一词丙丙丙', entityId: 'calc', includeGeneral: false }).results.some(
        (r) => r.docId === doc.id
      )
    ).toBe(true)
  })

  it('文件夹改名或移动后，刷新子树文档的实体作用域', async () => {
    const paint = svc.createFolder({ name: '画图' })
    const child = svc.createFolder({ name: '设置', parentId: paint.id })
    const archive = svc.createFolder({ name: '临时归档夹' })
    expect(paint.entityId).toBe('mspaint')
    const doc = await svc.createDocument({
      title: '子树作用域测试',
      folderId: child.id,
      body: '子树作用域唯一词丁丁丁，只有这篇文档有。',
      source: 'manual'
    })
    expect(doc.entityId).toBe('mspaint')
    const moved = svc.updateFolder(paint.id, { parentId: archive.id })
    expect(moved.entityId).toBeNull()
    const afterMove = svc.getDocument(doc.id)
    expect(afterMove.entityId).toBe('general')
    expect(afterMove.versions).toHaveLength(1)
    expect(
      svc.search({ query: '子树作用域唯一词丁丁丁', entityId: 'mspaint', includeGeneral: false }).results
    ).toHaveLength(0)
    const restored = svc.updateFolder(paint.id, { parentId: null })
    expect(restored.entityId).toBe('mspaint')
    expect(svc.getDocument(doc.id).entityId).toBe('mspaint')
    const renamed = svc.updateFolder(paint.id, { name: '画图旧' })
    expect(renamed.entityId).toBeNull()
    expect(svc.getDocument(doc.id).entityId).toBe('general')
  })

  it('实体作用域可包含通用知识，可排除通用知识，并可包含宿主', async () => {
    const general = await svc.createDocument({
      title: '通用范围测试文档',
      kind: 'note',
      entityId: 'general',
      body: '层级范围测试正文，只有通用知识里才有这句话。',
      aliases: [],
      tags: [],
      source: 'manual'
    })
    const notepad = await svc.createDocument({
      title: '记事本范围测试文档',
      kind: 'note',
      entityId: 'notepad',
      body: '层级范围测试正文，记事本自己的说明。',
      aliases: [],
      tags: [],
      source: 'manual'
    })
    const withGeneral = svc.search({
      query: '层级范围测试',
      entityId: 'notepad',
      includeGeneral: true
    })
    expect(withGeneral.results.some((r) => r.docId === general.id)).toBe(true)
    expect(withGeneral.results.some((r) => r.docId === notepad.id)).toBe(true)
    const withoutGeneral = svc.search({
      query: '层级范围测试',
      entityId: 'notepad',
      includeGeneral: false
    })
    expect(withoutGeneral.results.some((r) => r.docId === general.id)).toBe(false)
    expect(withoutGeneral.results.some((r) => r.docId === notepad.id)).toBe(true)
    expect(svc.buildScopeStack('notepad')).toContain('general')
    const scoped = svc.search({
      query: '层级范围测试',
      entityId: 'notepad',
      perScopeLimit: 1,
      limit: 1
    })
    expect(scoped.results[0]?.docId).toBe(notepad.id)
    expect(svc.buildScopeStack('bilibili-web')).toEqual(
      expect.arrayContaining(['bilibili-web', 'chrome', 'general'])
    )
  })

  it('文件夹自动关联实体别名，子文件夹里的文档也能用 LOL 搜到', async () => {
    const lol = svc.createFolder({ name: '英雄联盟' })
    expect(lol.entityId).toBe('lol')
    expect(lol.aliases.map((a) => a.toLowerCase())).toContain('lol')
    const settings = svc.createFolder({ name: '设置', parentId: lol.id })
    expect(settings.path).toBe('英雄联盟 / 设置')
    expect(settings.entityId).toBeNull()
    const doc = await svc.createDocument({
      title: '操作手册',
      folderId: settings.id,
      body: '游戏内打开设置并调整显示选项。',
      source: 'manual'
    })
    expect(doc.entityId).toBe('lol')
    expect(svc.search({ query: 'LOL' }).results.some((r) => r.docId === doc.id)).toBe(true)
    expect(svc.listFolders().find((f) => f.id === lol.id)?.aliases).toContain('lol')
    expect(svc.listFolders().find((f) => f.id === settings.id)?.path).toBe('英雄联盟 / 设置')
  })

  it('文件夹重名、非空删除和递归删除', async () => {
    const parent = svc.createFolder({ name: '删除测试' })
    const child = svc.createFolder({ name: '子目录', parentId: parent.id })
    expect(() => svc.createFolder({ name: '删除测试' })).toThrow('同名文件夹')
    const doc = await svc.createDocument({
      title: '删除测试文件',
      folderId: child.id,
      body: '删除测试内容'
    })
    await expect(svc.deleteFolder(parent.id, { recursive: false })).rejects.toThrow('还有内容')
    const deleted = await svc.deleteFolder(parent.id, { recursive: true })
    expect(deleted.deletedDocuments).toBe(1)
    expect(deleted.deletedFolders).toBe(2)
    expect(svc.listFolders().some((f) => f.id === parent.id || f.id === child.id)).toBe(false)
    expect(svc.search({ query: '删除测试文件' }).results.some((r) => r.docId === doc.id)).toBe(false)
  })

  it('重名文件夹确认合并：递归合并子文件夹，文档全部保留', async () => {
    const target = svc.createFolder({ name: '合并目标A' })
    const targetChild = svc.createFolder({ name: '同名子目录', parentId: target.id })
    const source = svc.createFolder({ name: '合并来源A' })
    const sourceConflictChild = svc.createFolder({ name: '同名子目录', parentId: source.id })
    const sourceOnlyChild = svc.createFolder({ name: '仅来源子目录', parentId: source.id })
    const sourceDoc = await svc.createDocument({
      title: '来源合并文档',
      folderId: source.id,
      body: '来源合并内容'
    })
    const sourceChildDoc = await svc.createDocument({
      title: '来源子目录合并文档',
      folderId: sourceConflictChild.id,
      body: '子目录合并内容'
    })
    const targetChildDoc = await svc.createDocument({
      title: '目标子目录文档',
      folderId: targetChild.id,
      body: '目标内容'
    })
    expect(() => svc.updateFolder(source.id, { name: target.name })).toThrow('同名文件夹')
    const merged = svc.updateFolder(source.id, { name: target.name, merge: true })
    expect(merged.id).toBe(target.id)
    expect(svc.listFolders().some((f) => f.id === source.id || f.id === sourceConflictChild.id)).toBe(
      false
    )
    expect(svc.listFolders().find((f) => f.id === sourceOnlyChild.id)?.parentId).toBe(target.id)
    expect(svc.listFolders().find((f) => f.id === sourceOnlyChild.id)?.path).toBe(
      '合并目标A / 仅来源子目录'
    )
    expect(svc.getDocument(sourceDoc.id).folderId).toBe(target.id)
    expect(svc.getDocument(sourceDoc.id).folderPath).toBe('合并目标A')
    expect(svc.getDocument(sourceChildDoc.id).folderId).toBe(targetChild.id)
    expect(svc.getDocument(targetChildDoc.id).folderId).toBe(targetChild.id)
    expect(svc.search({ query: '来源合并文档' }).results.some((r) => r.docId === sourceDoc.id)).toBe(
      true
    )
  })

  it('移动到同名文件夹所在位置时按确认合并', async () => {
    const destination = svc.createFolder({ name: '移动合并目的地B' })
    const destinationChild = svc.createFolder({ name: '同名移动目录', parentId: destination.id })
    const source = svc.createFolder({ name: '同名移动目录' })
    const doc = await svc.createDocument({
      title: '移动合并文档',
      folderId: source.id,
      body: '移动合并内容'
    })
    expect(() => svc.updateFolder(source.id, { parentId: destination.id })).toThrow('同名文件夹')
    const merged = svc.updateFolder(source.id, { parentId: destination.id, merge: true })
    expect(merged.id).toBe(destinationChild.id)
    expect(svc.listFolders().some((f) => f.id === source.id)).toBe(false)
    expect(svc.getDocument(doc.id).folderId).toBe(destinationChild.id)
    expect(svc.getDocument(doc.id).folderPath).toBe('移动合并目的地B / 同名移动目录')
  })

  it('内置“基础知识”文件夹置顶、不可删除，种子文档删除后不补回', async () => {
    const seedDir = fs.mkdtempSync(path.join(TEST_BASE, 'kb-basic-'))
    let seeded: KnowledgeService | null = null
    try {
      const root = path.join(seedDir, 'knowledge')
      seeded = new KnowledgeService({ root, log: () => {} })
      const folders = seeded.listFolders()
      const basic = folders.find((folder) => folder.name === '基础知识')
      if (!basic) throw new Error('基础知识文件夹没有创建')
      expect(basic.isSystem).toBe(true)
      expect(folders[0]?.id).toBe(basic.id)
      const docs = seeded.listDocuments({ folderId: basic.id, limit: 100 })
      expect(docs).toHaveLength(5)
      expect(docs.some((doc) => doc.title === '电脑基础-常用快捷键.md')).toBe(true)
      expect(seeded.search({ query: '快捷键' }).results.length).toBeGreaterThan(0)
      await expect(seeded.deleteFolder(basic.id, { recursive: true })).rejects.toThrow(
        '内置文件夹不能删除'
      )
      expect(() => seeded!.updateFolder(basic.id, { name: '改名' })).toThrow(
        '内置文件夹不能重命名或移动'
      )
      expect(() => seeded!.updateFolder(basic.id, { parentId: null })).toThrow(
        '内置文件夹不能重命名或移动'
      )
      const child = seeded.createFolder({ name: '测试子目录', parentId: basic.id })
      expect(child.parentId).toBe(basic.id)
      await seeded.deleteFolder(child.id, { recursive: true })
      const removed = docs[0]
      await seeded.deleteDocument(removed.id)
      seeded.close()
      seeded = new KnowledgeService({ root, log: () => {} })
      const again = seeded.listDocuments({ folderId: basic.id, limit: 100 })
      expect(again).toHaveLength(4)
      expect(again.some((doc) => doc.id === removed.id)).toBe(false)
    } finally {
      seeded?.close()
      fs.rmSync(seedDir, { recursive: true, force: true })
    }
  })

  it('同名导入可预览冲突，覆盖时更新原文档并保留旧版本', async () => {
    const folder = svc.createFolder({ name: '覆盖导入测试' })
    const oldFile = path.join(dir, '覆盖旧版', '同名说明.md')
    const newFile = path.join(dir, '覆盖新版', '同名说明.md')
    fs.mkdirSync(path.dirname(oldFile), { recursive: true })
    fs.mkdirSync(path.dirname(newFile), { recursive: true })
    fs.writeFileSync(oldFile, '---\ntitle: 覆盖旧标题\naliases:\n  - 旧别名\n---\n\n旧内容甲甲甲\n', 'utf8')
    fs.writeFileSync(newFile, '---\ntitle: 覆盖新标题\n---\n\n新内容乙乙乙\n', 'utf8')

    const first = await svc.importFile(oldFile, { folderId: folder.id })
    expect(first.ok, first.error || '').toBe(true)
    const docId = first.documentId!

    const conflicts = svc.findImportFileConflicts([newFile], { folderId: folder.id })
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].documentId).toBe(docId)
    expect(conflicts[0].filename).toBe('同名说明.md')
    expect(conflicts[0].duplicateCount).toBe(1)
    expect(svc.findImportFileConflicts([newFile], { folderId: null })).toHaveLength(0)

    const overwritten = await svc.importFile(newFile, {
      folderId: folder.id,
      overwriteDocumentId: docId
    })
    expect(overwritten.ok, overwritten.error || '').toBe(true)
    expect(overwritten.documentId).toBe(docId)
    const detail = svc.getDocument(docId)
    expect(detail.title).toBe('覆盖旧标题')
    expect(detail.versions.map((version) => version.version)).toEqual([2, 1])
    expect(detail.versions[0].body).toContain('新内容乙乙乙')
    expect(detail.versions[0].originalFiles.some((file) => file.endsWith('同名说明.md'))).toBe(true)
    expect(detail.aliases).toContain('旧别名')
    expect(svc.search({ query: '旧内容甲甲甲' }).results.some((result) => result.docId === docId)).toBe(
      false
    )
    expect(svc.search({ query: '新内容乙乙乙' }).results.some((result) => result.docId === docId)).toBe(
      true
    )
  })

  it('覆盖导入解析失败时仍生成新版本并保留原件', async () => {
    const folder = svc.createFolder({ name: '覆盖解析失败测试' })
    const goodFile = path.join(dir, '覆盖成功', '覆盖失败样例.docx')
    const badFile = path.join(dir, '覆盖失败', '覆盖失败样例.docx')
    fs.mkdirSync(path.dirname(goodFile), { recursive: true })
    fs.mkdirSync(path.dirname(badFile), { recursive: true })
    fs.copyFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'kb', 'kb-sample.docx'), goodFile)
    fs.writeFileSync(badFile, '')

    const first = await svc.importFile(goodFile, { folderId: folder.id })
    expect(first.ok, first.error || '').toBe(true)
    const docId = first.documentId!
    const overwritten = await svc.importFile(badFile, {
      folderId: folder.id,
      overwriteDocumentId: docId
    })
    expect(overwritten.ok, overwritten.error || '').toBe(true)
    expect(overwritten.documentId).toBe(docId)
    expect(overwritten.parseStatus).toBe('failed')
    const detail = svc.getDocument(docId)
    expect(detail.versions.map((version) => version.version)).toEqual([2, 1])
    expect(detail.versions[0].parseStatus).toBe('failed')
    expect(detail.versions[1].parseStatus).toBe('ok')
    expect(detail.versions[0].originalFiles.some((file) => file.endsWith('覆盖失败样例.docx'))).toBe(
      true
    )
  })
})
