// 即时动作不等模型。主动问候在执行前必须仍属于当前一轮。
export class Behavior {
  prompt = null
  gestureTimer = null

  cancel() {
    this.prompt?.abort()
    this.prompt = null
  }

  beginPrompt() {
    this.cancel()
    this.prompt = new AbortController()
    this.promptSignal = AbortSignal.any([this.prompt.signal, AbortSignal.timeout(12000)])
    return this.prompt
  }

  acceptPrompt(request, busy, enabled) {
    if (request !== this.prompt) return false
    this.prompt = null
    return !busy && enabled && !this.promptSignal.aborted && !this.gestureTimer
  }

  stopGesture() {
    clearTimeout(this.gestureTimer)
    this.gestureTimer = null
    this.restore?.()
    this.restore = null
  }

  gesture(stage, face) {
    if (this.gestureTimer) return
    const previous = stage.dataset.face
    stage.dataset.face = face
    this.restore = () => { stage.dataset.face = previous }
    this.gestureTimer = setTimeout(() => this.stopGesture(), 1800)
  }
}
