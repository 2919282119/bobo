// 两个坐标都在 [-1, 1] 内，正值分别代表愉快和活跃。
const neutral = { v: 0, a: 0 }
const resting = { v: .25, a: -.15 }

export const EMOTION_HALF_LIFE_SEC = {
  surprise: 12,
  shy: 45,
  curious: 60,
  pout: 90,
  angry: 120,
  joy: 120,
  worry: 150,
  sad: 180,
  calm: 240,
  sleepy: 300
}

export function currentEmotions(previous, now = Date.now()) {
  if (!previous || !previous.values) return { values: {}, time: now }
  const seconds = Math.max(0, now - (previous.time ?? now)) / 1000
  const values = {}
  for (const [key, val] of Object.entries(previous.values)) {
    const hl = EMOTION_HALF_LIFE_SEC[key]
    if (!hl || typeof val !== 'number') continue
    const next = val * (2 ** (-seconds / hl))
    if (next >= 0.02) values[key] = Math.round(next * 1000) / 1000
  }
  return { values, time: now }
}

const OPPOSING_EMOTIONS = {
  joy: ['angry', 'sad', 'worry', 'pout'],
  angry: ['joy', 'shy', 'calm', 'sleepy'],
  pout: ['joy', 'calm'],
  sad: ['joy', 'curious'],
  worry: ['joy', 'curious'],
  curious: ['sleepy', 'calm'],
  surprise: ['sleepy', 'calm'],
  shy: ['angry', 'sad']
}

export function applyEmotion(previous, type, intensity = 0.5, now = Date.now(), traits = null) {
  const state = currentEmotions(previous, now)
  if (!EMOTION_HALF_LIFE_SEC[type]) return state
  const scale = traits && typeof traits.neuroticism === 'number'
    ? 0.85 + traits.neuroticism * 0.3
    : 1
  const target = Math.max(0, Math.min(1, intensity * scale))
  // 压制互斥旧情绪，防止新旧情绪正负抵消导致「扑克脸」
  for (const opp of OPPOSING_EMOTIONS[type] || []) {
    if (state.values[opp]) {
      const next = state.values[opp] * (1 - 0.75 * target)
      if (next < 0.04) delete state.values[opp]
      else state.values[opp] = Math.round(next * 1000) / 1000
    }
  }
  const prev = state.values[type] || 0
  state.values[type] = Math.round(Math.max(prev, target) * 1000) / 1000
  return state
}

function blend(from, to, weight) {
  return {
    v: from.v + (to.v - from.v) * weight,
    a: from.a + (to.a - from.a) * weight
  }
}

export function currentMood(previous, now = Date.now()) {
  if (!previous) return { user: neutral, bobo: resting, time: now }
  const minutes = Math.max(0, now - previous.time) / 60000
  return {
    user: blend(neutral, previous.user, 2 ** (-minutes / 15)),
    bobo: blend(resting, previous.bobo, 2 ** (-minutes / 8)),
    time: now
  }
}

function estimate(label) {
  if (/不开心|难过|伤心|悲伤|低落|失落|疲惫|累|孤独|委屈|sad|tired/i.test(label)) return { v: -.8, a: -.55 }
  if (/生气|愤怒|紧张|焦虑|担心|害怕|压力|烦躁|angry|anxi|fear/i.test(label)) return { v: -.75, a: .85 }
  if (/开心|快乐|兴奋|高兴|喜悦|好消息|期待|happy|joy|excited/i.test(label)) return { v: .85, a: .7 }
  if (/放松|安心|平和|满足|relax|calm/i.test(label)) return { v: .5, a: -.55 }
  if (/平静|中立|中性|neutral/i.test(label)) return neutral
}

export function integrate(previous, result, text, now = Date.now()) {
  const mood = currentMood(previous, now)
  const cue = estimate(result.local ? text : result.estimated_emotion)
  if (!cue) return mood
  const uncertain = result.modal_conflict || result.uncertainty === 'high'
  const weight = uncertain ? .12 : result.local ? .32 : result.uncertainty === 'low' ? .7 : .45
  mood.user = blend(mood.user, cue, weight)
  // Bobo 遇到压力时降低唤醒度，分享喜悦时提高活跃度。
  const { v, a } = mood.user
  const target = v < -.15 ? { v: .05, a: -.65 } :
    { v: resting.v + .65 * v, a: resting.a + .8 * a }
  mood.bobo = blend(mood.bobo, target, .6)
  return mood
}

function checkIn({ user, bobo }, score) {
  if (score < 0) {
    return { text: '我会在这里陪你，不用急着回应。', face: 'gentle' }
  }
  if (user.v < -.15) {
    return user.a > .15
      ? { text: '要不要和我一起慢慢呼一口气？', face: 'calm' }
      : { text: '我还在这儿。想接着说，或者安静待一会儿，都可以。', face: 'gentle' }
  }
  if (user.v > .2 && bobo.v > .35) {
    return { text: '刚才聊到的事，有哪个瞬间你特别想记住？', face: 'joy' }
  }
  return { text: '要不要休息一下，看看远处？', face: 'smile' }
}

export function relationshipStage(affection) {
  if (affection >= 70) return 'close'
  if (affection >= 35) return 'familiar'
  return 'acquainted'
}

