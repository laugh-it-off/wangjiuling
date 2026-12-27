/**
 * 单任务队列：同一时间只跑一个，其余按提交顺序排队。
 * 队列不自己执行业务，只负责排队、等待桌面空闲、取消排队项和发出事件；
 * 真正的任务执行由调用方传入 run(entry)。
 */

export function createTaskQueue(options = {}) {
  const {
    isBusy = () => false,
    run,
    onEvent = () => {},
    log = () => {},
    pollMs = 250,
    now = () => Date.now(),
    makeId,
    timerApi = { setTimeout, clearTimeout }
  } = options
  if (typeof run !== 'function') throw new Error('任务队列需要 run(entry)')

  const waiting = []
  let active = null
  let timer = null
  let closed = false
  let seq = 0

  function publicItem(entry) {
    return { id: entry.id, text: entry.text, enqueuedAt: entry.enqueuedAt }
  }

  function snapshot() {
    return {
      running: active ? publicItem(active) : null,
      queued: waiting.map(publicItem)
    }
  }

  function emit(type, extra = {}) {
    try {
      onEvent({ type, ...snapshot(), ...extra })
    } catch (e) {
      try {
        log(`task queue event failed: ${e && e.message ? e.message : e}`)
      } catch {}
    }
  }

  function clearScheduled() {
    if (timer) {
      timerApi.clearTimeout(timer)
      timer = null
    }
  }

  function schedule(delayMs) {
    if (closed || active || timer || !waiting.length) return
    const delay = Number.isFinite(delayMs) ? Math.max(0, delayMs) : isBusy() ? pollMs : 0
    timer = timerApi.setTimeout(() => {
      timer = null
      pump()
    }, delay)
    if (timer && typeof timer.unref === 'function') timer.unref()
  }

  function pump() {
    if (closed || active || !waiting.length) return
    if (isBusy()) {
      schedule(pollMs)
      return
    }
    const entry = waiting.shift()
    if (!entry) return
    active = entry
    emit('start', { id: entry.id })
    Promise.resolve()
      .then(() => run(entry))
      .then(
        (result) => finish(entry, result),
        (e) => finish(entry, { ok: false, error: e && e.message ? e.message : String(e) })
      )
  }

  function finish(entry, result) {
    if (active === entry) active = null
    emit('end', { id: entry.id, ok: !!(result && result.ok) })
    try {
      entry.resolve(result)
    } catch {}
    schedule(0)
  }

  function submit(text, opts = {}) {
    const content = String(text || '')
    if (closed) return Promise.resolve({ ok: false, error: '任务队列已关闭' })
    const id =
      String(opts.id || '') ||
      (typeof makeId === 'function' ? String(makeId() || '') : '') ||
      `queued-${now()}-${++seq}`
    const entry = {
      id,
      text: content,
      enqueuedAt: new Date(now()).toISOString(),
      resolve: null
    }
    const promise = new Promise((resolve) => {
      entry.resolve = resolve
    })
    waiting.push(entry)
    emit('queued', { id, position: waiting.length })
    schedule()
    return promise
  }

  function cancel(id) {
    const target = String(id || '')
    const index = waiting.findIndex((x) => x.id === target)
    if (index < 0) {
      if (active && active.id === target) {
        return { ok: false, error: '正在执行的任务不能按排队取消，请先停止它' }
      }
      return { ok: false, error: '没有找到这个排队任务' }
    }
    const [entry] = waiting.splice(index, 1)
    try {
      entry.resolve({
        ok: false,
        error: '已取消排队',
        canceled: true,
        queued: true,
        taskId: entry.id
      })
    } catch {}
    emit('canceled', { id: target })
    if (!waiting.length) clearScheduled()
    else schedule()
    return { ok: true, id: target }
  }

  function list() {
    return waiting.map(publicItem)
  }

  function getRunning() {
    return active ? publicItem(active) : null
  }

  function getStatus() {
    return { ok: true, running: getRunning(), queued: list() }
  }

  function close() {
    closed = true
    clearScheduled()
    const rest = waiting.splice(0)
    for (const entry of rest) {
      try {
        entry.resolve({
          ok: false,
          error: '任务队列已关闭',
          canceled: true,
          queued: true,
          taskId: entry.id
        })
      } catch {}
    }
    emit('closed')
  }

  return { submit, cancel, list, getRunning, getStatus, close }
}
