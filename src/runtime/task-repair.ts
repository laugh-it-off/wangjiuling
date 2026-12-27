import fs from 'node:fs'
import path from 'node:path'
import type { ElementInfo, Helper, WindowInfo } from '../hands/helper.js'
import { sleep } from './util.js'
import { windowMatchesApp } from './window-match.js'

export interface RepairStep {
  skillId?: string
  tool?: string
  name?: string
  args?: Record<string, unknown>
}

export interface RepairSkill {
  id?: string
  name?: string
  window?: string
  steps?: Array<Record<string, any>>
}

export interface RepairObservation {
  windowTitle?: string
  process?: string
  sensitive?: boolean
  screenshot?: string
  ocrText?: string
  elementsText?: string
}

export interface RepairPermission {
  skillId?: string
  name?: string
  risk?: string
  decision?: string
  userDecision?: string
}

export interface TaskRepairInput {
  task: string
  step: RepairStep
  skill?: RepairSkill | null
  failure: string
  observation?: RepairObservation | null
  permission?: RepairPermission | null
  hands: Helper
  runsDir: string
  taskId: string
  repairIndex: number
  log: (message: string) => void
  shouldStop?: () => boolean
  waitIfPaused?: () => Promise<void>
}

export interface TaskRepairResult {
  repaired: boolean
  retry?: boolean
  blocker?: string
  action?: string
  detail?: string
  evidence?: string[]
  error?: string
}

const WRITE_TOOLS = new Set(['file_write'])
const SAVE_SKILL_IDS = new Set(['file.saveAs'])
const SECURITY_TEXT = /用户账户控制|管理员权限|uac|windows\s*安全|security|以管理员身份/i
const LOGIN_TEXT = /扫码登录|请登录|登录|验证码|密码|login|sign\s*in/i
const NETWORK_TEXT = /网络异常|网络错误|无法连接|连接失败|连接超时|internet|network|enotfound|econn|etimedout/i
const OVERWRITE_TEXT = /确认另存为|确认保存|文件已存在|已存在|替换或跳过|替换文件|replace|confirm\s*save/i
const RETRY_TEXT = /重试|retry/i
const UNRESPONSIVE_TEXT = /未响应|没有响应|无响应|not\s*responding|窗口.*没.*出来|窗口没找到|目标窗口没找到|window\s*not\s*found/i
const CONTROL_TEXT = /找不到.*(?:控件|按钮|文字|元素)|未找到.*(?:控件|按钮|文字|元素)|没有找到.*(?:控件|按钮|文字|元素)|没找到.*(?:控件|按钮|文字|元素)/i
const INTERACTION_TEXT = /找不到|未找到|没找到|没出现|超时|断言|没有通过|无法|点击|输入|控件|按钮|窗口|文字|失败/i

function norm(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function labelsFrom(value: unknown): string[] {
  return String(value ?? '')
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean)
}

/** 从失败步骤和技能步骤里收集目标窗口名称（不按应用写特例）。 */
export function extractTargetLabels(step: RepairStep, skill?: RepairSkill | null): string[] {
  const out: string[] = []
  const add = (value: unknown) => {
    for (const label of labelsFrom(value)) if (!out.includes(label)) out.push(label)
  }
  add(step.args?.window)
  add(skill?.window)
  for (const s of Array.isArray(skill?.steps) ? skill.steps : []) {
    if (!s || typeof s !== 'object') continue
    if (s.op === 'activate' || s.op === 'assertWindow' || s.op === 'waitWindow') add(s.window)
    if (s.op === 'openApp') add(s.name)
  }
  return out
}

export function isWriteOrSaveStep(step: RepairStep, skill?: RepairSkill | null): boolean {
  if (step.tool && WRITE_TOOLS.has(step.tool)) return true
  if (step.skillId && SAVE_SKILL_IDS.has(step.skillId)) return true
  if (skill?.id && SAVE_SKILL_IDS.has(skill.id)) return true
  return /保存|另存为/.test(String(step.name || skill?.name || ''))
}

export function explicitTargetPath(step: RepairStep): string {
  const raw = step.args?.path ?? step.args?.target
  return typeof raw === 'string' ? raw.trim() : ''
}

