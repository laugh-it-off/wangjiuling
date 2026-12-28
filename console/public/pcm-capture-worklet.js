class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = 2048
    this.buffer = new Float32Array(this.size)
    this.length = 0
  }

  process(inputs) {
    const input = inputs[0]
    const channel = input && input[0]
    if (!channel || !channel.length) return true
    let offset = 0
    while (offset < channel.length) {
      const take = Math.min(channel.length - offset, this.size - this.length)
      this.buffer.set(channel.subarray(offset, offset + take), this.length)
      this.length += take
      offset += take
      if (this.length === this.size) {
        this.port.postMessage({ samples: this.buffer.slice() })
        this.length = 0
      }
    }
    return true
  }
}

registerProcessor('pcm-capture', PcmCaptureProcessor)
