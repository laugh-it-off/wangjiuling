import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { assessPermission, nextCredit, CREDIT_CAP } from '../app/core/permission-core.mjs'

const GREEN_OP = { id: 'test.green', name: '绿档测试' }
const YELLOW_OP = { id: 'test.yellow', name: '黄档测试' }
const RED_OP = { id: 'test.red', name: '红档测试' }

describe('permission core – 判定规则', () => {
  it('绿档直接 allow，即使总开关关闭', () => {
    expect(assessPermission({ riskOverride: 'green', masterEnabled: false }).decision).toBe('allow')
    expect(assessPermission({ riskOverride: 'green', masterEnabled: true }).risk).toBe('green')
  })

  it('黄档总开关关闭时 deny，即使有会话授权/政策/信用', () => {
    for (const extra of [{}, { sessionGranted: true }, { policy: 'always' }, { successStreak: 5 }]) {
      const r = assessPermission({
        riskOverride: 'yellow',
        masterEnabled: false,
        ...extra
      })
      expect(r).toMatchObject({ decision: 'deny', risk: 'yellow' })
      expect(r.reason).toBeTruthy()
    }
  })

  it('黄档总开关打开时默认 confirm，政策 always / 会话授权 / 信用到 5 才 allow', () => {
    expect(assessPermission({ riskOverride: 'yellow', masterEnabled: true }).decision).toBe('confirm')
    expect(
      assessPermission({ riskOverride: 'yellow', masterEnabled: true, policy: 'always' }).decision
    ).toBe('allow')
    expect(
      assessPermission({ riskOverride: 'yellow', masterEnabled: true, sessionGranted: true }).decision
    ).toBe('allow')
    expect(
      assessPermission({ riskOverride: 'yellow', masterEnabled: true, successStreak: 4 }).decision
    ).toBe('confirm')
    expect(
      assessPermission({ riskOverride: 'yellow', masterEnabled: true, successStreak: 5 }).decision
    ).toBe('allow')
    expect(
      assessPermission({
        riskOverride: 'yellow',
        masterEnabled: true,
        successStreak: 3,
        creditThreshold: 3
      }).decision
    ).toBe('allow')
  })

  it('红档永远 confirm，总开关/信用/政策/会话授权都不能自动通过', () => {
    for (const masterEnabled of [false, true]) {
      const r = assessPermission({
        riskOverride: 'red',
        masterEnabled,
        policy: 'always',
        sessionGranted: true,
        successStreak: CREDIT_CAP
      })
      expect(r).toMatchObject({ decision: 'confirm', risk: 'red' })
    }
    expect(assessPermission({ riskOverride: 'red', masterEnabled: true }).decision).toBe('confirm')
  })

  it('黄档全部放行只放黄档，红档和总开关仍优先', () => {
    expect(assessPermission({ riskOverride: 'yellow', masterEnabled: true, allowAllYellow: true }).decision).toBe(
      'allow'
    )
    expect(
      assessPermission({ riskOverride: 'yellow', masterEnabled: false, allowAllYellow: true }).decision
    ).toBe('deny')
    expect(assessPermission({ riskOverride: 'red', masterEnabled: true, allowAllYellow: true }).decision).toBe(
      'confirm'
    )
  })

  it('缺失或未知 riskOverride 一律按红档处理', () => {
    expect(assessPermission({ masterEnabled: true }).decision).toBe('confirm')
    expect(assessPermission({ riskOverride: 'bogus', masterEnabled: true }).risk).toBe('red')
  })

  it('nextCredit：成功连续 +1 封顶 5，失败清零', () => {
    expect(nextCredit(0, true)).toBe(1)
    expect(nextCredit(1, true)).toBe(2)
    expect(nextCredit(4, true)).toBe(5)
    expect(nextCredit(5, true)).toBe(5)
    expect(nextCredit(99, true)).toBe(5)
    expect(nextCredit(5, false)).toBe(0)
    expect(nextCredit(0, false)).toBe(0)
  })
})

