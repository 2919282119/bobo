// 事件检测模块：异步事件总线 + 瞬时刺激与时间窗口聚合检测器。

export class EventBus {
  constructor() {
    this.listeners = new Map()
    this.queue = []
    this.draining = false
  }

  on(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type).add(handler)
    return () => this.listeners.get(type)?.delete(handler)
  }

  emit(type, payload = {}, now = Date.now()) {
    const event = { type, payload, time: now }
    this.queue.push(event)
    if (!this.draining) this._drain()
    return event
  }

  _drain() {
    this.draining = true
    try {
      while (this.queue.length) {
        const event = this.queue.shift()
        for (const handler of this.listeners.get(event.type) || []) handler(event)
        for (const handler of this.listeners.get('*') || []) handler(event)
      }
    } finally {
      this.draining = false
    }
  }
}

export class EventDetector {
  constructor(bus) {
    this.bus = bus
    this.cooldowns = new Map()
    this.rmsBaseline = 0.015
    this.petDist = 0
    this.lastPetPos = null
    this.petBurst = []
    this.frownSince = null
    this.eyeRubs = []
    this.presentState = null
    this.presentPending = null
    this.lastFaceSize = null
  }

  _canFire(key, cooldownMs, now) {
    const last = this.cooldowns.get(key)
    if (last != null && now - last < cooldownMs) return false
    this.cooldowns.set(key, now)
    return true
  }

  // 麦克风单帧 RMS（0..1）：50ms 内跳升超过 20 dB（约 10 倍）且绝对响度足够时触发巨响。
  feedAudioRms(rms, now = Date.now()) {
    const floor = Math.max(0.008, this.rmsBaseline)
    const dbJump = 20 * Math.log10(Math.max(1e-5, rms) / floor)
    this.rmsBaseline = this.rmsBaseline * 0.92 + rms * 0.08
    if (rms >= 0.25 && dbJump >= 20 && this._canFire('loud_sound', 2500, now)) {
      return this.bus.emit('loud_sound', { rms: Math.round(rms * 100) / 100, dbJump: Math.round(dbJump) }, now)
    }
    return null
  }

  // 鼠标在头顶区域（归一化 y <= 0.45, x 在 0.15..0.85）滑动累积距离触发抚摸；连续抚摸触发害羞躲开。
  feedPointerMove(normX, normY, now = Date.now()) {
    const onHead = normY >= 0 && normY <= 0.45 && normX >= 0.15 && normX <= 0.85
    if (!onHead) {
      this.petDist = 0
      this.lastPetPos = null
      return null
    }
    if (this.lastPetPos) {
      const dx = normX - this.lastPetPos[0]
      const dy = normY - this.lastPetPos[1]
      this.petDist += Math.hypot(dx, dy)
    }
    this.lastPetPos = [normX, normY]
    if (this.petDist >= 0.14 && this._canFire('pet', 1200, now)) {
      this.petDist = 0
      this.petBurst = this.petBurst.filter(t => now - t <= 4500)
      this.petBurst.push(now)
      if (this.petBurst.length >= 3 && this._canFire('pet_shy', 5000, now)) {
        this.petBurst = []
        return this.bus.emit('pet_shy', {}, now)
      }
      return this.bus.emit('pet', {}, now)
    }
    return null
  }

  // 双击脸部触发戳脸
  feedPoke(normX, normY, now = Date.now()) {
    if (this._canFire('poke', 900, now)) {
      return this.bus.emit('poke', { x: normX, y: normY }, now)
    }
    return null
  }

  // 时间窗口聚合：持续皱眉 > 5 秒
  feedFrown(frowning, now = Date.now()) {
    if (!frowning) {
      this.frownSince = null
      return null
    }
    if (this.frownSince == null) this.frownSince = now
    if (now - this.frownSince >= 5000 && this._canFire('prolonged_frown', 60000, now)) {
      return this.bus.emit('prolonged_frown', { durationMs: now - this.frownSince }, now)
    }
    return null
  }

  // 时间窗口聚合：10 分钟内揉眼 >= 3 次
  feedEyeRub(now = Date.now()) {
    this.eyeRubs = this.eyeRubs.filter(t => now - t <= 600000)
    this.eyeRubs.push(now)
    if (this.eyeRubs.length >= 3 && this._canFire('frequent_eye_rub', 300000, now)) {
      return this.bus.emit('frequent_eye_rub', { count: this.eyeRubs.length }, now)
    }
    return null
  }

  // 在场状态防抖（持续 2 秒确认）+ 突然凑近检测（人脸尺寸突增 > 35%）
  feedPresence(present, faceSize = null, now = Date.now()) {
    const events = []
    if (present !== this.presentState) {
      if (!this.presentPending || this.presentPending.value !== present) {
        this.presentPending = { value: present, since: now }
      } else if (now - this.presentPending.since >= 2000) {
        const prev = this.presentState
        this.presentState = present
        this.presentPending = null
        if (prev !== null) {
          events.push(this.bus.emit(present ? 'user_arrived' : 'user_left', {}, now))
        }
      }
    } else {
      this.presentPending = null
    }

    if (present && typeof faceSize === 'number' && faceSize > 0) {
      if (this.lastFaceSize && faceSize / this.lastFaceSize >= 1.35 && this._canFire('approach', 4000, now)) {
        events.push(this.bus.emit('approach', { ratio: Math.round((faceSize / this.lastFaceSize) * 100) / 100 }, now))
      }
      this.lastFaceSize = this.lastFaceSize ? this.lastFaceSize * 0.75 + faceSize * 0.25 : faceSize
    } else if (!present) {
      this.lastFaceSize = null
    }
    return events
  }
}
