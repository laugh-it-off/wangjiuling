import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ToolRegistry, resolveToolRisk } from '../src/tools/registry.js'
import { createBuiltinTools } from '../src/tools/builtin/index.js'
import { fileTools } from '../src/tools/builtin/file-tools.js'
import { shellTool } from '../src/tools/builtin/shell-tool.js'
import {
  webTools,
  parseBingResults,
  parseBingRss,
  searchRelevance,
  isWeatherQuery,
  weatherPlace,
  parseWeatherComPage
} from '../src/tools/builtin/web-tools.js'
const tmpRoot = path.join(process.cwd(), '.tmp')
let tmpDir = ''

beforeAll(() => {
  fs.mkdirSync(tmpRoot, { recursive: true })
  tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'tools-test-'))
})

afterAll(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

function registry() {
  const r = new ToolRegistry()
  r.registerAll(createBuiltinTools())
  return r
}

describe('builtin tools', () => {
  it('registers the first batch with labels and model schemas', () => {
    const r = registry()
    const names = r.names()
    for (const name of [
      'app_launch',
      'file_read',
      'file_list',
      'file_write',
      'shell_run',
      'http_request',
      'web_search',
      'web_open'
    ]) {
      expect(names).toContain(name)
    }
    const models = r.toModelTools()
    expect(models.find((t) => t.name === 'file_write')?.label).toBe('写入文件')
    expect(models.find((t) => t.name === 'app_launch')?.parameters.required).toEqual(['name'])
  })

  it('writes, lists and reads a file with unified results', async () => {
    const r = registry()
    const target = path.join(tmpDir, 'hello.txt')
    expect(resolveToolRisk(r.get('file_write'), { path: target, content: 'hi' })).toBe('yellow')
    const w = await r.execute('file_write', {}, { path: target, content: '你好，工具' })
    expect(w.ok).toBe(true)
    expect(fs.readFileSync(target, 'utf8')).toBe('你好，工具')

    const l = await r.execute('file_list', {}, { path: tmpDir })
    expect(l.ok).toBe(true)
    expect(l.text).toContain('hello.txt')

    const rd = await r.execute('file_read', {}, { path: target })
    expect(rd.ok).toBe(true)
    expect(rd.text).toBe('你好，工具')
    expect(resolveToolRisk(r.get('file_write'), { path: target, content: 'overwrite' })).toBe('red')
  })

  it('writes into a folder target using a filename derived from the content', async () => {
    const r = registry()
    const folder = path.join(tmpDir, 'folder-write')
    fs.mkdirSync(folder, { recursive: true })
    const content = '# 常用快捷键整理\n\n- Win+Shift+S：区域截图\n'
    const args = { path: folder, content }
    expect(resolveToolRisk(r.get('file_write'), args)).toBe('yellow')

    const first = await r.execute('file_write', {}, args)
    expect(first.ok).toBe(true)
    expect(path.basename(first.value.path)).toBe('常用快捷键整理.txt')
    expect(fs.readFileSync(first.value.path, 'utf8')).toBe(content)

    const second = await r.execute('file_write', {}, args)
    expect(second.ok).toBe(true)
    expect(path.basename(second.value.path)).toBe('常用快捷键整理 (2).txt')
  })

  it('uses a generic timestamp name when the content has no suitable title', async () => {
    const r = registry()
    const content = '这是一段很长的正文内容，没有合适的标题行。'.repeat(4)
    const folder = path.join(tmpDir, 'folder-fallback')
    fs.mkdirSync(folder, { recursive: true })
    const result = await r.execute('file_write', {}, { path: folder, content })
    expect(result.ok).toBe(true)
    expect(path.basename(result.value.path)).toMatch(/^新建文本-\d{8}-\d{6}\.txt$/)
  })

  it('file_read rejects directories and binary content', async () => {
    const r = registry()
    const dirRes = await r.execute('file_read', {}, { path: tmpDir })
    expect(dirRes.ok).toBe(false)
    const bin = path.join(tmpDir, 'bin.dat')
    fs.writeFileSync(bin, Buffer.from([0, 1, 2, 3]))
    const binRes = await r.execute('file_read', {}, { path: bin })
    expect(binRes.ok).toBe(false)
    expect(binRes.error).toContain('二进制')
  })

  it('shell_run is red and executes a simple command', async () => {
    const r = registry()
    const tool = shellTool()
    expect(resolveToolRisk(tool, { command: 'echo hi' })).toBe('red')
    const res = await r.execute('shell_run', {}, { command: 'echo feiyu-tool-test' })
    expect(res.ok).toBe(true)
    expect(res.text).toContain('feiyu-tool-test')
  })

  it('http risk follows method; the result stays a ToolResult', async () => {
    const http = webTools().find((t) => t.name === 'http_request')!
    expect(resolveToolRisk(http, { url: 'https://example.com' })).toBe('green')
    expect(resolveToolRisk(http, { url: 'https://example.com', method: 'POST' })).toBe('yellow')
    expect(resolveToolRisk(http, { url: 'https://example.com', method: 'DELETE' })).toBe('red')
    const r = registry()
    const bad = await r.execute('http_request', {}, { url: 'ftp://example.com' })
    expect(bad.ok).toBe(false)
    expect(bad.error).toContain('http/https')
  })

  it('parses Bing result HTML into title/url/snippet', () => {
    const html = `
      <ol id="b_results">
        <li class="b_algo"><h2><a href="https://example.com/a">嘉兴天气 &amp; 预报</a></h2>
          <div class="b_caption"><p>今天嘉兴多云，20-28 度。</p></div></li>
        <li class="b_algo"><h2><a href="https://example.com/b">第二条</a></h2><p>摘要二</p></li>
        <li class="b_algo"><h2><a href="javascript:void(0)">广告</a></h2><p>跳过</p></li>
      </ol>`
    const items = parseBingResults(html, 5)
    expect(items).toHaveLength(2)
    expect(items[0]).toEqual({
      title: '嘉兴天气 & 预报',
      url: 'https://example.com/a',
      snippet: '今天嘉兴多云，20-28 度。'
    })
  })

  it('parses Bing RSS and scores relevance', () => {
    const xml = `<rss><channel><item><title>嘉兴天气预报</title><link>https://example.com/w</link><description>嘉兴今天多云</description></item>
      <item><title>无关</title><link>https://example.com/x</link><description>日历</description></item></channel></rss>`
    const items = parseBingRss(xml, 5)
    expect(items[0]).toEqual({ title: '嘉兴天气预报', url: 'https://example.com/w', snippet: '嘉兴今天多云' })
    const bad = [{ title: '日历网', url: 'https://example.com', snippet: '历史上的今天' }]
    expect(searchRelevance('嘉兴天气', bad)).toBe(0)
    expect(searchRelevance('嘉兴天气', items)).toBeGreaterThan(0)
  })

  it('normalizes weather questions and parses the weather page', () => {
    expect(isWeatherQuery('明天浙江嘉兴的天气怎么样')).toBe(true)
    expect(weatherPlace('明天浙江嘉兴的天气怎么样')).toBe('浙江嘉兴')
    expect(weatherPlace('帮我查一下明天嘉兴会不会下雨')).toBe('嘉兴')
    expect(weatherPlace('嘉兴天气')).toBe('嘉兴')
    expect(weatherPlace('嘉兴明天天气 12月18日')).toBe('嘉兴')
    expect(weatherPlace('嘉兴天气预报 2026年12月18日')).toBe('嘉兴')
    expect(weatherPlace('嘉兴 12/18 天气')).toBe('嘉兴')
    expect(weatherPlace('今天最新新闻')).toBe('')

    const html = `<ul class="t clearfix">
      <li class="sky">
        <h1>18日（明天）</h1>
        <p class="wea">中雨转小雨</p>
        <p class="tem"><span>7℃</span>/<i>4℃</i></p>
        <p class="win"><em><span title="东北风"></span></em><i>&lt;3级</i></p>
      </li>
    </ul>`
    const days = parseWeatherComPage(html, 4)
    expect(days).toHaveLength(1)
    expect(days[0].day).toBe('18日（明天）')
    expect(days[0].weather).toBe('中雨转小雨')
    expect(days[0].temp).toContain('7℃')
    expect(days[0].wind).toContain('东北风')
  })

  it('web_search reads the forecast page for weather questions', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input)
        calls.push(url)
        if (url.includes('bing.com/search')) {
          return new Response(
            '<rss><channel><item><title>浙江嘉兴天气预报</title>' +
              '<link>https://www.weather.com.cn/weather/101210301.shtml</link>' +
              '<description>嘉兴天气预报</description></item></channel></rss>',
            { status: 200 }
          )
        }
        if (url.includes('weather.com.cn/weather/101210301.shtml')) {
          return new Response(
            '<ul class="t clearfix"><li><h1>18日（明天）</h1>' +
              '<p class="wea">中雨转小雨</p>' +
              '<p class="tem"><span>7℃</span>/<i>4℃</i></p></li></ul>',
            { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
          )
        }
        throw new Error('unexpected fetch: ' + url)
      })
    )
    try {
      const tool = webTools().find((t) => t.name === 'web_search')!
      const res = await tool.execute({}, { query: '明天浙江嘉兴的天气怎么样' })
      expect(res.ok).toBe(true)
      expect(res.text).toContain('【天气预报】')
      expect(res.text).toContain('18日（明天）')
      expect(res.text).toContain('中雨转小雨')
      expect(calls.some((u) => decodeURIComponent(u).includes('浙江嘉兴天气预报'))).toBe(true)
      expect(calls.some((u) => u.includes('weather.com.cn/weather/101210301.shtml'))).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('weather search fails honestly when only unrelated results are found', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          '<rss><channel><item><title>明天（汉语词语）_百度百科</title>' +
            '<link>https://baike.baidu.com/item/%E6%98%8E%E5%A4%A9</link>' +
            '<description>明天与明日同表今天的下一天。</description></item></channel></rss>',
          { status: 200 }
        )
      )
    )
    try {
      const tool = webTools().find((t) => t.name === 'web_search')!
      const res = await tool.execute({}, { query: '明天浙江嘉兴的天气怎么样' })
      expect(res.ok).toBe(false)
      expect(res.error).toContain('没有读到')
      expect(res.error).toContain('天气预报')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('registry timeout returns a unified error', async () => {
    const r = new ToolRegistry()
    r.register({
      name: 'slow',
      label: '慢工具',
      description: 'test',
      parameters: { type: 'object', properties: {} },
      risk: 'green',
      timeoutMs: 1000,
      execute: () => new Promise(() => {})
    })
    const res = await r.execute('slow', {}, {})
    expect(res.ok).toBe(false)
    expect(res.error).toContain('超时')
  })

  it('registry forwards caller abort to the running tool and returns immediately', async () => {
    const r = new ToolRegistry()
    let sawAbort = false
    r.register({
      name: 'waiting',
      label: '等待工具',
      description: 'test',
      parameters: { type: 'object', properties: {} },
      risk: 'green',
      timeoutMs: 5000,
      execute: (ctx) =>
        new Promise((resolve) => {
          ctx.signal?.addEventListener('abort', () => {
            sawAbort = true
            resolve({ ok: false, error: '工具收到取消' })
          })
        })
    })
    const controller = new AbortController()
    const promise = r.execute('waiting', { signal: controller.signal }, {})
    setTimeout(() => controller.abort(), 20)
    const res = await promise
    expect(res.ok).toBe(false)
    expect(res.error).toBe('已停止')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(sawAbort).toBe(true)
  })

  it('file tools include write risk both before and after creation', async () => {
    const tools = fileTools()
    const write = tools.find((t) => t.name === 'file_write')!
    const target = path.join(tmpDir, 'new.txt')
    expect(resolveToolRisk(write, { path: target, content: '' })).toBe('yellow')
    fs.writeFileSync(target, 'x')
    expect(resolveToolRisk(write, { path: target, content: '' })).toBe('red')
  })
})
