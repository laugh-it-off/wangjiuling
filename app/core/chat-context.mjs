/**
 * 任务运行中允许继续发消息，前一条用户消息的助手回复这时还没回来。
 * 直接给模型看多条连续 user，模型容易把上一条任务并进本次 run_task；
 * 在相邻 user 之间补一条“上一条已单独受理”的助手边界，任务仍按每条消息独立排队。
 */
export const PENDING_TURN_NOTE =
  '（上一条消息已单独受理；本条是新的消息，不要重复执行上一条。）'

export function insertPendingTurnMarkers(messages, note = PENDING_TURN_NOTE) {
  const input = Array.isArray(messages) ? messages : []
  const out = []
  for (let i = 0; i < input.length; i++) {
    const message = input[i]
    out.push(message)
    const next = input[i + 1]
    if (message && message.role === 'user' && next && next.role === 'user') {
      out.push({ role: 'assistant', content: String(note || '') })
    }
  }
  return out
}
