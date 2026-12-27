/** 表情包请求识别：纯表情（不回复文字）和带文字附表情两种意图。 */

const STICKER_ONLY_RE =
  /(?:只发|只回|只给|只要|单独|单发|就发|光发).{0,6}表情|(?:不要|别|不用)(?:发|回)?文字|纯表情/

const STANDALONE_STICKER_RE =
  /^(?:(?:你|您)\s*)?(?:(?:能不能|可以|可不可以)\s*)?(?:(?:给我|帮我)\s*)?(?:(?:就|再|先|直接)\s*)?(?:(?:单独|单发)\s*)?(?:发|来|整|丢|甩)(?:一?个|张|点|一些)?表情包?(?:给我看看|给我|我看看|看看|瞧瞧|呗|吧|呀|啊|嘞|了|嘛|吗|呢|哈|哦)*[!！。.~～\s]*$/

const STICKER_REQUEST_RE = /发.{0,4}表情|来个表情/

const STICKER_ONLY_REPLY_RE = /^\s*\[\[STICKER_ONLY(?:[:：]([^\]\r\n]*))?\]\]\s*([\s\S]*)$/

export function detectStickerIntent(text) {
  const raw = String(text || '')
  const trimmed = raw.trim()
  const only = STICKER_ONLY_RE.test(raw) || STANDALONE_STICKER_RE.test(trimmed)
  return { only, requested: only || STICKER_REQUEST_RE.test(raw) }
}

/** 解析聊天模型自己决定只发表情时的隐藏标记；标记本身不会展示给用户。 */
export function parseStickerOnlyReply(text) {
  const match = String(text || '').match(STICKER_ONLY_REPLY_RE)
  if (!match) return null
  return {
    descriptor: String(match[1] || '').trim(),
    fallback: String(match[2] || '').trim()
  }
}
