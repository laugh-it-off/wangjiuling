import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { parentPort, workerData } from 'node:worker_threads'

const require = createRequire(import.meta.url)
const modelDir = String(workerData?.modelDir || '')
const modelFile = path.join(modelDir, 'model.int8.onnx')
const tokensFile = path.join(modelDir, 'tokens.txt')

function messageError(error) {
  return error && error.message ? error.message : String(error || '未知错误')
}

let recognizer = null

try {
  if (!modelDir || !fs.existsSync(modelFile) || !fs.existsSync(tokensFile)) {
    throw new Error('本地语音识别模型文件缺失')
  }
  const sherpa = require('sherpa-onnx-node')
  const cpus = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length
  const numThreads = Math.max(1, Math.min(4, Math.floor(cpus / 2)))
  recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      senseVoice: {
        model: modelFile,
        language: 'auto',
        useInverseTextNormalization: 1
      },
      tokens: tokensFile,
      numThreads,
      provider: 'cpu',
      debug: 0
    }
  })
  parentPort.postMessage({ type: 'ready' })
} catch (error) {
  parentPort.postMessage({ type: 'init-error', error: messageError(error) })
}

parentPort.on('message', (message) => {
  if (!message || message.type !== 'transcribe') return
  const { id } = message
  try {
    if (!recognizer) throw new Error('本地语音识别模型未就绪')
    const sampleRate = Number(message.sampleRate) || 16000
    const samples = message.samples instanceof Float32Array ? message.samples : new Float32Array()
    if (!samples.length) throw new Error('没有可识别的音频')
    const stream = recognizer.createStream()
    stream.acceptWaveform({ samples, sampleRate })
    recognizer.decode(stream)
    const result = recognizer.getResult(stream)
    parentPort.postMessage({ type: 'result', id, text: String(result?.text ?? '') })
  } catch (error) {
    parentPort.postMessage({ type: 'error', id, error: messageError(error) })
  }
})
