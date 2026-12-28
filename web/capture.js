class Capture extends AudioWorkletProcessor {
  block = new Int16Array(512)
  offset = 0

  process(inputs) {
    const audio = inputs[0][0]
    if (audio) {
      for (let i = 0; i < audio.length; i++) {
        const s = Math.max(-1, Math.min(1, audio[i]))
        this.block[this.offset++] = s < 0 ? s * 32768 : s * 32767
      }
      if (this.offset === 512) {
        const copy = this.block.slice()
        this.port.postMessage(copy.buffer, [copy.buffer])
        this.offset = 0
      }
    }
    return true
  }
}

registerProcessor('capture', Capture)
