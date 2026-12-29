// 预合成短音播放器：用同一音色预先生成的「嗯」「嗯？」「哈哈」「哈欠」等短音，零延迟本地播放。

export const BACKCHANNELS = ['hmm', 'huh', 'eh', 'yeah', 'haha', 'sigh', 'yawn']

export class BackchannelPlayer {
  constructor(getContext, baseUrl = '/audio/backchannels/') {
    this.getContext = getContext
    this.baseUrl = baseUrl
    this.cache = new Map()
    this.lastPlayedAt = new Map()
    this.activeSource = null
  }

  stop() {
    if (this.activeSource) {
      try { this.activeSource.stop() } catch {}
      this.activeSource = null
    }
  }

  async _load(name) {
    if (this.cache.has(name)) return this.cache.get(name)
    const ctx = this.getContext?.()
    if (!ctx) return null
    try {
      const resp = await fetch(`${this.baseUrl}${name}.wav`)
      if (!resp.ok) {
        this.cache.set(name, null)
        return null
      }
      const buffer = await ctx.decodeAudioData(await resp.arrayBuffer())
      // 防御：超过 2 秒的音频不作为短音播放，避免与正式回复重叠
      if (buffer && buffer.duration > 2.0) {
        this.cache.set(name, null)
        return null
      }
      this.cache.set(name, buffer)
      return buffer
    } catch {
      this.cache.set(name, null)
      return null
    }
  }

  async play(name, { volume = 0.75, cooldownMs = 3000, now = Date.now() } = {}) {
    if (!BACKCHANNELS.includes(name)) return false
    const last = this.lastPlayedAt.get(name)
    if (last != null && now - last < cooldownMs) return false
    const ctx = this.getContext?.()
    if (!ctx || ctx.state !== 'running') return false
    const buffer = await this._load(name)
    if (!buffer) return false
    this.stop()
    this.lastPlayedAt.set(name, now)
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = Math.max(0, Math.min(1, volume))
    src.connect(gain).connect(ctx.destination)
    this.activeSource = src
    src.onended = () => { if (this.activeSource === src) this.activeSource = null }
    src.start()
    return true
  }
}
