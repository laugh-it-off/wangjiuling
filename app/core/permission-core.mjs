/**
 * 权限风险判定（纯函数，不读写文件、不碰运行时状态）。
 * 风险由直接工具自己的风险规则或 CUA 的动作风险给出；这里只统一三档策略和信用推进。
 */

export const RISK_LEVELS = ['green', 'yellow', 'red']
export const CREDIT_CAP = 5
export const CREDIT_THRESHOLD = 5

/**
 * 单次权限判定。
 * - 绿档直接放行；
 * - 红档永远 confirm（总开关、信用、政策都不能让它自动通过）；
 * - 黄档先看总开关，再看政策 always / 本次会话授权 / 连续成功信用。
 * riskOverride 缺失或未知一律按红档处理，避免调用方漏传风险时自动放行。
 */
export function assessPermission({
  riskOverride = null,
  masterEnabled = false,
  sessionGranted = false,
  policy = 'ask',
  allowAllYellow = false,
  successStreak = 0,
  creditThreshold = CREDIT_THRESHOLD
} = {}) {
  const risk = RISK_LEVELS.includes(riskOverride) ? riskOverride : 'red'

  if (risk === 'green') {
    return { decision: 'allow', risk, reason: '绿档：只读或可逆，直接执行' }
  }
  if (risk === 'red') {
    return { decision: 'confirm', risk, reason: '红档：必须确认，永不自动通过' }
  }

  if (!masterEnabled) {
    return { decision: 'deny', risk, reason: '总开关关闭：黄档操作一律拒绝' }
  }
  if (allowAllYellow) {
    return { decision: 'allow', risk, reason: '黄档：已开启黄档全部放行' }
  }
  if (policy === 'always') {
    return { decision: 'allow', risk, reason: '黄档：该操作已设为总是允许' }
  }
  if (sessionGranted) {
    return { decision: 'allow', risk, reason: '黄档：本次会话已授权' }
  }
  const threshold = Number(creditThreshold)
  const need = Number.isFinite(threshold) && threshold >= 0 ? threshold : CREDIT_THRESHOLD
  const streak = Number(successStreak)
  if (Number.isFinite(streak) && streak >= need) {
    return { decision: 'allow', risk, reason: `黄档：连续成功已达信用阈值 ${need} 次` }
  }
  return { decision: 'confirm', risk, reason: '黄档：需要确认' }
}

/** 信用推进：成功连续 +1（封顶 5），失败清零。 */
export function nextCredit(successStreak, ok) {
  if (!ok) return 0
  const base = Math.max(0, Math.floor(Number(successStreak) || 0))
  return Math.min(CREDIT_CAP, base + 1)
}
