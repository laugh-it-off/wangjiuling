import type { ChatDebug, ModelDebugCall } from '../api'
import { CopyablePre } from './CopyButton'

interface ModelUsageSummary {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
  cachedTokens?: number
  uncachedTokens?: number
  cacheWriteTokens?: number
  imageTokens?: number
  cacheHitRate?: number
}

function toNumber(value: unknown): number | undefined {
  if (value == null || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function toRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function formatCount(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

/** 从各家供应商的 usage 里取缓存命中/读取/未缓存输入；没有缓存字段时只返回总量。 */
export function modelUsageSummary(call: ModelDebugCall): ModelUsageSummary | null {
  const usage =
    toRecord(call.response?.usage) || toRecord((call as { usage?: unknown }).usage)
  if (!usage) return null
  const promptDetails = toRecord(usage.prompt_tokens_details)
  const inputDetails = toRecord(usage.input_tokens_details)
  const promptTokens =
    toNumber(call.promptTokens) ??
    toNumber(usage.prompt_tokens) ??
    toNumber(usage.input_tokens) ??
    toNumber(usage.promptTokenCount)
  const completionTokens =
    toNumber(call.completionTokens) ??
    toNumber(usage.completion_tokens) ??
    toNumber(usage.output_tokens) ??
    toNumber(usage.candidatesTokenCount)
  const totalTokens =
    toNumber(usage.total_tokens) ??
    toNumber(usage.totalTokenCount) ??
    (promptTokens != null || completionTokens != null
      ? (promptTokens || 0) + (completionTokens || 0)
      : undefined)
  const cacheRead = toNumber(usage.cache_read_input_tokens)
  const cachedFromDetails =
    toNumber(usage.prompt_cache_hit_tokens) ??
    toNumber(promptDetails?.cached_tokens) ??
    toNumber(inputDetails?.cached_tokens) ??
    toNumber(usage.cachedContentTokenCount)
  const cachedTokens = cachedFromDetails ?? cacheRead
  const cacheWriteTokens =
    toNumber(usage.cache_creation_input_tokens) ?? toNumber(usage.cache_write_tokens)
  const imageTokens =
    toNumber(promptDetails?.image_tokens) ??
    toNumber(promptDetails?.imageTokens) ??
    toNumber(inputDetails?.image_tokens) ??
    toNumber(inputDetails?.imageTokens) ??
    toNumber(usage.image_tokens) ??
    toNumber(call.imageTokens)
  const cacheMiss = toNumber(usage.prompt_cache_miss_tokens)
  // OpenAI 兼容与 Gemini 的 prompt_tokens 已包含缓存部分；Anthropic 的 input_tokens 不含缓存读取。
  const anthropicStyle = cacheRead != null && cachedFromDetails == null
  const uncachedTokens =
    cacheMiss ??
    (promptTokens != null && cachedTokens != null
      ? Math.max(0, anthropicStyle ? promptTokens : promptTokens - cachedTokens)
      : undefined)
  const inputPool = (cachedTokens ?? 0) + (uncachedTokens ?? 0)
  const cacheHitRate =
    cachedTokens != null && inputPool > 0 ? cachedTokens / inputPool : undefined
  return {
    ...(promptTokens != null ? { promptTokens } : {}),
    ...(completionTokens != null ? { completionTokens } : {}),
    ...(totalTokens != null ? { totalTokens } : {}),
    ...(cachedTokens != null ? { cachedTokens } : {}),
    ...(uncachedTokens != null ? { uncachedTokens } : {}),
    ...(cacheWriteTokens != null ? { cacheWriteTokens } : {}),
    ...(imageTokens != null ? { imageTokens } : {}),
    ...(cacheHitRate != null ? { cacheHitRate } : {})
  }
}

export function debugCallTitle(call: ModelDebugCall, index: number): string {
  const round = call.round ? `第 ${call.round} 轮 · ` : ''
  const modeSuffix =
    call.stage === 'cua-native' || call.stage === 'cua-json'
      ? call.observationMode === 'vision'
        ? ' · 视觉'
        : call.observationMode === 'text'
          ? ' · 文字'
          : ''
      : ''
  const fallbackSuffix = call.fallback ? ' · 回退' : ''
  if (call.stage === 'cua-native') return `${round}电脑操作决策（原生工具）${modeSuffix}${fallbackSuffix}`
  if (call.stage === 'cua-json') return `${round}电脑操作决策（JSON 动作）${modeSuffix}${fallbackSuffix}`
  if (call.stage === 'chat-intent') return '意图判断'
  if (call.stage === 'chat-tool') return '聊天工具调用'
  if (call.stage === 'chat-reply') return '聊天回复'
  if (call.stage === 'task-plan-native') return '任务规划（原生工具）'
  if (call.stage === 'task-plan-json') return '任务规划（JSON）'
  if (call.stage === 'task-blocker-research') return '卡点联网研究'
  if (call.stage === 'task-blocker-research-summary') return '卡点研究总结'
  if (call.stage === 'learn-summary') return '历史学习总结'
  if (call.stage === 'learn-repair') return '历史技能修复'
  if (call.stage === 'monologue') return '主动说话'
  if (call.stage === 'daily-summary') return '每日摘要'
  if (call.stage === 'memory-consolidate') return '记忆整理'
  return call.stage || `模型调用 ${index + 1}`
}

export function debugMessagesText(call: ModelDebugCall): string {
  return (
    (call.messages || [])
      .map((m, i) => {
        const images = Array.isArray(m.images) ? m.images : []
        const imageLines = images
          .map(
            (image, index) =>
              `[附图 ${index + 1}：${image.path || '未记录路径'}${
                image.width && image.height ? ` ${image.width}x${image.height}` : ''
              }]`
          )
          .join('\n')
        return `#${i + 1} ${m.role}\n${m.content}${imageLines ? `\n${imageLines}` : ''}`
      })
      .join('\n\n') || '（没有消息）'
  )
}

export function debugResponseText(call: ModelDebugCall): string {
  const r = call.response
  if (!r) return call.error || '（没有回复）'
  const parts: string[] = []
  if (r.reasoning) parts.push('推理过程：\n' + r.reasoning)
  if (r.content) parts.push('正文：\n' + r.content)
  if (r.toolCalls?.length) parts.push('工具调用：\n' + JSON.stringify(r.toolCalls, null, 2))
  if (!parts.length) parts.push(call.error || '（空回复）')
  if (call.error) parts.push('错误：' + call.error)
  return parts.join('\n\n')
}

export interface DebugImageRef {
  name?: string
  url?: string
}

function imageFileName(value: unknown): string {
  return String(value || '')
    .split(/[?#]/)[0]
    .replace(/\\/g, '/')
    .split('/')
    .pop() || ''
}

/** 从本次运行的文件里找出模型消息实际附带的图片，避免只看底部的全部图片。 */
export function callImageRefs(
  call: ModelDebugCall,
  images: DebugImageRef[] = []
): Array<{ name: string; url: string }> {
  const pool = (Array.isArray(images) ? images : []).filter(
    (item) => item && typeof item.url === 'string' && item.url
  )
  const seen = new Set<string>()
  const out: Array<{ name: string; url: string }> = []
  for (const message of call?.messages || []) {
    for (const image of message.images || []) {
      const name = imageFileName(image.path)
      if (!name) continue
      const hit = pool.find(
        (item) => imageFileName(item.name) === name || imageFileName(item.url) === name
      )
      if (!hit || !hit.url || seen.has(hit.url)) continue
      seen.add(hit.url)
      out.push({ name: hit.name || name, url: hit.url })
    }
  }
  return out
}

/** 和聊天页“显示模型调用详情”使用同一套调用卡片。 */
export function ModelDebugCalls({
  calls,
  images,
  onImage
}: {
  calls?: ModelDebugCall[]
  images?: DebugImageRef[]
  onImage?: (url: string) => void
}) {
  const list = Array.isArray(calls) ? calls : []
  return (
    <>
      {list.map((call, i) => {
        const usage = modelUsageSummary(call)
        const callImages = callImageRefs(call, images)
        return (
          <div className="chat-debug-call" key={i}>
            <div className="chat-debug-head">
              <b>{debugCallTitle(call, i)}</b>
              <span className="muted">{call.modelLabel || call.model || ''}</span>
              {call.imageCount ? <span className="muted">{call.imageCount} 张图</span> : null}
              {call.latencyMs != null && <span className="muted">{Math.round(call.latencyMs)} ms</span>}
              {call.offline && <span className="bad">离线</span>}
              {call.error && <span className="bad">{call.error}</span>}
            </div>
            {usage && (usage.totalTokens != null || usage.cachedTokens != null) && (
              <details className="chat-debug-usage">
                <summary className="chat-usage-chip" title="查看用量明细">
                  <svg className="chat-usage-icon" viewBox="0 0 16 16" aria-hidden="true">
                    <ellipse cx="8" cy="3.6" rx="5" ry="2" />
                    <path d="M3 3.6v3c0 1.1 2.2 2 5 2s5-.9 5-2v-3" />
                    <path d="M3 6.6v3c0 1.1 2.2 2 5 2s5-.9 5-2v-3" />
                    <path d="M3 9.6v3c0 1.1 2.2 2 5 2s5-.9 5-2v-3" />
                  </svg>
                  {usage.totalTokens != null
                    ? `用量 ${formatCount(usage.totalTokens)} tok`
                    : '用量'}
                </summary>
                <div className="chat-debug-usage-body">
                  {usage.cacheHitRate != null && (
                    <span>缓存命中 {(usage.cacheHitRate * 100).toFixed(1)}%</span>
                  )}
                  {usage.cachedTokens != null && (
                    <span>缓存读取 {formatCount(usage.cachedTokens)} tok</span>
                  )}
                  {usage.uncachedTokens != null && (
                    <span>未缓存输入 {formatCount(usage.uncachedTokens)} tok</span>
                  )}
                  {usage.completionTokens != null && (
                    <span>输出 {formatCount(usage.completionTokens)} tok</span>
                  )}
                  {usage.cacheWriteTokens != null && usage.cacheWriteTokens > 0 && (
                    <span>缓存写入 {formatCount(usage.cacheWriteTokens)} tok</span>
                  )}
                  {usage.imageTokens != null && usage.imageTokens > 0 && (
                    <span>图片 {formatCount(usage.imageTokens)} tok</span>
                  )}
                </div>
              </details>
            )}
            {callImages.length > 0 && (
              <details className="chat-debug-section">
                <summary>发给模型的图片（{callImages.length} 张）</summary>
                <div className="run-image-grid">
                  {callImages.map((image, index) => (
                    <button
                      type="button"
                      className="run-image"
                      key={image.url}
                      onClick={() => onImage?.(image.url)}
                    >
                      <img
                        src={image.url}
                        alt={image.name || `附图 ${index + 1}`}
                      />
                      <span>{imageFileName(image.name) || `附图 ${index + 1}`}</span>
                    </button>
                  ))}
                </div>
              </details>
            )}
            <details className="chat-debug-section">
              <summary>发送给模型的消息（{(call.messages || []).length} 条）</summary>
              <CopyablePre className="chat-debug-pre" text={debugMessagesText(call)} />
            </details>
            {call.tools?.length ? (
              <details className="chat-debug-section">
                <summary>工具定义（tools 参数）</summary>
                <p className="muted">
                  这是本次请求的 tools 字段，不属于上面的 messages；模型用它决定可调用哪些工具及参数格式。
                </p>
                <CopyablePre className="chat-debug-pre" text={JSON.stringify(call.tools, null, 2)} />
              </details>
            ) : null}
            <details className="chat-debug-section">
              <summary>模型原始回复</summary>
              <CopyablePre className="chat-debug-pre" text={debugResponseText(call)} />
            </details>
          </div>
        )
      })}
    </>
  )
}

export function ChatDebugPanel({ debug }: { debug: ChatDebug }) {
  const calls = debug.calls || []
  if (!calls.length) return null
  const completionTokens = calls.reduce((n, c) => n + (Number(c.completionTokens) || 0), 0)
  return (
    <details className="chat-debug">
      <summary>
        模型调用 {calls.length} 次
        {completionTokens ? ` · 回复 ${completionTokens} tok` : ''}
      </summary>
      <ModelDebugCalls calls={calls} />
    </details>
  )
}
