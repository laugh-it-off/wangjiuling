/** 记忆检索关键词提取：纯函数，不依赖数据库，方便单测。 */

const MAX_KEYWORDS = 12

// 整词停用（问句里的时间、指代、语气等），按长度从长到短匹配
const CJK_STOP_PHRASES = [
  '为什么',
  '怎么样',
  '是不是',
  '有没有',
  '能不能',
  '可不可以',
  '什么',
  '怎么',
  '怎样',
  '如何',
  '哪些',
  '哪个',
  '哪里',
  '那个',
  '这个',
  '那些',
  '这些',
  '上次',
  '刚才',
  '最近',
  '之前',
  '以前',
  '现在',
  '目前',
  '今天',
  '昨天',
  '明天',
  '说的',
  '说了',
  '讲的',
  '提到的',
  '记得',
  '知道',
  '请问',
  '帮我',
  '一下',
  '我们',
  '你们',
  '他们',
  '她们',
  '它们',
  '我的',
  '你的',
  '他的',
  '她的',
  '它的',
  '可以',
  '的话',
  '时候',
  '关于',
  '一个',
  '一些',
  '还有',
  '就是',
  '然后',
  '但是',
  '因为',
  '所以',
  '如果',
  '那么',
  '其实',
  '应该',
  '需要',
  '想要',
  '告诉',
  '是否',
  '能否'
].sort((a, b) => b.length - a.length)

// 单字虚词/代词，遇到就切段，避免它们粘进关键词
const CJK_STOP_CHARS = new Set(
  '我你您他她它的了是那这个们吗呢啊吧呀么什在和与及就都也很不有把被给让'.split('')
)

const EN_STOPWORDS = new Set([
  'a',
  'an',
  'the',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'am',
  'do',
  'does',
  'did',
  'what',
  'which',
  'who',
  'whom',
  'whose',
  'when',
  'where',
  'why',
  'how',
  'of',
  'to',
  'in',
  'on',
  'at',
  'for',
  'from',
  'by',
  'with',
  'and',
  'or',
  'not',
  'no',
  'but',
  'if',
  'then',
  'so',
  'than',
  'as',
  'this',
  'that',
  'these',
  'those',
  'it',
  'its',
  'i',
  'me',
  'my',
  'mine',
  'you',
  'your',
  'yours',
  'we',
  'our',
  'he',
  'she',
  'they',
  'them',
  'his',
  'her',
  'their',
  'have',
  'has',
  'had',
  'can',
  'could',
  'will',
  'would',
  'should',
  'about',
  'into',
  'over',
  'after',
  'before',
  'please',
  'tell',
  'show',
  'remember'
])

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const STOP_PHRASE_RE = new RegExp(CJK_STOP_PHRASES.map(escapeRegExp).join('|'), 'g')
const SEGMENT_SPLIT_RE = new RegExp(`[\\s${[...CJK_STOP_CHARS].map(escapeRegExp).join('')}]+`, 'g')
const TOKEN_RE = /[a-z0-9]+(?:[._-][a-z0-9]+)*|[\u3400-\u4dbf\u4e00-\u9fff]+/g

function pushKeyword(list, seen, word) {
  if (!word || seen.has(word)) return
  seen.add(word)
  list.push(word)
}

/**
 * 从自然语言查询里提取记忆检索关键词。
 * - 中文：先去掉问句停用词，再按单字虚词切段；两字词直接保留，更长的段拆成二元组；
 * - 英文/数字：保留 qwen2.5、p4、2026 这类完整词，过滤英文停用词；
 * - 去重、保持出现顺序，最多返回 12 个；没有有效内容时返回空数组。
 */
export function extractMemoryKeywords(text) {
  const normalized = String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
  if (!normalized.trim()) return []

  const keywords = []
  const seen = new Set()
  const singleChars = []
  const singleSeen = new Set()

  for (const match of normalized.matchAll(TOKEN_RE)) {
    const token = match[0]
    if (/^[a-z0-9]/.test(token)) {
      if (EN_STOPWORDS.has(token)) continue
      if (token.length === 1 && !/\d/.test(token)) continue
      pushKeyword(keywords, seen, token)
      continue
    }
    const cleaned = token.replace(STOP_PHRASE_RE, ' ')
    for (const rawSegment of cleaned.split(SEGMENT_SPLIT_RE)) {
      const segment = rawSegment.trim()
      if (!segment) continue
      if (segment.length === 1) {
        pushKeyword(singleChars, singleSeen, segment)
      } else if (segment.length === 2) {
        if (!CJK_STOP_PHRASES.includes(segment)) pushKeyword(keywords, seen, segment)
      } else {
        for (let i = 0; i < segment.length - 1; i++) {
          const bigram = segment.slice(i, i + 2)
          if (!CJK_STOP_PHRASES.includes(bigram)) pushKeyword(keywords, seen, bigram)
        }
      }
    }
  }

  // 单字关键词放最后，避免挤掉更有信息量的词或二元组
  for (const ch of singleChars) pushKeyword(keywords, seen, ch)
  return keywords.slice(0, MAX_KEYWORDS)
}

/** 把关键词转成 SQLite LIKE 的字面量，配合 ESCAPE '\' 使用。 */
export function escapeLikePattern(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_')
}
