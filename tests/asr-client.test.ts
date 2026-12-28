import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { createAsrClient } from '../app/core/asr-client.mjs'

class FakeWorker extends EventEmitter {
  posted: Array<{ message: any; transfer?: any[] }> = []
  terminated = false

  postMessage(message: any, transfer?: any[]) {
    this.posted.push({ message, transfer })
  }

  terminate() {
    this.terminated = true
    this.emit('exit', 1)
    return Promise.resolve(1)
  }
}

function createTestClient(overrides: Record<string, unknown> = {}) {
  const workers: FakeWorker[] = []
  const client = createAsrClient({
    workerPath: 'stub-worker.mjs',
    spawnWorker: () => {
      const worker = new FakeWorker()
      workers.push(worker)
      return worker
    },
    initTimeoutMs: 1000,
    requestTimeoutMs: 100,
    log: () => {},
    ...overrides
  })
  return { client, workers }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('ASR worker client', () => {
  it('waits for ready, posts 16k samples, and resolves the transcript', async () => {
    const { client, workers } = createTestClient()
    const samples = new Float32Array([0.1, 0.2, 0.3])
    const pending = client.transcribe(samples, 16000)
    expect(workers).toHaveLength(1)
    expect(workers[0].posted).toHaveLength(0)

    workers[0].emit('message', { type: 'ready' })
    await flush()
    expect(workers[0].posted).toHaveLength(1)
    const posted = workers[0].posted[0]
    expect(posted.message).toMatchObject({ type: 'transcribe', id: 1, sampleRate: 16000 })
    const postedSamples = Array.from(posted.message.samples) as number[]
    expect(postedSamples).toHaveLength(3)
    expect(postedSamples[0]).toBeCloseTo(0.1, 5)
    expect(postedSamples[1]).toBeCloseTo(0.2, 5)
    expect(postedSamples[2]).toBeCloseTo(0.3, 5)
    expect(posted.transfer).toHaveLength(1)

    workers[0].emit('message', { type: 'result', id: 1, text: '你好' })
    await expect(pending).resolves.toBe('你好')
    expect(client.isReady()).toBe(true)
  })

  it('reuses one worker for later requests', async () => {
    const { client, workers } = createTestClient()
    const first = client.transcribe(new Float32Array([0.1]))
    workers[0].emit('message', { type: 'ready' })
    await flush()
    workers[0].emit('message', { type: 'result', id: 1, text: '一' })
    await expect(first).resolves.toBe('一')
    const second = client.transcribe(new Float32Array([0.2]))
    await flush()
    expect(workers).toHaveLength(1)
    workers[0].emit('message', { type: 'result', id: 2, text: '二' })
    await expect(second).resolves.toBe('二')
  })

  it('rejects pending requests on init error and respawns next time', async () => {
    const { client, workers } = createTestClient()
    const pending = client.transcribe(new Float32Array([0.1]))
    workers[0].emit('message', { type: 'init-error', error: '本地语音识别模型文件缺失' })
    await expect(pending).rejects.toThrow('本地语音识别模型文件缺失')
    expect(workers[0].terminated).toBe(true)

    const next = client.transcribe(new Float32Array([0.2]))
    expect(workers).toHaveLength(2)
    workers[1].emit('message', { type: 'ready' })
    await flush()
    const nextId = workers[1].posted[0].message.id
    workers[1].emit('message', { type: 'result', id: nextId, text: '恢复' })
    await expect(next).resolves.toBe('恢复')
  })

  it('rejects on worker crash and on result error', async () => {
    const { client, workers } = createTestClient()
    const crashed = client.transcribe(new Float32Array([0.1]))
    workers[0].emit('message', { type: 'ready' })
    await flush()
    workers[0].emit('exit', 3)
    await expect(crashed).rejects.toThrow('异常退出')

    const errored = client.transcribe(new Float32Array([0.2]))
    workers[1].emit('message', { type: 'ready' })
    await flush()
    const erroredId = workers[1].posted[0].message.id
    workers[1].emit('message', { type: 'error', id: erroredId, error: '解码失败' })
    await expect(errored).rejects.toThrow('解码失败')
    expect(client.isReady()).toBe(true)
  })

  it('times out a stuck request, resets the worker, and accepts the next one', async () => {
    const { client, workers } = createTestClient({ requestTimeoutMs: 15 })
    const stuck = client.transcribe(new Float32Array([0.1]))
    workers[0].emit('message', { type: 'ready' })
    await expect(stuck).rejects.toThrow('超时')
    expect(workers[0].terminated).toBe(true)

    const next = client.transcribe(new Float32Array([0.2]))
    expect(workers).toHaveLength(2)
    workers[1].emit('message', { type: 'ready' })
    await flush()
    const nextId = workers[1].posted[0].message.id
    workers[1].emit('message', { type: 'result', id: nextId, text: '继续' })
    await expect(next).resolves.toBe('继续')
  })

  it('initialize timeout rejects and dispose cleans up', async () => {
    const { client, workers } = createTestClient({ initTimeoutMs: 15 })
    const pending = client.transcribe(new Float32Array([0.1]))
    await expect(pending).rejects.toThrow('加载超时')
    expect(workers[0].terminated).toBe(true)

    const next = client.transcribe(new Float32Array([0.2]))
    workers[1].emit('message', { type: 'ready' })
    await flush()
    client.dispose()
    await expect(next).rejects.toThrow('正在退出')
    expect(workers[1].terminated).toBe(true)
  })
})