const TMP_ROOT = process.env.WANGJIULING_TEST_TMP || path.join(process.cwd(), '.tmp', 'permission-tests')
let tmpDir = ''
let oldDataDir: string | undefined
let store: any

beforeAll(async () => {
  oldDataDir = process.env.WANGJIULING_DATA_DIR
  fs.mkdirSync(TMP_ROOT, { recursive: true })
  tmpDir = fs.mkdtempSync(path.join(TMP_ROOT, 'permission-test-'))
  process.env.WANGJIULING_DATA_DIR = tmpDir
  store = await import('../app/stores/permission.mjs')
})

afterAll(() => {
  try {
    store?.setMasterEnabled(false)
  } catch {}
  if (oldDataDir === undefined) delete process.env.WANGJIULING_DATA_DIR
  else process.env.WANGJIULING_DATA_DIR = oldDataDir
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
})

beforeEach(() => {
  store.setMasterEnabled(false)
  store.clearSession()
})

const yellow = { riskOverride: 'yellow' }
const red = { riskOverride: 'red' }
const green = { riskOverride: 'green' }

describe('permission store – 运行时开关与授权', () => {
  it('文件写在临时数据目录，默认总开关关闭、无操作记录', () => {
    const state = store.getState()
    expect(state.permissionsFile).toBe(path.join(tmpDir, 'permissions.json'))
    expect(state.masterEnabled).toBe(false)
    expect(state.sessionGrants).toEqual([])
  })

  it('总开关是持久配置：开启后写盘，重新加载仍保留', async () => {
    store.setMasterEnabled(true)
    const file = path.join(tmpDir, 'permissions.json')
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).masterEnabled).toBe(true)

    vi.resetModules()
    store = await import('../app/stores/permission.mjs')
    expect(store.getState().masterEnabled).toBe(true)
  })

  it('关闭总开关会写盘，重新加载保持关闭', async () => {
    store.setMasterEnabled(true)
    store.setMasterEnabled(false)

    vi.resetModules()
    store = await import('../app/stores/permission.mjs')
    expect(store.getState().masterEnabled).toBe(false)
  })

  it('会话授权只在内存：grant / 查询 / revoke / clear', () => {
    store.setMasterEnabled(true)
    expect(store.assess(YELLOW_OP, yellow).decision).toBe('confirm')

    expect(store.grantSession(YELLOW_OP.id)).toBe(true)
    expect(store.isSessionGranted(YELLOW_OP.id)).toBe(true)
    expect(store.assess(YELLOW_OP, yellow).decision).toBe('allow')

    expect(store.revokeSession(YELLOW_OP.id)).toBe(true)
    expect(store.assess(YELLOW_OP, yellow).decision).toBe('confirm')

    store.grantSession(YELLOW_OP.id)
    store.clearSession()
    expect(store.getState().sessionGrants).toEqual([])
    expect(store.assess(YELLOW_OP, yellow).decision).toBe('confirm')
  })

  it('黄档全部放行：总开关开启后才能开，关闭总开关会复位', () => {
    store.setMasterEnabled(true)
    store.setAllowAllYellow(true)
    expect(store.getState().allowAllYellow).toBe(true)
    expect(store.getPermissionState().allowAllYellow).toBe(true)
    expect(store.assess(YELLOW_OP, yellow).decision).toBe('allow')

    store.setMasterEnabled(false)
    expect(store.getState().allowAllYellow).toBe(false)
    expect(store.assess(YELLOW_OP, yellow).decision).toBe('deny')
    expect(() => store.setAllowAllYellow(true)).toThrow()
  })

  it('总开关关闭时黄档 deny、绿档 allow、红档 confirm', () => {
    expect(store.assess(GREEN_OP, green)).toMatchObject({ decision: 'allow', risk: 'green' })
    expect(store.assess(YELLOW_OP, yellow)).toMatchObject({ decision: 'deny', risk: 'yellow' })
    expect(store.assess(RED_OP, red)).toMatchObject({ decision: 'confirm', risk: 'red' })
  })
})

