/**
 * 阶段 1 最小任务分流：纯 GUI → computer use，纯直接工具 → 现有规划，混合任务暂不支持。
 * 这是保守的规则分流，不新增第二套技能目录。
 */

const GUI_GESTURE =
  /(?:点击|点一下|双击|右键|左键|拖动|拖拽|滚动|输入|打字|按键|按(?:下)?(?:回车|enter|tab|esc|ctrl|alt|win)|粘贴|复制|选中|最小化|最大化|切换窗口|看屏幕|看看屏幕|屏幕|窗口|界面|鼠标|键盘)/
const OPEN_CLOSE = /(?:打开|启动|关闭|关掉)/
const PATH = /[A-Za-z]:\\[^\s，,。；;]+/
const URL = /https?:\/\/\S+/i
const DOMAIN = /\b(?:[a-z0-9-]+\.)+(?:com|cn|net|org|io|dev|ai)(?:\/\S*)?\b/i
const FILE_OP =
  /(?:读取|写入|读文件|写文件|新建文件|创建文件|覆盖|追加|列出).{0,20}(?:文件|目录|文件夹|路径|新文件)|(?:文件|目录|文件夹).{0,20}(?:读取|写入|列出|删除)/
const LOCAL_FILE_WRITE =
  /(?:整理|写入|写到|输出|导出|生成|放到|放进|放在).{0,20}(?:到|进|在).{0,30}(?:[A-Za-z]:\\|[A-Za-z]\s*盘|桌面|文件夹|目录|文件)/i
const SHELL = /(?:执行|运行|输入|跑).{0,6}(?:命令|脚本|shell|cmd|powershell|命令行)|shell_run/i
const HTTP = /http_request|\bAPI\b|接口|发送.{0,12}请求|请求.{0,12}接口/i
const WEB_CONTENT = /网页内容|网页正文|读取网页|抓取网页|网页摘要|web_search|web_fetch|查资料|帮我查/i
const SEARCH_QUERY =
  /(?:查|搜|搜索|查询).{0,12}(?:天气|新闻|资料|信息|攻略|门票|开放时间|价格|路线|最新)|(?:天气|新闻|资料|攻略|门票|开放时间|价格|路线|最新).{0,12}(?:查|搜|搜索|查询)/i
const SEARCH_THEN_GUI = /(?:查|搜|搜索|查询).{0,32}(?:写到|写进|记到|粘贴到|输入到)/

