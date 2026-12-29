// 内在驱动与思考循环编排：四维驱力、惦记清单、内心记忆、作息学习与预算预筛。

function clamp01(v) {
  return Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000
}

export function isLateNight(now = Date.now()) {
  const h = new Date(now).getHours()
  return h >= 0 && h < 5
}

export class Mind {
  constructor(saved = null, traits = null, now = Date.now()) {
    this.traits = traits || { extraversion: 0.6, openness: 0.75, neuroticism: 0.4 }
    const s = saved && typeof saved === 'object' ? saved : {}
    this.drives = {
      social: typeof s.drives?.social === 'number' ? s.drives.social : 0.25,
      curiosity: typeof s.drives?.curiosity === 'number' ? s.drives.curiosity : 0.3,
      energy: typeof s.drives?.energy === 'number' ? s.drives.energy : 0.85,
      concern: typeof s.drives?.concern === 'number' ? s.drives.concern : 0.1
    }
    this.updatedAt = s.updatedAt ?? now
    this.lastInteractionAt = s.lastInteractionAt ?? now
    this.lastSpeakAt = s.lastSpeakAt ?? -Infinity
    this.lastYawnAt = s.lastYawnAt ?? -Infinity
    this.awaitingReplySince = null
    this.unansweredNudges = 0
    this.thinkHistory = Array.isArray(s.thinkHistory) ? s.thinkHistory.slice(-20) : []
    this.thoughts = Array.isArray(s.thoughts) ? s.thoughts.slice(-20) : []
    this.followUps = Array.isArray(s.followUps) ? s.followUps.slice(-10) : []
    this.impressions = Array.isArray(s.impressions) ? s.impressions.slice(-10) : []
    this.visits = Array.isArray(s.visits) ? s.visits.slice(-14) : []
    this.sleepMode = 'awake' // 'awake' | 'drowsy' | 'nap'
  }

  // 按真实时间差推进驱力，避免后台页面降频定时器导致漂移。
  tick({ present = true, userMood = null, now = Date.now() } = {}) {
    const minutes = Math.max(0, (now - (this.updatedAt ?? now)) / 60000)
    this.updatedAt = now
    if (minutes <= 0) return this.drives

    const ext = this.traits?.extraversion ?? 0.6
    const late = isLateNight(now)

    // 社交欲：你在场但没互动时较自然地上升，离开较久时也会慢慢想念
    const socialRate = present ? 0.055 * (0.6 + ext) : 0.01 * (0.6 + ext)
    this.drives.social = clamp01(this.drives.social + minutes * socialRate)

    // 好奇心：缓慢回归中等水平
    this.drives.curiosity = clamp01(this.drives.curiosity + (0.25 - this.drives.curiosity) * Math.min(1, minutes / 30))

    // 精力：深夜或长时间空闲下降，白天适度恢复
    const idleMin = Math.max(0, (now - (this.lastInteractionAt ?? now)) / 60000)
    if (late) {
      this.drives.energy = clamp01(this.drives.energy - minutes * 0.018)
    } else if (idleMin > 15) {
      this.drives.energy = clamp01(this.drives.energy - minutes * 0.005)
    } else {
      this.drives.energy = clamp01(this.drives.energy + minutes * 0.01)
    }

    // 担心：用户情绪低落或深夜还在时上升，否则缓慢回落
    if ((userMood && userMood.v < -0.25) || (late && present)) {
      this.drives.concern = clamp01(this.drives.concern + minutes * 0.012)
    } else {
      this.drives.concern = clamp01(this.drives.concern - minutes * 0.008)
    }

    return this.drives
  }

  onUserInteraction(now = Date.now()) {
    this.lastInteractionAt = now
    this.awaitingReplySince = null
    this.unansweredNudges = 0
    this.drives.social = clamp01(this.drives.social - 0.35)
    this.drives.energy = clamp01(this.drives.energy + 0.12)
    this.drives.concern = clamp01(this.drives.concern - 0.15)
    const wasSleeping = this.sleepMode === 'nap'
    this.sleepMode = 'awake'
    return wasSleeping
  }

  markWaitingReply(now = Date.now()) {
    this.awaitingReplySince = now
  }

  shouldNudge(now = Date.now()) {
    if (this.awaitingReplySince == null || this.unansweredNudges >= 2) return null
    const elapsed = now - this.awaitingReplySince
    const threshold = this.unansweredNudges === 0 ? 12000 : 28000
    if (elapsed < threshold) return null
    return {
      type: 'unanswered_nudge',
      silent_seconds: Math.round(elapsed / 1000),
      nudge_count: this.unansweredNudges + 1
    }
  }

  markNudged(now = Date.now()) {
    this.unansweredNudges += 1
    this.awaitingReplySince = now
  }

  onEvent(event, now = Date.now()) {
    const open = this.traits?.openness ?? 0.75
    if (event.type === 'prolonged_frown' || event.type === 'frequent_eye_rub' || event.type === 'cough' || event.type === 'sneeze') {
      this.drives.concern = clamp01(this.drives.concern + 0.35)
    } else if (event.type === 'scene_changed' || event.type === 'new_object' || event.type === 'music_detected') {
      this.drives.curiosity = clamp01(this.drives.curiosity + 0.35 * (0.6 + open * 0.5))
    } else if (event.type === 'pet' || event.type === 'pet_shy') {
      this.drives.social = clamp01(this.drives.social - 0.25)
    }
  }

