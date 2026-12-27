import { describe, expect, it } from 'vitest'
import { escapeSsmlText, sanitizeSpeechText } from '../app/features/voice.mjs'

describe('speech text sanitizing', () => {
  it('turns HTML tool output into readable speech text', () => {
    const out = sanitizeSpeechText(
      'HTTP 请求：HTTP 200 <!doctype html><html><head><style>body{color:red}</style></head><body>Example &amp; 你好</body></html>'
    )
    expect(out).toContain('HTTP 请求：HTTP 200')
    expect(out).toContain('Example & 你好')
    expect(out).not.toContain('<')
    expect(out).not.toContain('color:red')
  })

  it('removes script blocks and decodes numeric entities', () => {
    const out = sanitizeSpeechText('前<script>alert(1)</script>后 &#20320;&#22909;')
    expect(out).toBe('前 后 你好')
  })

  it('escapes XML characters before sending text to Edge SSML', () => {
    expect(escapeSsmlText('a & b < c > d')).toBe('a &amp; b &lt; c &gt; d')
  })
})
