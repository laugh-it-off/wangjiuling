import { assess, grantSession, setPolicy } from '../stores/permission.mjs'

const CONFIRM_TIMEOUT_MS = 2 * 60 * 1000

function labelRisk(risk) {
  return risk === 'red' ? '红档' : risk === 'yellow' ? '黄档' : '绿档'
}

function summarizeToolArgs(args) {
  const out = {}
  for (const [k, v] of Object.entries(args || {})) {
    if (/pass|token|secret|key/i.test(k)) {
      out[k] = '***'
      continue
    }
    if (/content|body|message|text/i.test(k)) {
      const s = typeof v === 'string' ? v : JSON.stringify(v)
      out[k] = s.length > 80 ? s.slice(0, 80) + '…' : s
      continue
    }
    out[k] = typeof v === 'string' ? v : JSON.stringify(v)
  }
  const text = JSON.stringify(out)
  return text.length > 300 ? text.slice(0, 300) + '…' : text
}

/** 权限确认：优先头顶确认气泡，气泡不可用才回退控制台确认卡。 */
export function createTaskConfirm({
  getConsoleWin = () => null,
  emit = () => {},
  showBubble = () => {},
  bubbleCtl = {}
} = {}) {
  let confirmSeq = 0
  const pendingConfirms = new Map()

  function askConfirm({ skill, risk, question, details, options, badge = '' }) {
    return new Promise((resolve) => {
      const id = `confirm-${++confirmSeq}`
      const allowed = options.map((x) => x.id)
      const win = getConsoleWin()
      const request = {
        id,
        skillId: skill.id,
        name: skill.name || skill.id,
        risk,
        badge: String(badge || ''),
        question,
        details: details || '',
        options,
        timeoutMs: CONFIRM_TIMEOUT_MS
      }
      const finish = (decision) => {
        const p = pendingConfirms.get(id)
        if (!p) return
        clearTimeout(p.timer)
        pendingConfirms.delete(id)
        try {
          if (bubbleCtl && typeof bubbleCtl.hideConfirm === 'function') bubbleCtl.hideConfirm(id)
        } catch {}
        resolve(allowed.includes(decision) ? decision : 'cancel')
      }
      const timer = setTimeout(() => finish('cancel'), CONFIRM_TIMEOUT_MS)
      pendingConfirms.set(id, { finish, timer, allowed })

      let bubbleShown = false
      if (bubbleCtl && typeof bubbleCtl.showConfirm === 'function') {
        try {
          bubbleShown = bubbleCtl.showConfirm(request, (decision) => finish(decision)) === true
        } catch {
          bubbleShown = false
        }
      }
      if (bubbleShown) {
        emit({ type: 'progress', text: question })
        return
      }
      if (!win || win.isDestroyed()) {
        showBubble('控制台没有打开，这次操作先取消', 2600, false, 3)
        finish('cancel')
        return
      }
      emit({
        type: 'confirm',
        request
      })
      showBubble(`${question}\n请在控制台确认`, 6000, false, 3)
    })
  }

  async function requestPermission(skill, decisions, hands, opts = {}) {
    const verdict = assess(skill, { riskOverride: opts.riskOverride || null })
    const record = {
      skillId: skill.id,
      name: skill.name || skill.id,
      risk: verdict.risk,
      decision: verdict.decision,
      reason: verdict.reason
    }
    if (verdict.decision === 'allow') {
      decisions.push(record)
      return { ok: true, record }
    }
    if (verdict.decision === 'deny') {
      const msg = String(verdict.reason || '').startsWith('总开关关闭')
        ? '老板，要先把「允许操作电脑」打开我才敢动手'
        : verdict.reason
      record.userDecision = 'denied'
      decisions.push(record)
      showBubble(msg, 3600, false, 3)
      return { ok: false, record, error: msg }
    }

    const yellow = verdict.risk === 'yellow'
    const options = yellow
      ? [
          { id: 'session', label: '本次会话' },
          { id: 'always', label: '以后都行' },
          { id: 'cancel', label: '取消' }
        ]
      : [
          { id: 'once', label: '确认执行' },
          { id: 'cancel', label: '取消' }
        ]
    const question = yellow
      ? `要执行「${skill.name || skill.id}」吗？`
      : `红档操作：「${skill.name || skill.id}」，确认执行吗？`
    const details = [
      `风险：${labelRisk(verdict.risk)}`,
      skill.window ? `目标窗口：${skill.window}` : '',
      skill.desc ? `说明：${skill.desc}` : '',
      skill.toolArgs ? `参数：${summarizeToolArgs(skill.toolArgs)}` : `步骤数：${Array.isArray(skill.steps) ? skill.steps.length : 0}`,
      '确认只代表这一次任务，模型不能替你批准。'
    ]
      .filter(Boolean)
      .join('\n')
    // 用户在控制台点确认时焦点会被控制台拿走；记下确认前的目标窗口，确认后还回去，
    // 否则后面的 Ctrl+S / 输入会发到控制台而不是记事本。
    let restoreHwnd = 0
    try {
      if (hands) {
        const before = await hands.foreground()
        if (before?.hwnd && !/王久灵控制台|王久灵|Program Manager/i.test(before.title || '')) {
          restoreHwnd = Number(before.hwnd) || 0
        }
      }
    } catch {}
    const decision = await askConfirm({ skill, risk: verdict.risk, question, details, options })
    if (decision !== 'cancel' && restoreHwnd && hands) {
      try {
        await hands.activate(restoreHwnd)
        await new Promise((r) => setTimeout(r, 150))
      } catch {}
    }
    record.userDecision = decision
    decisions.push(record)
    if (decision === 'cancel') return { ok: false, record, error: '用户取消' }
    if (yellow) {
      if (decision === 'session') grantSession(skill.id)
      else if (decision === 'always') setPolicy(skill.id, 'always')
    }
    return { ok: true, record }
  }

  async function requestToolPermission(tool, args, risk, decisions, hands) {
    const synthetic = {
      id: tool.name,
      name: tool.label || tool.name,
      desc: tool.description || '',
      steps: [],
      toolArgs: args || {}
    }
    return await requestPermission(synthetic, decisions, hands, { riskOverride: risk })
  }

  function confirmRequest(id, decision) {
    const p = pendingConfirms.get(String(id || ''))
    if (!p) return { ok: false, error: '确认已经结束或不存在' }
    const choice = String(decision || '')
    if (!p.allowed.includes(choice)) return { ok: false, error: '无效的确认选项' }
    p.finish(choice)
    return { ok: true }
  }

  /** 任务被停止时，取消所有待确认项，避免任务卡在确认气泡上。 */
  function cancelAll() {
    for (const id of [...pendingConfirms.keys()]) {
      const p = pendingConfirms.get(id)
      if (p) p.finish('cancel')
    }
  }

  return {
    askConfirm,
    requestToolPermission,
    confirmRequest,
    cancelAll,
    getPendingConfirmCount: () => pendingConfirms.size
  }
}