  recordVisit(now = Date.now()) {
    const prev = this.visits.at(-1)
    const hour = new Date(now).getHours()
    this.visits.push({ time: now, hour })
    if (this.visits.length > 14) this.visits.shift()
    if (prev && now - prev.time >= 36 * 3600000) {
      return { type: 'long_absence', hoursAway: Math.round((now - prev.time) / 3600000) }
    }
    if (isLateNight(now)) {
      return { type: 'late_night', hour }
    }
    return null
  }

  addFollowUp(topic, dueHours = 24, now = Date.now()) {
    const clean = (topic || '').trim()
    if (!clean) return
    const existing = this.followUps.find(f => !f.asked && f.topic === clean)
    if (existing) return
    this.followUps.push({
      id: `${now}-${Math.random().toString(36).slice(2, 6)}`,
      topic: clean,
      createdAt: now,
      dueAt: now + Math.max(0.5, dueHours) * 3600000,
      asked: false
    })
    if (this.followUps.length > 10) this.followUps.shift()
  }

  dueFollowUps(now = Date.now()) {
    return this.followUps.filter(f => !f.asked && now >= f.dueAt)
  }

  markFollowUpAsked(topicOrId) {
    for (const f of this.followUps) {
      if (f.id === topicOrId || f.topic === topicOrId) f.asked = true
    }
  }

  addThought(text, now = Date.now()) {
    const clean = (text || '').trim()
    if (!clean) return
    this.thoughts.push({ text: clean, time: now })
    if (this.thoughts.length > 20) this.thoughts.shift()
  }

  // 本地免模型行为：深夜无人打盹、低精力偶尔打哈欠。
  localIdleBehavior({ present = true, busy = false, now = Date.now() } = {}) {
    if (busy) return null
    const idleMin = Math.max(0, (now - (this.lastInteractionAt ?? now)) / 60000)
    if (isLateNight(now) && !present && idleMin >= 10) {
      if (this.sleepMode !== 'nap') {
        this.sleepMode = 'nap'
        return { tool: 'rest', mode: 'nap' }
      }
      return null
    }
    if (this.drives.energy < 0.42 && now - this.lastYawnAt >= 600000) {
      this.lastYawnAt = now
      this.sleepMode = 'drowsy'
      return { tool: 'gesture', type: 'yawn' }
    }
    return null
  }

  // 思考循环预筛：防止负反馈雪崩锁死，支持 12 秒追问与视觉事件即时响应。
  shouldThink(event, { busy = false, enabled = true, quiet = false, feedbackScore = 0, now = Date.now() } = {}) {
    if (!enabled || busy || quiet) return false
    const recent = this.thinkHistory.filter(t => now - t < 3600000)
    this.thinkHistory = recent
    if (recent.length >= 12) return false
    const isFast = event?.type === 'unanswered_nudge' || event?.type === 'scene_changed' || event?.type === 'new_object'
    const baseCooldown = isFast ? 10000 : 35000
    const penalty = isFast ? 0 : Math.min(20000, Math.max(0, -feedbackScore) * 10000)
    const speakCooldown = baseCooldown + penalty
    if (now - this.lastSpeakAt < speakCooldown) return false

    const highPriority = event && (
      event.type === 'unanswered_nudge' ||
      event.type === 'page_opened' ||
      event.type === 'user_silent' ||
      event.type === 'followup_due' ||
      event.type === 'prolonged_frown' ||
      event.type === 'frequent_eye_rub' ||
      event.type === 'cough' ||
      event.type === 'sneeze' ||
      event.type === 'music_detected' ||
      event.type === 'scene_changed' ||
      event.type === 'new_object' ||
      event.type === 'long_absence' ||
      event.type === 'user_arrived'
    )
    const driveTriggered = this.drives.social >= 0.58 || this.drives.concern >= 0.55 || this.drives.curiosity >= 0.65
    return Boolean(highPriority || driveTriggered)
  }

  markThoughtRequested(now = Date.now()) {
    this.thinkHistory.push(now)
  }

  markSpoke(now = Date.now()) {
    this.lastSpeakAt = now
    this.drives.social = clamp01(this.drives.social - 0.3)
  }

  clear(now = Date.now()) {
    this.drives = { social: 0.25, curiosity: 0.3, energy: 0.85, concern: 0.1 }
    this.updatedAt = now
    this.lastInteractionAt = now
    this.lastSpeakAt = -Infinity
    this.lastYawnAt = -Infinity
    this.awaitingReplySince = null
    this.unansweredNudges = 0
    this.thinkHistory = []
    this.thoughts = []
    this.followUps = []
    this.impressions = []
    this.sleepMode = 'awake'
  }

  toJSON() {
    return {
      drives: this.drives,
      updatedAt: this.updatedAt,
      lastInteractionAt: this.lastInteractionAt,
      thoughts: this.thoughts,
      followUps: this.followUps,
      impressions: this.impressions,
      visits: this.visits
    }
  }
}
