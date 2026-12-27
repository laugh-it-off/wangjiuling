import { describe, expect, it } from 'vitest'
import {
  acquireExecution,
  getActiveExecution,
  releaseExecution,
  requestStopExecution,
  setExecutionStopHandler,
  updateExecution
} from '../app/core/execution-lock.mjs'

describe('execution lock', () => {
  it('allows only one owner at a time and releases by owner/id', () => {
    const first = acquireExecution({ owner: 'skill', id: 'app.open', name: '打开应用' })
    expect(first.ok).toBe(true)
    expect(getActiveExecution()).toMatchObject({ owner: 'skill', id: 'app.open' })

    const second = acquireExecution({ owner: 'task', id: 'task-1', name: '打开记事本' })
    expect(second.ok).toBe(false)
    expect(second.active.owner).toBe('skill')

    expect(releaseExecution('task', 'task-1')).toBe(false)
    expect(releaseExecution('skill', 'app.open')).toBe(true)
    expect(getActiveExecution()).toBeNull()
  })

  it('updates metadata and routes stop to the current owner only', () => {
    let stopped = 0
    const acquired = acquireExecution({ owner: 'task', id: 'task-2', name: '旧名字' }, () => {
      stopped += 1
    })
    expect(acquired.ok).toBe(true)
    updateExecution('task', 'task-2', { name: '新名字' })
    expect(getActiveExecution()?.name).toBe('新名字')
    expect(requestStopExecution()).toMatchObject({ ok: true, owner: 'task', id: 'task-2' })
    expect(stopped).toBe(1)
    releaseExecution('task', 'task-2')

    acquireExecution({ owner: 'skill', id: 'x' })
    expect(requestStopExecution().ok).toBe(false)
    releaseExecution('skill', 'x')
  })

  it('only the matching owner can replace the stop handler', () => {
    let called = 0
    acquireExecution({ owner: 'skill', id: 'a' })
    setExecutionStopHandler('task', 'b', () => { called += 2 })
    setExecutionStopHandler('skill', 'a', () => { called += 1 })
    expect(requestStopExecution().ok).toBe(true)
    expect(called).toBe(1)
    releaseExecution('skill', 'a')
  })
})