export function classifyFailureText(text: string): 'security' | 'login' | 'network' | 'unresponsive' | 'control' | 'dialog' | 'unknown' {
  const s = String(text || '')
  if (SECURITY_TEXT.test(s)) return 'security'
  if (LOGIN_TEXT.test(s)) return 'login'
  if (NETWORK_TEXT.test(s)) return 'network'
  if (/helper timeout/i.test(s)) return 'unknown'
  if (UNRESPONSIVE_TEXT.test(s)) return 'unresponsive'
  if (CONTROL_TEXT.test(s)) return 'control'
  if (OVERWRITE_TEXT.test(s)) return 'dialog'
  return 'unknown'
}

/** 纯规则：判断弹窗是否有已知安全动作；未知只观察，不点击。 */
export function decideDialogAction(input: {
  title: string
  body: string
  buttons: string[]
  isSaveStep: boolean
  redApproved: boolean
  targetPath: string
}): 'overwrite' | 'retry' | 'security' | 'login' | 'unknown' {
  const all = `${input.title} ${input.body} ${input.buttons.join(' ')}`
  if (SECURITY_TEXT.test(all)) return 'security'
  if (LOGIN_TEXT.test(all)) return 'login'
  if (OVERWRITE_TEXT.test(all)) {
    const hasReplaceButton = input.buttons.some((b) => /^(替换|替换文件|是|是\(y\)|yes)$/i.test(b.trim()))
    if (hasReplaceButton && input.isSaveStep && input.redApproved && input.targetPath) return 'overwrite'
    return 'unknown'
  }
  if (RETRY_TEXT.test(all) && input.buttons.some((b) => /^(重试|retry)$/i.test(b.trim()))) return 'retry'
  return 'unknown'
}

async function captureEvidence(hands: Helper, runsDir: string, taskId: string, index: number, hwnd?: number): Promise<string[]> {
  const evidence: string[] = []
  try {
    if (!runsDir) return evidence
    const file = path.join(runsDir, `repair-${taskId}-${index}.png`)
    const r = await hands.screenshot(hwnd ? { hwnd, path: file } : { path: file })
    if (r && r.ok) evidence.push(String(r.path || file))
  } catch {}
  return evidence
}

function dialogText(elements: ElementInfo[]): string {
  return elements
    .filter((e) => !/button|按钮/i.test(e.role || ''))
    .map((e) => String(e.name || '').trim())
    .filter(Boolean)
    .join(' ')
}

function dialogButtons(elements: ElementInfo[]): string[] {
  return elements
    .filter((e) => /button|按钮/i.test(e.role || ''))
    .map((e) => String(e.name || '').trim())
    .filter(Boolean)
}

async function clickDialogButton(hands: Helper, hwnd: number, names: string[]): Promise<string> {
  for (const name of names) {
    const r = await hands.clickElement({ hwnd, role: 'Button', nameContains: name })
    if (r.ok) return name
  }
  return ''
}

async function fileMtime(file: string): Promise<number> {
  try {
    return (await fs.promises.stat(file)).mtimeMs
  } catch {
    return 0
  }
}

