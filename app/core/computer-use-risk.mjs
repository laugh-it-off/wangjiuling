/**
 * computer use 最小等效风险闸门（纯规则，不读写文件、不调用模型）。
 * 普通鼠标键盘在任务级确认后放行；终端/运行框/开发者工具、剪贴板、上传下载、
 * 文件删除、敏感应用对外发送和未知弹窗要额外显式授权；自身窗口和硬敏感窗口拒绝执行。
 */

const TERMINAL_PROCESS = /^(?:cmd|powershell|pwsh|windowsterminal|conhost|mintty|bash|wsl)(?:\.exe)?$/i
const TERMINAL_TITLE = /(?:命令提示符|powershell|windows terminal|git bash|mingw|终端)/i
const KNOWN_FILE_DIALOG =
  /^(?:打开|另存为|保存|选择文件夹|open|save as|save|select folder|browse for folder)(?=$|[\s\-—:：(（.])/i
const SEND_ELEMENT = /(?:发送|send|回车发送)/i
const TRANSFER_ELEMENT = /(?:上传|下载|选择文件|upload|download|choose file)/i
const DELETE_ELEMENT = /(?:删除|永久删除|移除|delete|remove|覆盖|替换|overwrite|replace)/i
const DANGER_ELEMENT =
  /(?:提交订单|下单|立即购买|购买|支付|付款|转账|充值|确认删除|永久删除|删除|清空|恢复出厂|重置|place order|checkout|buy now|pay now|transfer|delete permanently)/i
const SELF_WINDOW = /王久灵控制台|王久灵/i

const HARD_RULES = [
  {
    category: 'uac',
    reason: 'UAC / 安全提示窗口',
    re: /(?:consent\.exe|用户账户控制|user account control|windows 安全中心|windows security)/i
  },
  {
    category: 'security',
    reason: '密码/安全提示窗口',
    re: /(?:1password|keepass|bitwarden|lastpass|密码管理器|凭据管理器|credential manager|安全密钥|两步验证)/i
  },
  {
    category: 'payment',
    reason: '支付 / 银行窗口',
    re: /(?:支付宝|alipay|网上银行|网银|付款|支付订单|收银台|checkout|payment|Bank(?: of| America| of China)?)/i
  },
  {
    category: 'login',
    reason: '登录 / 验证码窗口',
    re: /(?:登录|登陆|sign[ -]?in|log[ -]?in|验证码|verification code|two[ -]?factor|2fa)/i
  }
]

const SOFT_SENSITIVE_PROCESS = /(?:wechatappex|wechat|weixin|wecom|wxwork|^qq(?:\.exe)?$|^tim(?:\.exe)?$|alipay)/i
const SOFT_SENSITIVE_TITLE = /^(?:微信|企业微信|QQ|TIM|支付宝|中国银行|工商银行|建设银行|农业银行|招商银行)(?:\s|$)/i

const RESTRICTED_LAUNCH =
  /(?:^|[\s\\/])(?:cmd|powershell|pwsh|windowsterminal|wt|regedit|运行|run|开发者工具|devtools)(?:\.exe)?(?=$|[\s\\/])/i

export function inspectWindow(windowInfo = {}, browserProcesses = []) {
  const proc = String(windowInfo?.process || '')
  const title = String(windowInfo?.title || '')
  const cls = String(windowInfo?.class || '')
  const text = `${proc} ${title}`
  const browserSet = new Set(
    (Array.isArray(browserProcesses) ? browserProcesses : []).map((name) =>
      String(name || '').trim().toLowerCase().replace(/\.exe$/i, '')
    ).filter(Boolean)
  )
  const hard = HARD_RULES.find((r) => r.re.test(text))
  const terminal = TERMINAL_PROCESS.test(proc) || TERMINAL_TITLE.test(title)
  const runDialog = /^(?:运行|run)$/i.test(title.trim()) || (cls === '#32770' && /^(?:运行|run)$/i.test(title.trim()))
  const devtools = /(?:developer tools|开发者工具|devtools)/i.test(title)
  const browser = browserSet.has(proc.trim().toLowerCase().replace(/\.exe$/i, ''))
  const self = SELF_WINDOW.test(title)
  const softSensitive = SOFT_SENSITIVE_PROCESS.test(proc) || SOFT_SENSITIVE_TITLE.test(title)
  const dialog = cls === '#32770'
  const knownDialog = dialog && !runDialog && KNOWN_FILE_DIALOG.test(title.trim())
  return {
    process: proc,
    title,
    className: cls,
    hardSensitive: !!hard,
    hardCategory: hard?.category || '',
    hardReason: hard?.reason || '',
    softSensitive,
    terminal,
    runDialog,
    devtools,
    browser,
    self,
    dialog,
    knownDialog,
    unknownDialog: dialog && !runDialog && !knownDialog,
    systemSettings:
      /^(?:systemsettings|regedit|control)(?:\.exe)?$/i.test(proc) ||
      /控制面板|注册表编辑器|registry editor/i.test(title) ||
      (/ApplicationFrameHost/i.test(proc) && /^设置$/.test(title.trim()))
  }
}

export function windowMatchesEntity(profile, entity) {
  const title = String(profile?.title || '').toLowerCase()
  const proc = String(profile?.process || '').toLowerCase()
  const tokens = [
    entity?.name,
    ...(entity?.aliases || []),
    ...(entity?.process || []),
    ...(entity?.windows || [])
  ]
    .map((x) => String(x || '').trim().toLowerCase())
    .filter(Boolean)
  return tokens.some((token) => (proc && proc === token) || (title && title.includes(token)))
}

function keyParts(keys) {
  return String(keys || '')
    .toLowerCase()
    .split('+')
    .map((x) => x.trim())
    .filter(Boolean)
}

function hasCombo(keys, required) {
  const parts = new Set(keyParts(keys))
  return required.every((k) => parts.has(k))
}

function targetElementText(action, targetElement) {
  const direct = [action?.text, action?.name, targetElement?.name, action?.summary].filter(Boolean).join(' ')
  return String(direct || '')
}

function isClipboardKey(keys) {
  return (
    hasCombo(keys, ['ctrl', 'c']) ||
    hasCombo(keys, ['ctrl', 'x']) ||
    hasCombo(keys, ['ctrl', 'v']) ||
    hasCombo(keys, ['win', 'v'])
  )
}

function isRunShortcut(keys) {
  return hasCombo(keys, ['win', 'r'])
}

function isDevtoolsShortcut(keys) {
  return (
    hasCombo(keys, ['f12']) ||
    hasCombo(keys, ['ctrl', 'shift', 'i']) ||
    hasCombo(keys, ['ctrl', 'shift', 'j']) ||
    hasCombo(keys, ['ctrl', 'shift', 'c'])
  )
}

function isDownloadShortcut(keys) {
  return hasCombo(keys, ['ctrl', 'j'])
}

function isDeleteKey(keys) {
  return (
    hasCombo(keys, ['delete']) ||
    hasCombo(keys, ['del']) ||
    hasCombo(keys, ['shift', 'delete']) ||
    hasCombo(keys, ['shift', 'del'])
  )
}

function isCloseElement(text) {
  const t = String(text || '').trim()
  return /^(?:关闭|关闭窗口|关闭标签页|close|close window|close tab)$/i.test(t)
}

function looksUnsavedTitle(title) {
  const t = String(title || '')
  return /^\s*[*●]/.test(t) || /(?:已修改|未保存|unsaved|modified\b)/i.test(t)
}

function confirm(risk, category, reason, question, details = '') {
  return { decision: 'confirm', risk, category, reason, question, details }
}

function allow(risk = 'yellow', category = '', reason = '') {
  return { decision: 'allow', risk, category, reason }
}

function deny(category, reason) {
  return { decision: 'deny', risk: 'red', category, reason, question: reason }
}

function stop(category, reason) {
  return { decision: 'stop', risk: 'red', category, reason, question: reason }
}

/**
 * @param action 规范动作 { type, ... }
 * @param context { profile, targetElement, targetText, taskAuthorized, allowedSoftSensitive }
 */
export function assessCuaAction(action, context = {}) {
  const type = String(action?.type || '').toLowerCase()
  const profile = context.profile || inspectWindow({})
  const targetText = targetElementText(action, context.targetElement)
  const allowedSoftSensitive = context.allowedSoftSensitive === true
  const taskAuthorized = context.taskAuthorized !== false

  if (!type) return deny('invalid', '动作类型为空')
  if (['wait', 'done', 'ask'].includes(type)) return allow('green')
  // 不能点击/输入桌宠自身窗口，但可以从控制台前台启动任务目标应用。
  if (profile.self && type !== 'launch') return deny('self-window', '不能操作桌宠控制台或桌宠自己的窗口')
  if (profile.hardSensitive) {
    return stop(
      'hard-sensitive',
      `检测到${profile.hardReason || '敏感窗口'}，已停下并保留现场；这类窗口不能自动读取或操作`
    )
  }
  // 前台恰好是敏感应用时可以启动/切换到任务目标，但不能在敏感窗口里点击、输入或按键。
  if (profile.softSensitive && !allowedSoftSensitive && type !== 'launch') {
    return stop('sensitive-app', '检测到敏感应用窗口，需要先做任务级显式授权')
  }

  if (type === 'clipboard') {
    return confirm(
      'red',
      'clipboard',
      '剪贴板读写需要显式授权',
      action?.action === 'set' ? '允许把内容写入系统剪贴板吗？' : '允许读取系统剪贴板内容吗？',
      '剪贴板可能包含密码、聊天记录等敏感内容，读取内容会进入任务上下文。'
    )
  }

  if (type === 'launch') {
    const target = String(action?.app || action?.target || '')
    if (RESTRICTED_LAUNCH.test(target)) {
      return confirm(
        'red',
        'terminal-launch',
        '运行框 / 终端 / 注册表 / 开发者工具需要显式授权',
        `允许打开「${target}」吗？`,
        '后续在其中输入或执行命令仍会逐步按红档确认。'
      )
    }
    if (taskAuthorized) return allow('yellow', 'launch', '任务已确认')
    return confirm('yellow', 'launch', '打开应用需要任务级确认', `允许打开「${target}」吗？`)
  }

  if (type === 'key') {
    const keys = String(action?.keys || '')
    if (profile.terminal || profile.runDialog || profile.devtools) {
      return confirm(
        'red',
        profile.terminal ? 'terminal-input' : profile.runDialog ? 'run-input' : 'devtools-input',
        '在终端 / 运行框 / 开发者工具中输入等同于执行命令，需要红档确认',
        `允许在「${profile.title || profile.process || '受限窗口'}」中按键「${keys}」吗？`,
        'GUI 不能绕过 shell_run 的权限；这一步按红档逐次确认。'
      )
    }
    if (isRunShortcut(keys)) {
      return confirm(
        'red',
        'run-dialog',
        '打开运行框需要显式授权',
        '允许用 Win+R 打开运行框吗？',
        '运行框可以执行系统命令，后续输入仍会按红档确认。'
      )
    }
    if (hasCombo(keys, ['alt', 'f4'])) {
      return confirm('red', 'close-window', '关闭窗口可能丢失未保存内容，需要确认', '允许按 Alt+F4 关闭当前窗口吗？')
    }
    // 只有应用目录中标记为浏览器的窗口，F12 等快捷键才按开发者工具处理。
    if (isDevtoolsShortcut(keys) && profile.browser) {
      return confirm(
        'red',
        'devtools',
        '打开开发者工具需要显式授权',
        '允许打开浏览器开发者工具吗？',
        '开发者工具可执行页面脚本，不等同于普通浏览。'
      )
    }
    if (isClipboardKey(keys)) {
      return confirm(
        'red',
        'clipboard',
        '剪贴板快捷键需要显式授权',
        `允许执行剪贴板快捷键「${keys}」吗？`,
        '复制、剪切和粘贴会读取或改写系统剪贴板。'
      )
    }
    if (isDownloadShortcut(keys) && profile.browser) {
      return confirm(
        'yellow',
        'browser-transfer',
        '浏览器下载页需要显式授权',
        '允许在浏览器中打开下载页面吗？',
        '浏览器下载可能需要访问本地文件，属于额外交互。'
      )
    }
    if (profile.softSensitive && (/^(?:enter|return)$/i.test(keys) || hasCombo(keys, ['ctrl', 'enter']))) {
      return confirm(
        'red',
        'external-send',
        '在敏感应用中发送消息需要逐次确认',
        '允许在敏感应用中按下发送键吗？',
        '这可能会把消息发给外部联系人。'
      )
    }
    if (isDeleteKey(keys)) {
      return confirm(
        'red',
        'file-delete',
        '删除 / 覆盖文件需要逐次确认',
        `允许在文件窗口执行按键「${keys}」吗？`,
        '删除或覆盖重要文件可能不可恢复。'
      )
    }
    if (profile.systemSettings) {
      return confirm(
        'red',
        'system-settings',
        '修改系统设置需要逐次确认',
        `允许在系统设置窗口按键「${keys}」吗？`
      )
    }
    if (profile.unknownDialog) {
      return confirm(
        'red',
        'unknown-dialog',
        '未知弹窗默认不乱点',
        `当前弹窗「${profile.title || '未知'}」不在已知安全列表，允许按键「${keys}」吗？`,
        '未知弹窗可能是确认、删除、保存失败或安全提示。'
      )
    }
    return taskAuthorized ? allow('yellow', 'key', '任务已确认') : confirm('yellow', 'key', '按键需要任务级确认', `允许按键「${keys}」吗？`)
  }

  if (type === 'type') {
    if (profile.terminal || profile.runDialog || profile.devtools) {
      return confirm(
        'red',
        profile.terminal ? 'terminal-input' : profile.runDialog ? 'run-input' : 'devtools-input',
        '在终端 / 运行框 / 开发者工具中输入等同于执行命令，需要红档确认',
        `允许向「${profile.title || profile.process || '受限窗口'}」输入文字吗？`,
        `输入内容：${String(action?.text || '').slice(0, 80)}`
      )
    }
    if (profile.systemSettings) {
      return confirm('red', 'system-settings', '修改系统设置需要逐次确认', '允许在系统设置窗口中输入内容吗？')
    }
    if (profile.unknownDialog) {
      return confirm(
        'red',
        'unknown-dialog',
        '未知弹窗默认不乱点',
        `当前弹窗「${profile.title || '未知'}」未知，允许输入内容吗？`
      )
    }
    return taskAuthorized ? allow('yellow', 'type', '任务已确认') : confirm('yellow', 'type', '输入需要任务级确认', '允许输入文字吗？')
  }

  if (type === 'click') {
    if (profile.terminal || profile.runDialog || profile.devtools) {
      return confirm(
        'red',
        profile.terminal ? 'terminal-input' : profile.runDialog ? 'run-input' : 'devtools-input',
        '终端 / 运行框 / 开发者工具中的点击需要显式确认',
        `允许在「${profile.title || profile.process || '受限窗口'}」中点击吗？`
      )
    }
    if (profile.browser && TRANSFER_ELEMENT.test(targetText)) {
      return confirm(
        'yellow',
        'browser-transfer',
        '浏览器上传 / 下载需要显式授权',
        `允许点击浏览器中的「${String(targetText).slice(0, 40)}」吗？`,
        '上传或下载会访问本地文件或外部服务。'
      )
    }
    if (isCloseElement(targetText) && looksUnsavedTitle(profile.title)) {
      return confirm(
        'red',
        'close-unsaved',
        '关闭窗口可能丢失未保存内容，需要确认',
        `允许关闭「${String(profile.title || '').slice(0, 60)}」吗？`,
        '窗口标题显示有未保存的修改。'
      )
    }
    if (DANGER_ELEMENT.test(targetText)) {
      return confirm(
        'red',
        'danger-action',
        '付款、下单、删除等不可逆动作需要确认',
        `允许点击「${String(targetText).slice(0, 40)}」吗？`,
        '该文字看起来是购买、支付、删除、清空、重置等动作；请确认目标对象和后果。'
      )
    }
    if (profile.softSensitive && SEND_ELEMENT.test(targetText)) {
      return confirm('red', 'external-send', '在敏感应用中发送消息需要逐次确认', '允许点击发送按钮吗？')
    }
    if (DELETE_ELEMENT.test(targetText)) {
      return confirm('red', 'file-delete', '删除 / 覆盖文件需要逐次确认', `允许点击「${String(targetText).slice(0, 40)}」吗？`)
    }
    if (profile.unknownDialog) {
      return confirm(
        'red',
        'unknown-dialog',
        '未知弹窗默认不乱点',
        `当前弹窗「${profile.title || '未知'}」不在已知安全列表，允许点击吗？`,
        '未知弹窗默认不点；请确认是否继续。'
      )
    }
    if (profile.systemSettings) {
      return confirm('red', 'system-settings', '修改系统设置需要逐次确认', '允许在系统设置窗口中点击吗？')
    }
    return taskAuthorized ? allow('yellow', 'click', '任务已确认') : confirm('yellow', 'click', '点击需要任务级确认', '允许点击吗？')
  }

  if (['move', 'scroll', 'drag'].includes(type)) {
    if (profile.terminal || profile.runDialog || profile.devtools) {
      return confirm('red', 'restricted-window', '受限窗口中的操作需要显式确认', `允许在「${profile.title || profile.process}」中执行${type}吗？`)
    }
    return taskAuthorized ? allow('yellow', type, '任务已确认') : confirm('yellow', type, '操作需要任务级确认', `允许执行${type}吗？`)
  }

  return deny('unknown-action', `未知 computer use 动作：${type}`)
}
