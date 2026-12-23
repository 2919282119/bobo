// 在开口时占位，保证转写较慢时也按说话顺序合并。
export class Turns {
  pending = []
  request = null

  constructor(ask, answer, failed) {
    this.ask = ask
    this.answer = answer
    this.failed = failed
  }

  start() {
    this.request?.abort()
    const part = { text: null }
    this.pending.push(part)
    return part
  }

  async finish(part, text, scores = {}) {
    if (!this.pending.includes(part)) return
    Object.assign(part, { text: text.trim(), scores })
    this.pending = this.pending.filter(p => p.text !== '')
    if (!this.pending.length || this.pending.some(p => p.text === null)) return

    const request = new AbortController()
    this.request = request
    const batch = [...this.pending]
    try {
      const result = await this.ask(batch, request.signal)
      if (request.signal.aborted) return
      this.pending = []
      this.answer(batch, result)
    } catch (error) {
      if (!request.signal.aborted) this.failed(error)
    }
  }

  clear() {
    this.request?.abort()
    this.pending = []
  }
}
