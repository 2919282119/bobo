// 世界状态模块：维护 VLM 结构化场景、帧差变化检测与关键帧上传限流。

export function frameDiff(prev, curr) {
  if (!prev || !curr || prev.length !== curr.length || !prev.length) return 1
  let sum = 0
  for (let i = 0; i < prev.length; i++) sum += Math.abs(prev[i] - curr[i])
  return sum / (prev.length * 255)
}

export function shouldSendKeyframe({
  changed = false,
  lastSentAt = -Infinity,
  now = Date.now(),
  minIntervalMs = 5000,
  heartbeatMs = 60000
} = {}) {
  const elapsed = now - lastSentAt
  if (elapsed < minIntervalMs) return false
  if (changed) return true
  return elapsed >= heartbeatMs
}

export class WorldState {
  scene = null
  summary = ''
  updatedAt = 0

  update(scene, summary = '', now = Date.now()) {
    this.scene = scene || null
    this.summary = summary || ''
    this.updatedAt = now
  }

  clear() {
    this.scene = null
    this.summary = ''
    this.updatedAt = 0
  }

  get userBusy() {
    if (!this.scene || !this.scene.present) return false
    const u = this.scene.user || {}
    if (u.attention === 'phone') return true
    const text = `${u.activity || ''} ${u.posture || ''}`
    return /看手机|打电话|和别人说话|专心|敲代码|打字|开会/.test(text)
  }

  toContext() {
    if (!this.scene) return null
    return {
      present: this.scene.present,
      people: this.scene.people,
      user: this.scene.user,
      environment: this.scene.environment,
      salient: this.scene.salient,
      user_busy: this.userBusy
    }
  }
}