describe('permission store – 信用与策略持久化', () => {
  it('连续成功 5 次后黄档自动 allow，失败清零', () => {
    store.setMasterEnabled(true)
    const id = 'test.credit'
    const op = { id, name: '连续成功测试' }

    expect(store.recordRun(id, true).credit).toBe(1)
    expect(store.recordRun(id, true).credit).toBe(2)
    expect(store.recordRun(id, true).credit).toBe(3)
    expect(store.recordRun(id, true).credit).toBe(4)
    expect(store.assess(op, yellow).decision).toBe('confirm')

    expect(store.recordRun(id, true).credit).toBe(5)
    expect(store.assess(op, yellow).decision).toBe('allow')

    expect(store.recordRun(id, true).credit).toBe(5)

    const failed = store.recordRun(id, false)
    expect(failed.credit).toBe(0)
    expect(failed.failures).toBe(1)
    expect(store.assess(op, yellow).decision).toBe('confirm')
    expect(store.getState().skills[id]).toMatchObject({
      credit: 0,
      policy: 'ask',
      successes: 6,
      failures: 1
    })
  })

  it('policy always 只放宽黄档，红档仍然 confirm', () => {
    store.setMasterEnabled(true)
    const id = 'test.always'
    const op = { id, name: '策略测试' }
    store.setPolicy(id, 'always')
    expect(store.assess(op, yellow).decision).toBe('allow')
    expect(store.assess(op, red).decision).toBe('confirm')

    store.setMasterEnabled(false)
    expect(store.assess(op, yellow).decision).toBe('deny')

    store.setMasterEnabled(true)
    store.setPolicy(id, 'ask')
    expect(store.assess(op, yellow).decision).toBe('confirm')
    expect(() => store.setPolicy(id, 'yolo')).toThrow()
  })

  it('信用/策略/总开关写进 permissions.json，且文件里没有会话授权', () => {
    store.setMasterEnabled(true)
    store.grantSession('test.persist')
    store.recordRun('test.persist', true)
    store.recordRun('test.persist', true)
    store.setPolicy('test.persist', 'always')

    const file = path.join(tmpDir, 'permissions.json')
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(raw.skills['test.persist']).toMatchObject({
      credit: 2,
      policy: 'always',
      successes: 2,
      failures: 0
    })
    expect(raw.masterEnabled).toBe(true)
    expect(raw.sessionGrants).toBeUndefined()
    expect(fs.existsSync(file + '.tmp')).toBe(false)
    expect(fs.existsSync(path.join(tmpDir, 'memory.db'))).toBe(false)
  })

  it('重新加载模块后：信用/策略/总开关保留，会话授权清空', async () => {
    store.recordRun('test.reload', true)
    store.setPolicy('test.reload', 'always')
    store.grantSession('test.reload')
    store.setMasterEnabled(true)

    vi.resetModules()
    store = await import('../app/stores/permission.mjs')

    const state = store.getState()
    expect(state.masterEnabled).toBe(true)
    expect(state.sessionGrants).toEqual([])
    expect(state.skills['test.reload']).toMatchObject({ credit: 1, policy: 'always' })

    const op = { id: 'test.reload', name: '重载测试' }
    expect(store.assess(op, yellow).decision).toBe('allow')
    store.setMasterEnabled(false)
    expect(store.assess(op, yellow).decision).toBe('deny')
  })

  it('permissions.json 损坏时回落默认（黄档不自动放行）', async () => {
    const file = path.join(tmpDir, 'permissions.json')
    fs.writeFileSync(file, '{ this is not json', 'utf8')

    vi.resetModules()
    store = await import('../app/stores/permission.mjs')

    expect(store.getState().skills).toEqual({})
    store.setMasterEnabled(true)
    expect(store.assess(YELLOW_OP, yellow).decision).toBe('confirm')
    expect(store.assess(RED_OP, red).decision).toBe('confirm')
  })
})
