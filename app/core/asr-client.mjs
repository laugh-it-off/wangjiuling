import { Worker } from 'node:worker_threads'

/**
 * 管理本地 ASR worker：懒启动、初始化超时、单次识别超时、崩溃后重来。
 * 实际模型文件只在 worker 线程里加载，避免阻塞主进程事件循环。
 */
export function createAsrClient(options = {}) {
  const {
    workerPath,
    workerData = {},
    log = () => {},
    spawnWorker,
    initTimeoutMs = 90000,
    requestTimeoutMs = 60000
  } = options
  if (typeof spawnWorker !== 'function' && !workerPath) throw new Error('缺少 ASR worker 路径')

  let worker = null
  let ready = false
  let readyPromise = null
  let readySettle = null
  let initTimer = null
  let nextId = 1
  const pending = new Map()

  function emitLog(message) {
    try {
      log(message)
    } catch {}
  }

  function createWorkerInstance() {
    if (typeof spawnWorker === 'function') return spawnWorker({ workerPath, workerData })
    return new Worker(workerPath, { workerData })
  }

  function resetWorker(message) {
    const old = worker
    worker = null
    ready = false
    readyPromise = null
    if (initTimer) {
      clearTimeout(initTimer)
      initTimer = null
    }
    const settle = readySettle
    readySettle = null
    if (settle) settle.reject(new Error(message))
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(new Error(message))
    }
    pending.clear()
    if (old) {
      try {
        old.terminate?.()
      } catch {}
    }
  }

  function handleMessage(target, message) {
    if (worker !== target || !message || typeof message !== 'object') return
    if (message.type === 'ready') {
      if (ready) return
      ready = true
      if (initTimer) {
        clearTimeout(initTimer)
        initTimer = null
      }
      const settle = readySettle
      readySettle = null
      settle?.resolve()
      emitLog('worker ready')
      return
    }
    if (message.type === 'init-error') {
      resetWorker(String(message.error || '本地语音识别初始化失败'))
      return
    }
    if (message.type === 'result' || message.type === 'error') {
      const entry = pending.get(message.id)
      if (!entry) return
      pending.delete(message.id)
      clearTimeout(entry.timer)
      if (message.type === 'result') entry.resolve(String(message.text ?? ''))
      else entry.reject(new Error(String(message.error || '语音识别失败')))
    }
  }

  function handleCrash(target, error) {
    if (worker !== target) return
    const message = error && error.message ? error.message : '语音识别进程已退出'
    emitLog('worker reset: ' + message)
    resetWorker(message)
  }

  function ensureWorker() {
    if (ready && worker) return Promise.resolve()
    if (readyPromise) return readyPromise
    let target
    try {
      target = createWorkerInstance()
    } catch (error) {
      return Promise.reject(error)
    }
    worker = target
    readyPromise = new Promise((resolve, reject) => {
      readySettle = { resolve, reject }
    })
    target.on('message', (message) => handleMessage(target, message))
    target.on('error', (error) => handleCrash(target, error))
    target.on('exit', (code) => {
      if (worker !== target) return
      handleCrash(target, new Error(`语音识别进程异常退出（${code}）`))
    })
    initTimer = setTimeout(() => {
      if (worker === target && !ready) {
        handleCrash(target, new Error('本地语音识别模型加载超时'))
      }
    }, initTimeoutMs)
    initTimer.unref?.()
    return readyPromise
  }

  function transcribe(samples, sampleRate = 16000) {
    return ensureWorker().then(
      () =>
        new Promise((resolve, reject) => {
          const target = worker
          if (!target || !ready) {
            reject(new Error('语音识别进程不可用'))
            return
          }
          const id = nextId++
          const timer = setTimeout(() => {
            const entry = pending.get(id)
            if (!entry) return
            pending.delete(id)
            entry.reject(new Error('语音识别超时，请重试'))
            handleCrash(target, new Error('语音识别超时，worker 已重置'))
          }, requestTimeoutMs)
          timer.unref?.()
          pending.set(id, { resolve, reject, timer })
          const copy = samples instanceof Float32Array ? samples : Float32Array.from(samples || [])
          try {
            target.postMessage({ type: 'transcribe', id, samples: copy, sampleRate }, [copy.buffer])
          } catch (error) {
            pending.delete(id)
            clearTimeout(timer)
            reject(error)
          }
        })
    )
  }

  function warmup() {
    return ensureWorker().then(() => true)
  }

  function dispose() {
    if (!worker && !readyPromise) return
    resetWorker('应用正在退出')
  }

  return { transcribe, warmup, dispose, isReady: () => ready }
}
