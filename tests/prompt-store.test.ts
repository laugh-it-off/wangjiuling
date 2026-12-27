import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPromptStore } from '../app/core/prompt-store.mjs'
import { DEFAULT_PROMPTS } from '../app/core/prompt-defaults.mjs'

let tmpDir = ''

beforeAll(() => {
  const root = path.join(process.cwd(), '.tmp')
  fs.mkdirSync(root, { recursive: true })
  tmpDir = fs.mkdtempSync(path.join(root, 'prompt-store-test-'))
})

afterAll(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('prompt store', () => {
  it('uses defaults before the admin saves anything', () => {
    const store = createPromptStore({ dataDir: tmpDir })
    expect(store.getPrompts()).toEqual(DEFAULT_PROMPTS)
    expect(fs.existsSync(store.filePath)).toBe(false)
  })

  it('saves only overrides and keeps the other prompts at defaults', () => {
    const store = createPromptStore({ dataDir: tmpDir })
    const r = store.savePrompts({ intent: '只输出 chat 或 task' })
    expect(r.ok).toBe(true)
    expect(store.getPrompts().intent).toBe('只输出 chat 或 task')
    expect(store.getPrompts().chat).toBe(DEFAULT_PROMPTS.chat)
    expect(JSON.parse(fs.readFileSync(store.filePath, 'utf8'))).toEqual({
      version: 1,
      intent: '只输出 chat 或 task'
    })
  })

  it('resets one prompt to default and deletes an empty override file', () => {
    const store = createPromptStore({ dataDir: tmpDir })
    const r = store.resetPrompts('intent')
    expect(r.ok).toBe(true)
    expect(store.getPrompts().intent).toBe(DEFAULT_PROMPTS.intent)
    expect(fs.existsSync(store.filePath)).toBe(false)
  })

  it('only persists values that differ from the current defaults', () => {
    const store = createPromptStore({ dataDir: tmpDir })
    expect(store.savePrompts(DEFAULT_PROMPTS).ok).toBe(true)
    expect(fs.existsSync(store.filePath)).toBe(false)
    expect(store.savePrompts({ ...DEFAULT_PROMPTS, chat: 'CUSTOM_CHAT' }).ok).toBe(true)
    expect(JSON.parse(fs.readFileSync(store.filePath, 'utf8'))).toEqual({
      version: 1,
      chat: 'CUSTOM_CHAT'
    })
    expect(store.resetPrompts('chat').ok).toBe(true)
  })

  it('rejects empty prompts and empty patches', () => {
    const store = createPromptStore({ dataDir: tmpDir })
    expect(store.savePrompts({ chat: '   ' }).ok).toBe(false)
    expect(store.savePrompts({}).ok).toBe(false)
    expect(store.resetPrompts('missing').ok).toBe(false)
  })

  it('ships all model prompt foundations as defaults', () => {
    expect(DEFAULT_PROMPTS.intent).toContain('去玩会儿某个游戏')
    expect(DEFAULT_PROMPTS.intent).toContain('打开某个视频站看会儿视频')
    expect(DEFAULT_PROMPTS.intent).not.toContain('微信')
    expect(DEFAULT_PROMPTS.intent).not.toContain('记事本')
    expect(DEFAULT_PROMPTS.intent).toContain('查天气')
    expect(DEFAULT_PROMPTS.intent).toContain('chat、task 或 stop')
    expect(DEFAULT_PROMPTS.intent).toContain('任务正在等待回答')
    expect(DEFAULT_PROMPTS.intent).toContain('answer')
    expect(DEFAULT_PROMPTS.intent).toContain('停止吧')
    expect(DEFAULT_PROMPTS.chat).toContain('web_search')
    expect(DEFAULT_PROMPTS.task).toContain('直接工具')
    expect(DEFAULT_PROMPTS.task).toContain('受控任务 Agent')
    expect(DEFAULT_PROMPTS.task).toContain('当前人设')
    expect(DEFAULT_PROMPTS.cua).toContain('当前人设')
    expect(DEFAULT_PROMPTS.monologue).toContain('当前人设')
    expect(DEFAULT_PROMPTS.interaction).toContain('当前人设')
    expect(DEFAULT_PROMPTS.task).not.toContain('王久灵')
    expect(DEFAULT_PROMPTS.cua).not.toContain('王久灵')
    expect(DEFAULT_PROMPTS.task).toContain('agent_finish')
    expect(DEFAULT_PROMPTS.task).toContain('放在清晰的分隔标记里')
    expect(DEFAULT_PROMPTS.task).toContain('包括单行短文本')
    expect(DEFAULT_PROMPTS.task).toContain('不要在原文前后补句号、空格、引号或其他标点')
    expect(DEFAULT_PROMPTS.task).toContain('行首的“第一行：”等标签也属于正文')
    expect(DEFAULT_PROMPTS.task).toContain('可以作为同一个界面子目标交给 computer_use 批量执行')
    expect(DEFAULT_PROMPTS.task).toContain('不要每行文字或每次核对都另起一个 CUA 段')
    expect(DEFAULT_PROMPTS.task).toContain('必须先调用 ask_user 工具向用户提问')
    expect(DEFAULT_PROMPTS.task).toContain('继续用 ask_user 等待')
    expect(DEFAULT_PROMPTS.task).toContain('只调用 ask_user')
    expect(DEFAULT_PROMPTS.task).toContain('不要启动应用、开始界面操作或触发录屏')
    expect(DEFAULT_PROMPTS.task).not.toContain('最多 12 个步骤')
    expect(DEFAULT_PROMPTS.memory).toContain('"memories"')
    expect(DEFAULT_PROMPTS.memory).toContain('relationship')
    expect(DEFAULT_PROMPTS.memory).not.toContain('"facts"')
    expect(DEFAULT_PROMPTS.memory).toContain('不要记录密码')
    expect(DEFAULT_PROMPTS.daily).toContain('银行卡')
    expect(DEFAULT_PROMPTS.daily).toContain('不要写日期前缀')
    expect(DEFAULT_PROMPTS.daily).toContain('测试或调试桌宠')
    expect(DEFAULT_PROMPTS.daily).toContain('只输出 JSON')
    expect(DEFAULT_PROMPTS.daily).toContain('summary')
    expect(DEFAULT_PROMPTS.cua).toContain('【动作方式】')
    expect(DEFAULT_PROMPTS.cua).toContain('【完成】')
    expect(DEFAULT_PROMPTS.cua).toContain('逐字复制目标给出的输入文本')
    expect(DEFAULT_PROMPTS.cua).toContain('包括行首标签、编号、标点、空格和换行')
    expect(DEFAULT_PROMPTS.cua).toContain('优先使用当前观察中的 UIA/OCR 文本')
    expect(DEFAULT_PROMPTS.cua).toContain('不要为核对使用 Ctrl+A、Ctrl+C 或读取剪贴板')
    expect(DEFAULT_PROMPTS.monologue).toContain('第一人称自言自语')
    expect(DEFAULT_PROMPTS.interaction).toContain('15–30')
    expect(DEFAULT_PROMPTS.sticker).toContain('"id"')
    expect(DEFAULT_PROMPTS.research).toContain('{{maxQueries}}')
    for (const prompt of Object.values(DEFAULT_PROMPTS)) {
      expect(prompt.startsWith('【角色】\n')).toBe(true)
      expect(prompt).toContain('\n\n【输出】\n')
      expect(prompt).not.toContain('大肥鱼')
    }
  })

  it('accepts the newly exposed prompt types and can reset them', () => {
    const store = createPromptStore({ dataDir: tmpDir })
    expect(store.savePrompts({ cua: 'CUSTOM_CUA', research: 'CUSTOM_RESEARCH' }).ok).toBe(true)
    expect(store.getPrompts().cua).toBe('CUSTOM_CUA')
    expect(store.getPrompts().research).toBe('CUSTOM_RESEARCH')
    expect(store.resetPrompts('cua').ok).toBe(true)
    expect(store.resetPrompts('research').ok).toBe(true)
    expect(store.getPrompts().cua).toBe(DEFAULT_PROMPTS.cua)
    expect(fs.existsSync(store.filePath)).toBe(false)
  })
})
