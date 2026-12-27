import fs from 'node:fs'
import path from 'node:path'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'

function loadConfirmBubble() {
  const html = fs.readFileSync(path.join(process.cwd(), 'app', 'confirm-bubble.html'), 'utf8')
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'file:///confirm-bubble.html' })
  const win = dom.window as any
  const choose = vi.fn()
  win.confirmBubble = { choose }
  return { dom, win, choose }
}

const answerRequest = {
  id: 'answer-1',
  compact: true,
  risk: 'yellow',
  badge: '任务提问',
  question: '要用哪个文件？',
  input: { placeholder: '请输入…', submitId: 'send' },
  options: [
    { id: 'send', label: '发送', tone: 'primary' },
    { id: 'stop', label: '取消', tone: 'red' },
    { id: 'cancel', label: '稍后', tone: 'cancel' }
  ]
}

describe('回答气泡输入', () => {
  it('显示问题、输入框和三个操作，并从发送按钮带文字提交', () => {
    const { win, choose } = loadConfirmBubble()
    win.setConfirm(answerRequest)
    const doc = win.document
    expect(doc.body.classList.contains('answer')).toBe(true)
    expect(doc.getElementById('q').textContent).toBe('要用哪个文件？')
    expect(doc.getElementById('risk').textContent).toBe('任务提问')
    expect(doc.getElementById('answer-input').placeholder).toBe('请输入…')
    expect(doc.getElementById('q').getAttribute('title')).toBeNull()
    const buttons = [...doc.querySelectorAll('#opts button')].map((b: any) => b.textContent)
    expect(buttons).toEqual(['发送', '取消', '稍后'])

    doc.getElementById('answer-input').value = '用第二个'
    doc.querySelector('#opts button').click()
    expect(choose).toHaveBeenCalledWith('answer-1', 'send', '用第二个')
  })

  it('Enter 提交、Shift+Enter 不提交，空内容不提交', () => {
    const { win, choose } = loadConfirmBubble()
    win.setConfirm(answerRequest)
    const doc = win.document
    const input = doc.getElementById('answer-input')
    input.focus()

    input.value = '第二个'
    input.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(choose).toHaveBeenCalledTimes(1)
    expect(choose).toHaveBeenLastCalledWith('answer-1', 'send', '第二个')

    input.dispatchEvent(
      new win.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true })
    )
    expect(choose).toHaveBeenCalledTimes(1)

    input.value = '   '
    input.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(choose).toHaveBeenCalledTimes(1)
    expect(doc.activeElement).toBe(input)
  })

  it('普通确认框不显示回答输入，按钮仍按原方式提交', () => {
    const { win, choose } = loadConfirmBubble()
    win.setConfirm({
      id: 'confirm-1',
      compact: false,
      question: '允许操作吗？',
      options: [{ id: 'once', label: '允许' }]
    })
    const doc = win.document
    expect(doc.body.classList.contains('answer')).toBe(false)
    expect(doc.getElementById('answer-row').style.display).toBe('none')
    doc.querySelector('#opts button').click()
    expect(choose).toHaveBeenCalledWith('confirm-1', 'once')
  })
})