export function updateRelationship(previous, feedbackLast = 'neutral', now = Date.now()) {
  const base = previous && typeof previous.affection === 'number'
    ? previous
    : { affection: 20, stage: 'acquainted', lastVisit: now }
  const daysAway = Math.max(0, (now - (base.lastVisit ?? now)) / 86400000)
  const decay = daysAway > 3 ? Math.min(base.affection - 15, (daysAway - 3) * 0.5) : 0
  const delta = feedbackLast === 'positive' ? 1.5 : feedbackLast === 'negative' ? -2 : 0.4
  const clampedDelta = Math.max(-2, Math.min(2, delta))
  const affection = Math.round(Math.max(0, Math.min(100, base.affection - Math.max(0, decay) + clampedDelta)) * 10) / 10
  return { affection, stage: relationshipStage(affection), lastVisit: now }
}

export class Agent {
  due = 0
  lastPrompt = -Infinity

  constructor(mood, feedback, relationship, traits) {
    this.mood = currentMood(mood)
    this.feedback = feedback || { last: 'neutral', score: 0 }
    this.relationship = relationship && typeof relationship.affection === 'number'
      ? { affection: relationship.affection, stage: relationshipStage(relationship.affection), lastVisit: relationship.lastVisit || Date.now() }
      : { affection: 20, stage: 'acquainted', lastVisit: Date.now() }
    this.traits = traits || null
    this.emotions = { values: {}, time: Date.now() }
  }

  currentEmotions(now = Date.now()) {
    return currentEmotions(this.emotions, now).values
  }

  // 负反馈后给用户留出更多时间，后续明确的正反馈逐步恢复节奏。
  get delay() {
    return 60000 * (1 - Math.min(this.feedback.score, 0))
  }

  expression(result, now) {
    const { bobo } = currentMood(this.mood, now)
    let face = result.expression || 'smile'
    if (bobo.a < -.3 || this.feedback.last === 'negative') face = 'gentle'
    else if (bobo.v > .45 && face === 'smile') face = 'joy'
    // 表情因情绪惯性被调整时，避免沿用相冲突的语音指令；但保留明确的 angry/pout/curious 语气。
    const expressSpeech = ['angry', 'pout', 'curious'].includes(result.speech?.emotion)
    const aligned = expressSpeech || face === result.expression || face === result.speech?.emotion ||
      (face === 'gentle' && result.speech?.emotion === 'calm')
    const speech = aligned ? result.speech : undefined
    const action = { text: result.response, face, speech }
    if (result.bobo_emotion) action.emotion = result.bobo_emotion
    if (result.gesture && result.gesture !== 'none') action.gesture = result.gesture
    return action
  }

  dispatch(event, data = {}, now = Date.now()) {
    switch (event) {
      case 'clear':
        this.mood = currentMood(null, now)
        this.feedback = { last: 'neutral', score: 0 }
        this.relationship = { affection: 20, stage: 'acquainted', lastVisit: now }
        this.emotions = { values: {}, time: now }
        this.lastPrompt = -Infinity
        this.due = 0
        break
      case 'emotion':
        this.emotions = applyEmotion(this.emotions, data.type, data.intensity ?? 0.5, now, this.traits)
        break
      case 'interrupt':
        this.due = 0
        break
      case 'activity':
        if (this.due) this.due = now - this.due > 60000 ? 0 : now + this.delay
        break
      case 'gesture':
        if (data.busy) return
        if (/微笑|挥手/.test(data.visual)) return { face: 'joy' }
        if (/低头/.test(data.visual)) return { face: 'gentle' }
        break
      case 'answer': {
        const { text, result } = data
        this.mood = integrate(this.mood, result, text, now)
        const last = result.feedback || 'neutral'
        const change = last === 'positive' ? 1 : last === 'negative' ? -1 : 0
        const score = Math.max(-3, Math.min(3, this.feedback.score + change))
        this.feedback = { last, score }
        this.relationship = updateRelationship(this.relationship, last, now)
        if (result.bobo_emotion?.type) {
          this.emotions = applyEmotion(this.emotions, result.bobo_emotion.type, result.bobo_emotion.intensity ?? 0.6, now, this.traits)
        } else {
          const fallback = { joy: 'joy', calm: 'calm', gentle: 'calm' }[result.expression]
          this.emotions = fallback
            ? applyEmotion(this.emotions, fallback, 0.4, now, this.traits)
            : currentEmotions(this.emotions, now)
        }
        const quiet = /安静|晚安|再见|不想再?聊|(?:让我|想)一个人[待呆静]/.test(text) ||
          /(?:别|不要|不用|不必)再?(?:说|打扰|聊|主动|回复|回我|问|追问|关心)/.test(text)
        const cooling = now - this.lastPrompt < 300000 - Math.min(score, 0) * 120000
        this.due = quiet || !data.enabled || cooling || last === 'negative' ? 0 : now + this.delay
        return this.expression(result, now)
      }
      case 'idle':
        if (!this.due || now < this.due) return
        if (!data.enabled || now - this.due > 60000) {
          this.due = 0
          return
        }
        if (data.busy) return
        this.due = 0
        this.lastPrompt = now
        return checkIn(currentMood(this.mood, now), this.feedback.score)
    }
  }
}
