/** 普通聊天里判断“这像是要桌宠动手”的兜底规则（模型工具调用优先）。 */

/** 意图分类模型的输出只接受 chat / task / answer / stop；解析失败返回空串，由调用方走规则兜底。 */
export function parseIntentLabel(text) {
  const raw = String(text || '').trim().toLowerCase()
  if (!raw) return ''
  const en = raw.match(/(?:^|[^a-z])(chat|task|answer|stop)(?:[^a-z]|$)/)
  if (en) return en[1]
  if (/^(?:聊天|闲聊)(?:$|[\s，。,.!！?？:：])/.test(raw)) return 'chat'
  if (/^(?:任务|干活|执行)(?:$|[\s，。,.!！?？:：])/.test(raw)) return 'task'
  if (/^(?:回答|答复)(?:$|[\s，。,.!！?？:：])/.test(raw)) return 'answer'
  if (/^(?:停止|停止任务|停下)(?:$|[\s，。,.!！?？:：])/.test(raw)) return 'stop'
  return ''
}

const ACTION_AT_START = /^(?:打开|启动|关闭|关掉|点击|点一下|输入|写入|写进|发送|发给|发一条|发条|发消息|截图|截屏|看屏幕|看看屏幕|查看屏幕|执行|运行|切换|切到|最小化|最大化|滚动|复制|粘贴|保存|另存|搜索|查找|算一下|计算|播放|暂停|静音|调大|调小|调高|调低|睡觉|叫醒)/
const POLITE_PREFIX = /^(?:请|帮我|帮忙|麻烦|给我|能不能|可不可以|你帮我)\s*/
const OBJECT_ACTION = /^(?:把|将).{1,30}(?:打开|启动|关闭|关掉|切换|最小化|最大化|移动|保存|删除|放进|放回)/
const IN_PLACE_ACTION = /^在.{1,20}(?:里|中)(?:写|输入|放置|打开)/
const LOOK_SCREEN = /^看看?.{0,8}屏幕/
const INFO_QUERY =
  /(?:攻略|门票|开放时间|好玩|推荐|路线|怎么去|怎么玩|价格|多少钱|是什么|怎么样|在哪|哪里|介绍|评价|天气|气温|新闻|最新|资料|查一下|查查|查询|搜索|搜一下|搜搜|帮我查|什么意思|为什么|怎么回事)/
const EXTERNAL_ACTION =
  /(?:打开|启动|关闭|关掉|点击|点一下|输入|发送|发给|发消息|发条|发个消息|执行|运行|命令|截屏|截图|看屏幕|读取|写入|写到|写进|写文件|保存|另存|删除|下载|安装|播放|暂停|切换|最小化|最大化|复制|粘贴|玩游戏|玩会儿|玩会|玩一下|看视频|看会儿视频|发到|保存到|导出|文件|目录|文件夹)/

export function looksLikeTaskCommand(text) {
  const t = String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
  if (!t) return false
  if (ACTION_AT_START.test(t) || LOOK_SCREEN.test(t)) return true
  if (OBJECT_ACTION.test(t) || IN_PLACE_ACTION.test(t)) return true
  const rest = t.replace(POLITE_PREFIX, '')
  if (rest !== t && (ACTION_AT_START.test(rest) || LOOK_SCREEN.test(rest))) return true
  return false
}

/**
 * 模型把“查资料/要攻略/推荐”类问题误判成 task 时的保守纠正。
 * 只要出现明确的电脑动作（打开、保存、发送、文件、应用等），就不纠正，交回模型判断。
 */
export function shouldPreferChat(text) {
  const t = String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
  if (!t) return false
  if (!INFO_QUERY.test(t)) return false
  if (EXTERNAL_ACTION.test(t)) return false
  return true
}

/**
 * 模型调用 run_task 工具优先；模型没调工具但像动作命令时，用规则兜底。
 * 返回 { task, source } 或 null。
 */
export function resolveChatTaskIntent(toolCalls, fallbackText) {
  const calls = Array.isArray(toolCalls) ? toolCalls : []
  const call = calls.find((c) => String(c && c.name) === 'run_task')
  if (call) {
    let task = String(fallbackText || '').trim()
    try {
      const args = JSON.parse(String(call.argsText || '{}'))
      if (args && typeof args.task === 'string' && args.task.trim()) task = args.task.trim()
    } catch {}
    if (task) return { task, source: 'model-tool' }
  }
  if (looksLikeTaskCommand(fallbackText)) {
    return { task: String(fallbackText || '').trim(), source: 'heuristic' }
  }
  return null
}