async function handleDialog(input: TaskRepairInput): Promise<TaskRepairResult | null> {
  // 直接工具不碰 GUI 弹窗；这些弹窗属于别的程序，交给模型前只观察，不能代点。
  // computer_use 的动作/阶段修复可以检查并处理当前任务的已知弹窗。
  if (input.step.tool && input.step.tool !== 'computer_use') return null
  const hands = input.hands
  let dialog = null as WindowInfo | null
  try {
    const found = await hands.dialogs()
    const list = found.dialogs || []
    const expectedProcess = String(input.observation?.process || '').toLowerCase()
    dialog = list.find((d) => {
      const p = String(d.process || '').toLowerCase()
      return !expectedProcess || !p || p === expectedProcess
    }) || null
  } catch {
    return null
  }
  if (!dialog) return null
  const title = String(dialog.title || '')
  let elements: ElementInfo[] = []
  try {
    const r = await hands.elements(dialog.hwnd, 80)
    elements = r.elements || []
  } catch {}
  const body = dialogText(elements)
  const buttons = dialogButtons(elements)
  const targetPath = explicitTargetPath(input.step)
  let targetIsFile = false
  if (targetPath) {
    try {
      targetIsFile = fs.statSync(path.resolve(targetPath)).isFile()
    } catch {}
  }
  const redApproved = String(input.permission?.risk || '') === 'red'
  const action = decideDialogAction({
    title,
    body,
    buttons,
    isSaveStep: isWriteOrSaveStep(input.step, input.skill),
    redApproved,
    targetPath: targetIsFile ? targetPath : ''
  })
  const base: TaskRepairResult = {
    repaired: false,
    blocker: action === 'overwrite' ? 'dialog' : action === 'retry' ? 'dialog' : action,
    detail: `弹窗「${title || '未命名'}」：${body.slice(0, 160)}`
  }
  if (action === 'security' || action === 'login') {
    input.log(`task repair: ${action} dialog 未点击 title=${title.slice(0, 80)}`)
    return base
  }
  if (action === 'overwrite') {
    const before = await fileMtime(path.resolve(targetPath))
    const evidence = await captureEvidence(hands, input.runsDir, input.taskId, input.repairIndex, dialog.hwnd)
    const clicked = await clickDialogButton(hands, dialog.hwnd, ['替换文件', '替换', '是(Y)', '是', 'Yes'])
    if (!clicked) return { ...base, error: '覆盖弹窗没有找到可点击的替换/是按钮' }
    let after = before
    for (let i = 0; i < 20; i++) {
      await sleep(150)
      after = await fileMtime(path.resolve(targetPath))
      if ((before === 0 && after > 0) || (before > 0 && after > before)) break
    }
    const verified = (before === 0 && after > 0) || (before > 0 && after > before)
    input.log(`task repair: overwrite dialog clicked=${clicked} verified=${verified} file=${targetPath}`)
    return {
      ...base,
      repaired: true,
      retry: true,
      action: `覆盖确认：${clicked}`,
      detail: verified ? `已确认覆盖并验证文件更新，重试步骤：${targetPath}` : `已确认覆盖，重试步骤：${targetPath}`,
      evidence
    }
  }
  if (action === 'retry') {
    const evidence = await captureEvidence(hands, input.runsDir, input.taskId, input.repairIndex, dialog.hwnd)
    const clicked = await clickDialogButton(hands, dialog.hwnd, ['重试', 'Retry'])
    if (!clicked) return { ...base, error: '重试弹窗没有找到重试按钮' }
    input.log(`task repair: retry dialog clicked=${clicked} title=${title.slice(0, 80)}`)
    return {
      ...base,
      repaired: true,
      retry: true,
      action: `点击弹窗重试：${clicked}`,
      detail: `已点击重试按钮：${title}`,
      evidence
    }
  }
  const evidence = await captureEvidence(hands, input.runsDir, input.taskId, input.repairIndex, dialog.hwnd)
  input.log(`task repair: unknown dialog 未点击 title=${title.slice(0, 80)}`)
  return { ...base, action: '观察未知弹窗（不点击）', evidence }
}

async function targetWindow(hands: Helper, labels: string[]): Promise<WindowInfo | null> {
  if (!labels.length) return null
  try {
    const ws = await hands.windows()
    return ws.find((w) => windowMatchesApp(w, [], labels)) || null
  } catch {
    return null
  }
}

