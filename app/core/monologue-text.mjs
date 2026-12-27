/** 主动说话/点击回应的文本清洗与拒收原因。纯函数，游标外的模型输出不会直接展示。 */

function escapeRegex(text) {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function sanitizeMonologueResult(input, options = {}) {
  const minLength = Math.max(1, Number(options.minLength) || 6)
  const maxLength = Math.max(minLength, Number(options.maxLength) || 60)
  const reject = (reason) => ({ text: '', reason })
  let t = String(input || '')
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!t) return reject('empty')
  // 推理模型有时把括号里的思考、字数统计一起塞进 content；先剥掉再判断
  t = t.replace(/^[（(][^）)]*[）)]\s*/, '')
  while (/^[（(]/.test(t)) {
    const close = Math.max(t.indexOf('）'), t.indexOf(')'))
    if (close < 0) return reject('unbalanced parentheses')
    t = t.slice(close + 1).trim()
  }
  const marker = t.match(/(?:可以说|可以这么说|台词|回答|输出)[：:]\s*([\s\S]*)/)
  if (marker) t = marker[1]
  t = t.split(/\n/)[0].trim()
  t = t.replace(/\s*字数(?:约|：|:)?\s*\d+.*$/, '').replace(/\s*检查[：:].*$/, '')
  t = t.replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '').trim()
  if (!t) return reject('empty after cleanup')
  // 模型偶尔会把提示词/角色说明当正文复述出来，直接判废，交给规则台词兜底
  if (/用户让我|扮演|提示词|要求|当前状态|意图|模型|不要解释|不要引号|不编造|碎碎念|字数|动作是|语气/.test(t)) {
    return reject('meta/prompt leakage')
  }
  // 不报状态数值：状态只影响语气，不能把“精力 37”这类内部信息说给用户
  if (/(精力|心情|亲密度|好感|状态)[^，。！？]{0,6}[0-9]/.test(t)) {
    return reject('internal state number')
  }
  if (/(精力|心情|亲密度)[^，。！？]{0,8}(?:只剩|只有|还有|剩)[零一二三四五六七八九十百]+/.test(t)) {
    return reject('internal state number')
  }
  const speakerNames = ['我']
  for (const name of Array.isArray(options.selfNames) ? options.selfNames : [options.selfNames]) {
    const value = String(name || '').trim()
    if (value) speakerNames.push(value)
  }
  const speakers = speakerNames.map(escapeRegex).join('|')
  t = t.replace(new RegExp(`^(?:${speakers})[：:]\\s*`, 'i'), '').trim()
  if (t.length > maxLength) return reject(`too long (${t.length} chars)`)
  if (t.length > 40) {
    const cut = t.slice(0, 40)
    const at = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('，'))
    t = at >= 15 ? cut.slice(0, at + 1) : cut
  }
  if (t.length < minLength) return reject(`too short (${t.length} chars)`)
  return { text: t, reason: '' }
}
