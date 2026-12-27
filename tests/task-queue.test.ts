import { describe, expect, it } from 'vitest'
import { createTaskQueue } from '../app/core/task-queue.mjs'

function waitFor(check: () => boolean, timeoutMs = 1500): Promise<void> {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (check()) {
        clearInterval(timer)
        resolve()
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer)
        reject(new Error('waitFor timeout'))
      }
    }, 5)
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('task queue', () => {
  it('runs one task at a time and keeps submission order', async () => {
    const started: string[] = []
    const first = deferred<{ ok: boolean }>()
    const events: string[] = []
    const q = createTaskQueue({
      run: (entry: { id: string; text: string }) => {
        started.push(entry.id)
        if (entry.id === 'a') return first.promise
        return Promise.resolve({ ok: true })
      },
      onEvent: (ev: { type: string; id?: string }) => events.push(`${ev.type}:${ev.id || ''}`)
    })
    const p1 = q.submit('任务 A', { id: 'a' })
    await waitFor(() => started.length === 1)
    const p2 = q.submit('任务 B', { id: 'b' })
    const p3 = q.submit('任务 C', { id: 'c' })
    expect(q.list().map((x: { id: string }) => x.id)).toEqual(['b', 'c'])
    expect(started).toEqual(['a'])

    first.resolve({ ok: true })
    expect(await p1).toEqual({ ok: true })
    expect(await p2).toEqual({ ok: true })
    expect(await p3).toEqual({ ok: true })
    expect(started).toEqual(['a', 'b', 'c'])
    expect(events).toContain('queued:b')
    expect(events).toContain('start:b')
    expect(events).toContain('end:b')

    q.close()
  })

  it('waits while another owner (e.g. manual skill) is busy', async () => {
    let busy = true
    const started: string[] = []
    const q = createTaskQueue({
      isBusy: () => busy,
      pollMs: 5,
      run: async (entry: { id: string }) => {
        started.push(entry.id)
        return { ok: true }
      }
    })
    const p = q.submit('等技能结束', { id: 'queued' })
    await new Promise((r) => setTimeout(r, 30))
    expect(started).toEqual([])
    busy = false
    expect(await p).toEqual({ ok: true })
    expect(started).toEqual(['queued'])
    q.close()
  })

  it('cancels only queued items and releases their promise', async () => {
    const first = deferred<{ ok: boolean }>()
    const started: string[] = []
    const q = createTaskQueue({
      run: (entry: { id: string }) => {
        started.push(entry.id)
        return entry.id === 'a' ? first.promise : Promise.resolve({ ok: true })
      }
    })
    const p1 = q.submit('A', { id: 'a' })
    await waitFor(() => started.length === 1)
    const p2 = q.submit('B', { id: 'b' })
    const p3 = q.submit('C', { id: 'c' })
    expect(q.cancel('a')).toMatchObject({ ok: false })
    expect(q.cancel('b')).toEqual({ ok: true, id: 'b' })
    expect(await p2).toMatchObject({ ok: false, canceled: true, error: '已取消排队' })
    expect(q.list().map((x: { id: string }) => x.id)).toEqual(['c'])

    first.resolve({ ok: true })
    await p1
    expect(await p3).toEqual({ ok: true })
    expect(started).toEqual(['a', 'c'])
    q.close()
  })

  it('reports queue status', async () => {
    const gate = deferred<{ ok: boolean }>()
    const q = createTaskQueue({
      run: (entry: { id: string }) => (entry.id === 'now' ? gate.promise : Promise.resolve({ ok: true }))
    })
    const p1 = q.submit('执行中', { id: 'now' })
    await waitFor(() => q.getRunning()?.id === 'now')
    const p2 = q.submit('排队中', { id: 'next' })
    const status = q.getStatus()
    expect(status.ok).toBe(true)
    expect(status.running?.id).toBe('now')
    expect(status.queued.map((x: { id: string }) => x.id)).toEqual(['next'])
    gate.resolve({ ok: true })
    await Promise.all([p1, p2])
    expect(q.getStatus()).toMatchObject({ running: null, queued: [] })
    q.close()
  })
})
