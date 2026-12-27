import { describe, expect, it } from 'vitest'
import {
  looksLikeTaskCommand,
  parseIntentLabel,
  resolveChatTaskIntent,
  shouldPreferChat
} from '../app/core/task-intent.mjs'

describe('chat task intent', () => {
  it('recognizes common action commands', () => {
    for (const text of ['打开计算器', '帮我算一下 22+8', '把计算器关掉', '在记事本里写 你好', '看看屏幕上有什么']) {
      expect(looksLikeTaskCommand(text), text).toBe(true)
    }
  })

  it('leaves ordinary chat alone', () => {
    for (const text of ['今天好累啊', '现在几点了', '你觉得这个电影怎么样', '我打开了计算器']) {
      expect(looksLikeTaskCommand(text), text).toBe(false)
    }
  })

  it('prefers a model run_task call', () => {
    const r = resolveChatTaskIntent(
      [{ name: 'run_task', argsText: JSON.stringify({ task: '打开计算器' }) }],
      '打开计算器'
    )
    expect(r).toEqual({ task: '打开计算器', source: 'model-tool' })
  })

  it('falls back to heuristic only when the model did not call the tool', () => {
    expect(resolveChatTaskIntent([], '帮我算一下 22+8')).toEqual({
      task: '帮我算一下 22+8',
      source: 'heuristic'
    })
    expect(resolveChatTaskIntent([], '今天好累啊')).toBeNull()
  })

  it('parses strict intent labels and their common punctuation', () => {
    expect(parseIntentLabel('chat')).toBe('chat')
    expect(parseIntentLabel(' Task. ')).toBe('task')
    expect(parseIntentLabel('**task**')).toBe('task')
    expect(parseIntentLabel('聊天')).toBe('chat')
    expect(parseIntentLabel('任务')).toBe('task')
    expect(parseIntentLabel('answer')).toBe('answer')
    expect(parseIntentLabel(' Answer. ')).toBe('answer')
    expect(parseIntentLabel('回答')).toBe('answer')
    expect(parseIntentLabel('stop')).toBe('stop')
    expect(parseIntentLabel(' STOP. ')).toBe('stop')
    expect(parseIntentLabel('停止')).toBe('stop')
    expect(parseIntentLabel('停止任务')).toBe('stop')
    expect(parseIntentLabel('今天天气不错')).toBe('')
    expect(parseIntentLabel('')).toBe('')
  })

  it('corrects informational queries that a small model mislabels as task', () => {
    for (const text of [
      '嘉兴南湖旅游攻略',
      '帮我查一下乌镇的门票和开放时间',
      '今天嘉兴天气怎么样',
      '搜索今天浙江嘉兴天气',
      '嘉兴有什么好玩的地方'
    ]) {
      expect(shouldPreferChat(text), text).toBe(true)
    }
    for (const text of [
      '打开计算器',
      '帮我给坤坤发消息',
      '查一下天气，写到 E:\\天气.txt',
      '打开 B 站看会儿视频',
      '帮我算一下 22+8',
      '看看屏幕上有什么'
    ]) {
      expect(shouldPreferChat(text), text).toBe(false)
    }
  })
})
