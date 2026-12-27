// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it } from 'vitest'

let dom: JSDOM | null = null

function loadBubble(contentHeight: number, scrollHeight: number) {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'app', 'bubble.html'), 'utf8')
  dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'file:///E:/day/bubble.html'
  })
  const win = dom.window as any
  const content = win.document.getElementById('content') as HTMLElement
  Object.defineProperty(content, 'clientHeight', { configurable: true, value: contentHeight })
  Object.defineProperty(content, 'scrollHeight', { configurable: true, get: () => scrollHeight })
  return { win, content }
}

afterEach(() => {
  dom?.window.close()
  dom = null
})

describe('normal text bubble scrolling', () => {
  it('caps content height and reports a slow auto-scroll for overflowing text', () => {
    const { win } = loadBubble(72, 372)
    const style = win.document.querySelector('style')!.textContent || ''
    expect(style).toContain('max-height: calc(100vh - 28px)')
    expect(style).toContain('overflow-y: hidden')
    expect(win.setBubble('很长很长的文字', 0)).toEqual({ typeMs: 0, scrollMs: 10000 })
    win.clearBubble()
  })

  it('does not scroll when the text fits inside the bubble', () => {
    const { win } = loadBubble(300, 300)
    expect(win.setBubble('短文字', 0)).toEqual({ typeMs: 0, scrollMs: 0 })
    win.clearBubble()
  })

  it('reports typing duration and keeps long typewriter within the existing 8s cap', () => {
    const { win } = loadBubble(1000, 1000)
    expect(win.setBubble('abc', 900).typeMs).toBe(360)
    win.clearBubble()
    expect(win.setBubble('x'.repeat(1000), 8000).typeMs).toBe(8000)
    win.clearBubble()
  })
})
