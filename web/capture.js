class Capture extends AudioWorkletProcessor {
  block = new Float32Array(512)
  offset = 0

  process(inputs) {
    const audio = inputs[0][0]
    if (audio) {
      this.block.set(audio, this.offset)
      this.offset += audio.length
      if (this.offset === 512) {
        this.port.postMessage(this.block)
        this.offset = 0
      }
    }
    return true
  }
}

registerProcessor('capture', Capture)