function norm(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[\s._\-·:：,，。；;!?！？'"“”‘’()（）[\]【】]/g, '')
    .trim()
}

function stripPathsAndUrls(text) {
  return String(text || '')
    .replace(URL, ' ')
    .replace(PATH, ' ')
    .replace(/[A-Za-z]\s*盘[^\s，,。；;]*/g, ' ')
}

function escapeRegExp(text) {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function targetMentioned(fragment, targets) {
  const clean = stripPathsAndUrls(fragment)
  if (!clean) return false
  const lower = clean.toLowerCase()
  const normalized = norm(clean)
  for (const entity of targets || []) {
    const tokens = [entity.name, ...(entity.aliases || []), ...(entity.windows || [])]
      .map((x) => String(x || '').trim())
      .filter(Boolean)
    for (const token of tokens) {
      const nt = norm(token)
      if (!nt) continue
      const asciiOnly = /^[a-z0-9 ]+$/i.test(token)
      if (asciiOnly && nt.length <= 2) {
        const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(nt)}(?:[^a-z0-9]|$)`)
        if (!re.test(lower)) continue
      }
      if (normalized.includes(nt)) return true
    }
  }
  return false
}

const FILE_DIALOG_ACTION_BEFORE = /(?:打开|另存为|另存到|保存为|保存到|保存)\s*["'“”‘’《【(（]*$/

/** 路径是“[用/在] 某应用 打开/另存 <路径>”里的参数，而不是直接工具的文件操作。 */
function pathIsAppFileArgument(text, start, targets) {
  if (!targets?.length) return false
  const before = text.slice(Math.max(0, start - 100), start)
  const action = before.match(FILE_DIALOG_ACTION_BEFORE)
  if (!action) return false
  const actionIndex = before.length - action[0].length
  return targetMentioned(before.slice(Math.max(0, actionIndex - 100), actionIndex), targets)
}

function browserIdsFromCatalog(entities = []) {
  const ids = new Set()
  for (const entity of Array.isArray(entities) ? entities : []) {
    if (entity?.type !== 'web') continue
    for (const host of entity.hosts || []) {
      const id = String(host || '').trim().toLowerCase()
      if (id) ids.add(id)
    }
  }
  return ids
}

/** 浏览器不在代码里枚举；由应用目录中网页应用声明的宿主关系推导。 */
export function browserProcessesFromCatalog(entities = []) {
  const browserIds = browserIdsFromCatalog(entities)
  const processes = new Set()
  for (const entity of Array.isArray(entities) ? entities : []) {
    if (!browserIds.has(String(entity?.id || '').toLowerCase())) continue
    for (const process of entity.process || []) {
      const name = String(process || '').trim().toLowerCase().replace(/\.exe$/i, '')
      if (name) processes.add(name)
    }
  }
  return [...processes]
}

function isBrowserTarget(entity, browserIds) {
  return browserIds.has(String(entity?.id || '').toLowerCase())
}

/**
 * 从原话中找出明确提到的规范应用实体。
 * 只做精确名称/别名匹配；长名字优先，避免 QQ音乐 同时命中 QQ。
 */
export function resolveTaskTargets(text, entities = []) {
  const clean = stripPathsAndUrls(text)
  const lower = clean.toLowerCase()
  const normalized = norm(clean)
  const candidates = []
  for (const entity of entities || []) {
    if (!entity || !entity.id) continue
    const tokens = [
      entity.name,
      ...(entity.aliases || []),
      ...(entity.windows || [])
    ]
      .map((x) => String(x || '').trim())
      .filter(Boolean)
    let best = null
    for (const token of tokens) {
      const nt = norm(token)
      if (!nt) continue
      const asciiOnly = /^[a-z0-9 ]+$/i.test(token)
      if (asciiOnly && nt.length <= 2) {
        const re = new RegExp(`(?:^|[^a-z0-9])${nt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[^a-z0-9]|$)`)
        if (!re.test(lower)) continue
      }
      const pos = normalized.indexOf(nt)
      if (pos < 0) continue
      if (!best || nt.length > best.length) best = { length: nt.length, pos, token }
    }
    if (best) candidates.push({ entity, length: best.length, start: best.pos, end: best.pos + best.length })
  }
  candidates.sort((a, b) => b.length - a.length || a.start - b.start)
  const accepted = []
  for (const hit of candidates) {
    if (accepted.some((x) => hit.start < x.end && hit.end > x.start)) continue
    if (accepted.some((x) => x.entity.id === hit.entity.id)) continue
    accepted.push(hit)
    if (accepted.length >= 6) break
  }
  return accepted.map((x) => x.entity)
}

export function classifyTaskRoute(text, { targets = [], entities = [] } = {}) {
  const t = String(text || '').trim()
  // 路径和网址里的字（例如文件名里的「输入」「打开」）不能当成界面动作或查询线索。
  const clean = stripPathsAndUrls(t)
  const browserIds = browserIdsFromCatalog(entities)
  const nonBrowserTargets = (targets || []).filter((x) => x && !isBrowserTarget(x, browserIds))
  const directCues = []
  if (PATH.test(t)) {
    const paths = [...t.matchAll(new RegExp(PATH.source, 'g'))]
    if (paths.length && paths.every((m) => pathIsAppFileArgument(t, m.index, targets))) {
      // 路径只是应用内打开/另存的参数，按 GUI 处理
    } else {
      directCues.push('本地路径')
    }
  }
  if ((URL.test(t) || DOMAIN.test(t)) && (!targets.length || nonBrowserTargets.length)) directCues.push('网址')
  if (FILE_OP.test(clean) || LOCAL_FILE_WRITE.test(t)) directCues.push('文件操作')
  if (SHELL.test(clean)) directCues.push('命令执行')
  if (HTTP.test(clean)) directCues.push('HTTP/API')
  if (WEB_CONTENT.test(clean)) directCues.push('网页/查资料')
  if (SEARCH_QUERY.test(clean) && (!targets.length || nonBrowserTargets.length)) directCues.push('信息查询')

  const guiCues = []
  if ((targets || []).length) guiCues.push('目标应用')
  if (GUI_GESTURE.test(clean)) guiCues.push('鼠标键盘/屏幕')
  if (OPEN_CLOSE.test(clean) && (!directCues.length || (targets || []).length)) guiCues.push('打开/关闭窗口')

  const gui = guiCues.length > 0
  if (directCues.length && gui) {
    return {
      route: 'mixed',
      reason: `同时需要直接工具（${directCues.join('、')}）和 GUI 操作（${guiCues.join('、')}）`,
      targets,
      directCues,
      guiCues
    }
  }
  if (SEARCH_THEN_GUI.test(clean) && nonBrowserTargets.length) {
    return {
      route: 'mixed',
      reason: '查询资料后再写进 GUI 应用，属于阶段 3A 的混合任务',
      targets,
      directCues,
      guiCues
    }
  }
  if (gui) {
    return {
      route: 'gui',
      reason: `纯 GUI 任务（${guiCues.join('、')}）`,
      targets,
      directCues,
      guiCues
    }
  }
  return {
    route: 'direct',
    reason: directCues.length ? `纯直接工具任务（${directCues.join('、')}）` : '未发现 GUI 目标，交给直接工具规划',
    targets,
    directCues,
    guiCues
  }
}

export function isSensitiveEntity(entity) {
  const text = `${entity?.id || ''} ${entity?.name || ''} ${(entity?.aliases || []).join(' ')}`
  return /wechat|weixin|wecom|qq(?!music)|tim|alipay|支付宝|微信|银行|bank/i.test(text)
}