async function focusOrWait(input: TaskRepairInput, mode: 'focus' | 'unresponsive' | 'control'): Promise<TaskRepairResult> {
  const labels = extractTargetLabels(input.step, input.skill)
  const evidence = input.observation?.screenshot ? [String(input.observation.screenshot)] : []
  if (!labels.length) {
    return { repaired: false, blocker: mode, detail: '没有可识别的目标窗口名称' }
  }
  let target = await targetWindow(input.hands, labels)
  if (!target && mode === 'unresponsive') {
    for (let i = 0; i < 6 && !target; i++) {
      await sleep(250)
      target = await targetWindow(input.hands, labels)
    }
  }
  if (!target) return { repaired: false, blocker: mode, detail: `目标窗口还没出现：${labels.join('|')}`, evidence }
  if (input.shouldStop?.()) return { repaired: false, blocker: mode, detail: '已停止', evidence }
  if (mode === 'unresponsive') {
    await sleep(1000)
    input.log(`task repair: 等待窗口恢复 target=${target.title}`)
    return { repaired: true, retry: true, blocker: mode, action: '等待后重试', detail: '应用窗口未响应/加载慢，已等待后重试', evidence }
  }
  if (mode === 'control') {
    const fgNow = await input.hands.foreground().catch(() => null)
    if (!fgNow || fgNow.hwnd !== target.hwnd) await input.hands.activate(target.hwnd).catch(() => {})
    await sleep(700)
    input.log(`task repair: 控件未找到，等待并激活后重试 target=${target.title}`)
    return {
      repaired: true,
      retry: true,
      blocker: mode,
      action: '激活/等待后重试',
      detail: '控件未找到，重新激活/等待后重试当前步骤',
      evidence
    }
  }
  const fg = await input.hands.foreground().catch(() => null)
  if (fg && fg.hwnd === target.hwnd) {
    return { repaired: false, blocker: mode, detail: '目标窗口已在前台', evidence }
  }
  await input.hands.activate(target.hwnd).catch(() => {})
  await sleep(250)
  input.log(`task repair: 激活目标窗口 ${target.title}`)
  return {
    repaired: true,
    retry: true,
    blocker: mode,
    action: '激活目标窗口',
    detail: `激活窗口后重试：${target.title}`,
    evidence
  }
}

async function repairMissingParent(input: TaskRepairInput): Promise<TaskRepairResult | null> {
  if (!isWriteOrSaveStep(input.step, input.skill)) return null
  const target = explicitTargetPath(input.step)
  if (!target) return null
  const parent = path.dirname(path.resolve(target))
  if (fs.existsSync(parent)) return null
  if (!/ENOENT|路径|目录|不存在|保存|写入|文件/i.test(String(input.failure || ''))) return null
  try {
    await fs.promises.mkdir(parent, { recursive: true })
    input.log(`task repair: 创建缺失目录 ${parent}`)
    return {
      repaired: true,
      retry: true,
      blocker: 'path',
      action: '创建父目录',
      detail: `已创建缺失目录：${parent}`,
      evidence: input.observation?.screenshot ? [String(input.observation.screenshot)] : []
    }
  } catch (e) {
    return {
      repaired: false,
      blocker: 'path',
      action: '创建父目录失败',
      error: e && (e as Error).message ? (e as Error).message : String(e),
      evidence: input.observation?.screenshot ? [String(input.observation.screenshot)] : []
    }
  }
}

export async function tryRepairTaskBlocker(input: TaskRepairInput): Promise<TaskRepairResult> {
  if (input.shouldStop?.()) return { repaired: false, blocker: 'stopped', detail: '已停止' }
  if (input.observation?.sensitive) {
    return { repaired: false, blocker: 'sensitive', detail: '敏感窗口不自动观察/操作' }
  }
  await input.waitIfPaused?.()
  if (input.shouldStop?.()) return { repaired: false, blocker: 'stopped', detail: '已停止' }

  const dialog = await handleDialog(input)
  if (dialog) return dialog

  if (input.observation?.sensitive) {
    return { repaired: false, blocker: 'sensitive', detail: '敏感窗口不自动修复' }
  }
  const pathRepair = await repairMissingParent(input)
  if (pathRepair) return pathRepair

  const failure = String(input.failure || '')
  const obs = `${input.observation?.windowTitle || ''} ${input.observation?.elementsText || ''} ${input.observation?.ocrText || ''}`
  const kind = classifyFailureText(`${failure} ${obs}`)
  if (kind === 'security' || kind === 'login' || kind === 'network') {
    return {
      repaired: false,
      blocker: kind,
      detail: `未自动处理：${kind}`,
      evidence: input.observation?.screenshot ? [String(input.observation.screenshot)] : []
    }
  }
  if (kind === 'control') {
    return await focusOrWait(input, 'control')
  }
  if (kind === 'unresponsive' || /目标窗口/.test(failure)) {
    return await focusOrWait(input, 'unresponsive')
  }
  if (INTERACTION_TEXT.test(failure)) {
    const focus = await focusOrWait(input, 'focus')
    if (focus.repaired) return focus
  }
  return {
    repaired: false,
    blocker: kind,
    detail: '没有匹配到可自动修复的卡点',
    evidence: input.observation?.screenshot ? [String(input.observation.screenshot)] : []
  }
}
