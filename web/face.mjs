// 参数化 SVG 脸部引擎：四层叠加（情绪 → 活动 → 微行为 → 反射）+ 临界阻尼弹簧平滑。

export const BASE_PARAMS = {
  eyeOpenL: 1,
  eyeOpenR: 1,
  eyeSmile: 0,
  pupilX: 0,
  pupilY: 0,
  pupilSize: 1,
  browY: 0,
  browYL: 0,
  browYR: 0,
  browAngle: 0,
  browAngleL: 0,
  browAngleR: 0,
  mouthCurve: 0.45,
  mouthWidth: 1,
  mouthOpen: 0,
  blush: 0.08,
  sparkle: 0,
  sweat: 0,
  zzz: 0,
  anger: 0,
  tear: 0,
  headTilt: 0,
  headX: 0,
  headY: 0
}

export const EMOTION_PRESETS = {
  joy:      { eyeOpenL: 0.94, eyeOpenR: 0.94, eyeSmile: 0.88, pupilSize: 1.12, browY: -22, browAngle: -6,  mouthCurve: 1.15, mouthWidth: 1.12, blush: 0.58, sparkle: 0.95 },
  shy:      { eyeOpenL: 0.68, eyeOpenR: 0.68, eyeSmile: 0.32, pupilX: -0.42, pupilY: 0.42, pupilSize: 1.08, browY: 8, browAngle: 14, mouthCurve: 0.52, mouthWidth: 0.74, blush: 1.0, headTilt: -10 },
  surprise: { eyeOpenL: 1.24, eyeOpenR: 1.24, eyeSmile: 0,    pupilSize: 0.60, browY: -36, browAngle: 0,   mouthCurve: 0.0,  mouthWidth: 0.58, mouthOpen: 0.65, sweat: 0.45, headY: -16 },
  sad:      { eyeOpenL: 0.54, eyeOpenR: 0.54, eyeSmile: 0,    pupilY: 0.45,  pupilSize: 0.92, browY: 22, browAngle: 28,  mouthCurve: -0.88, mouthWidth: 0.78, blush: 0.04, tear: 0.92, headY: 16 },
  worry:    { eyeOpenL: 0.78, eyeOpenR: 0.78, eyeSmile: 0,    pupilY: 0.22,  browY: 16,   browAngle: 26,  mouthCurve: -0.58, mouthWidth: 0.82, sweat: 0.75, headTilt: 8 },
  pout:     { eyeOpenL: 0.68, eyeOpenR: 0.82, eyeSmile: 0,    pupilX: 0.52,  pupilY: -0.15, browY: 18, browYL: 6, browYR: -6, browAngle: -16, browAngleL: -6, browAngleR: 6, mouthCurve: -0.68, mouthWidth: 0.52, blush: 0.76, headTilt: 12 },
  angry:    { eyeOpenL: 0.56, eyeOpenR: 0.56, eyeSmile: 0,    pupilSize: 0.72, browY: 36,  browAngle: -32, mouthCurve: -0.98, mouthWidth: 0.86, blush: 0.38, anger: 0.98, headY: -6 },
  curious:  { eyeOpenL: 1.22, eyeOpenR: 0.86, eyeSmile: 0.05, pupilSize: 1.14, browY: -14, browYL: -20, browYR: 20, browAngle: -4, browAngleL: -6, browAngleR: 12, mouthCurve: 0.36, mouthWidth: 0.82, sparkle: 0.82, headTilt: 15 },
  sleepy:   { eyeOpenL: 0.28, eyeOpenR: 0.28, eyeSmile: 0,    pupilY: 0.38,  pupilSize: 0.92, browY: 28,  browAngle: 10,  mouthCurve: 0.0,  mouthWidth: 0.7,  zzz: 0.92, headY: 14 },
  calm:     { eyeOpenL: 0.76, eyeOpenR: 0.76, eyeSmile: 0.15, browY: 14,  browAngle: 3,   mouthCurve: 0.38, mouthWidth: 0.88, blush: 0.16 }
}

const KEYS = Object.keys(BASE_PARAMS)

export function blendEmotions(emotions = {}) {
  const result = { ...BASE_PARAMS }
  let total = 0
  for (const [name, weight] of Object.entries(emotions)) {
    if (EMOTION_PRESETS[name] && weight > 0) total += weight
  }
  if (!total) return result
  const norm = total > 1 ? 1 / total : 1
  for (const [name, rawWeight] of Object.entries(emotions)) {
    const preset = EMOTION_PRESETS[name]
    if (!preset || rawWeight <= 0) continue
    // 非线性增强曲线，让中等强度的情绪也能一眼看出来
    const w = Math.min(1, Math.pow(rawWeight * norm, 0.72))
    for (const [key, target] of Object.entries(preset)) {
      result[key] += (target - BASE_PARAMS[key]) * w
    }
  }
  return result
}

// 四层叠加：情绪层 → 活动层 → 微行为层 → 反射层
export function composeFace({
  emotions = {},
  state = 'idle',
  tracking = false,
  gaze = null,
  mouth = 0,
  mouthWidth = null,
  micro = {},
  reflex = null
} = {}) {
  // 1. 情绪层
  const out = blendEmotions(emotions)

  // 2. 活动层
  if (gaze) {
    out.pupilX = Math.max(-1, Math.min(1, (gaze[0] - 0.5) * 2))
    out.pupilY = Math.max(-1, Math.min(1, (gaze[1] - 0.5) * 2))
  }
  if (state === 'think' && !tracking) {
    out.pupilX = 0.65
    out.pupilY = -0.55
    out.browY -= 6
  } else if (state === 'listen') {
    out.browY -= 10
    out.eyeOpenL = Math.max(out.eyeOpenL, 1.0)
    out.eyeOpenR = Math.max(out.eyeOpenR, 1.0)
  } else if (state === 'talk') {
    out.mouthOpen = Math.max(out.mouthOpen, Math.max(0, Math.min(1, mouth)))
    if (typeof mouthWidth === 'number') out.mouthWidth = Math.max(0.55, Math.min(1.25, mouthWidth))
  }
  if (tracking) {
    // 视线追踪时保持眼睛睁开以便看到瞳孔移动
    out.eyeSmile = Math.min(out.eyeSmile, 0.55)
  }

  // 3. 微行为层（相对增量 + 眨眼乘法）
  if (micro.headY) out.headY += micro.headY
  if (micro.headX) out.headX += micro.headX
  if (micro.headTilt) out.headTilt += micro.headTilt
  if (micro.browY) out.browY += micro.browY
  if (micro.pupilX && !tracking) out.pupilX += micro.pupilX
  if (micro.pupilY && !tracking) out.pupilY += micro.pupilY
  if (micro.blinkL != null) out.eyeOpenL *= micro.blinkL
  if (micro.blinkR != null) out.eyeOpenR *= micro.blinkR
  if (micro.mouthOpen != null) out.mouthOpen = Math.max(out.mouthOpen, micro.mouthOpen)

  // 4. 反射层（最高优先级，按 weight 混合）
  if (reflex && reflex.weight > 0 && reflex.patch) {
    const w = Math.max(0, Math.min(1, reflex.weight))
    for (const [key, val] of Object.entries(reflex.patch)) {
      if (key in out) out[key] = out[key] + (val - out[key]) * w
    }
  }

  out.eyeOpenL = Math.max(0.03, Math.min(1.25, out.eyeOpenL))
  out.eyeOpenR = Math.max(0.03, Math.min(1.25, out.eyeOpenR))
  out.pupilX = Math.max(-1, Math.min(1, out.pupilX))
  out.pupilY = Math.max(-1, Math.min(1, out.pupilY))
  out.blush = Math.max(0, Math.min(1, out.blush))
  out.sparkle = Math.max(0, Math.min(1, out.sparkle))
  out.sweat = Math.max(0, Math.min(1, out.sweat))
  out.zzz = Math.max(0, Math.min(1, out.zzz))
  out.anger = Math.max(0, Math.min(1, out.anger))
  out.tear = Math.max(0, Math.min(1, out.tear))
  return out
}

export class SpringBank {
  constructor(initial = BASE_PARAMS, stiffness = 140, damping = 22) {
    this.values = { ...initial }
    this.vel = Object.fromEntries(KEYS.map(k => [k, 0]))
    this.stiffness = stiffness
    this.damping = damping
  }

  step(targets, dtSeconds) {
    const dt = Math.min(0.05, Math.max(0.001, dtSeconds))
    for (const key of KEYS) {
      const target = targets[key] ?? BASE_PARAMS[key]
      const x = this.values[key]
      const v = this.vel[key]
      // 眨眼和嘴型需要更快响应
      const k = (key === 'eyeOpenL' || key === 'eyeOpenR' || key === 'mouthOpen') ? 320 : this.stiffness
      const c = (key === 'eyeOpenL' || key === 'eyeOpenR' || key === 'mouthOpen') ? 32 : this.damping
      const acc = (target - x) * k - v * c
      const nextV = v + acc * dt
      this.vel[key] = nextV
      this.values[key] = x + nextV * dt
    }
    return this.values
  }
}

export class FaceController {
  constructor(svg, { reducedMotion = false } = {}) {
    this.svg = svg
    this.reducedMotion = reducedMotion
    this.spring = new SpringBank()
    this.state = 'idle'
    this.tracking = false
    this.gaze = null
    this.mouth = 0
    this.mouthWidth = null
    this.getEmotions = () => ({})
    this.reflex = null
    this.gesture = null
    this.talkingEmotion = null
    this.sleepMode = 'awake'
    this.saccade = { x: 0, y: 0, until: 0 }
    this.blinkUntil = 0
    this.nextBlinkAt = 0
    this.lastTime = 0
    this.raf = 0
    this.els = svg ? {
      head: svg.querySelector('.head'),
      eyeL: svg.querySelector('.eye-l'),
      eyeR: svg.querySelector('.eye-r'),
      laughL: svg.querySelector('.laugh-l'),
      laughR: svg.querySelector('.laugh-r'),
      browL: svg.querySelector('.brow-l'),
      browR: svg.querySelector('.brow-r'),
      looks: svg.querySelectorAll('.look'),
      pupils: svg.querySelectorAll('.pupil'),
      blush: svg.querySelectorAll('.blush'),
      smile: svg.querySelector('.smile'),
      mouth: svg.querySelector('.mouth'),
      sparkle: svg.querySelector('.fx-sparkle'),
      sweat: svg.querySelector('.fx-sweat'),
      zzz: svg.querySelector('.fx-zzz'),
      anger: svg.querySelector('.fx-anger'),
      tear: svg.querySelector('.fx-tear')
    } : null
  }

  setState(state) {
    const prev = this.state
    this.state = state
    // 开口瞬间先轻移视线再看回，像真人组织语言
    if (prev === 'think' && state === 'talk') {
      this.triggerGesture('look_away', 350)
    }
  }

  setGaze(target, tracking = false) {
    this.gaze = target
    this.tracking = tracking
  }

  setMouth(level, width = null) {
    this.mouth = level
    this.mouthWidth = level > 0.05 && typeof width === 'number' ? width : null
  }

  setTalkingEmotion(emotion) {
    this.talkingEmotion = emotion && EMOTION_PRESETS[emotion] ? emotion : null
  }

  triggerBlink(now = performance.now()) {
    this.blinkUntil = now + 150
  }

  triggerGesture(type, duration = 700, now = performance.now()) {
    if (!type || type === 'none') return
    const ms = type === 'yawn' ? Math.max(duration, 1800) : duration
    this.gesture = { type, start: now, end: now + ms }
  }

  setSleepMode(mode, now = performance.now()) {
    const prev = this.sleepMode
    this.sleepMode = mode || 'awake'
    if (prev === 'nap' && this.sleepMode === 'awake') {
      // 从打盹惊醒：微微睁大眼并快速眨眼
      this.setReflex({ eyeOpenL: 1.15, eyeOpenR: 1.15, headY: -8, zzz: 0 }, 700, now)
      this.triggerBlink(now + 220)
    }
  }

  setReflex(patch, duration = 1200, now = performance.now()) {
    this.reflex = { patch, start: now, end: now + duration }
  }

  _micro(now, emotions) {
    if (this.reducedMotion) return {}
    const t = now / 1000
    const breathSpeed = this.sleepMode === 'nap' ? 0.75 : 1.45
    const breathAmp = this.sleepMode === 'nap' ? 7 : 4.5
    const micro = {
      headY: Math.sin(t * breathSpeed) * breathAmp,
      headTilt: Math.sin(t * 0.55) * 0.8
    }
    if (this.sleepMode === 'nap') {
      micro.blinkL = 0.08
      micro.blinkR = 0.08
      return micro
    }

    // 自适应眨眼（紧张更快，困倦更慢）
    if (!this.nextBlinkAt) this.nextBlinkAt = now + 2600
    if (now >= this.nextBlinkAt) {
      this.blinkUntil = now + 155
      const sleepy = emotions.sleepy || 0
      const anxious = (emotions.worry || 0) + (emotions.surprise || 0)
      const interval = Math.max(1500, 3400 + sleepy * 1800 - anxious * 1200)
      this.nextBlinkAt = now + interval * (0.65 + Math.random() * 0.7)
    }
    if (now < this.blinkUntil) {
      const p = (this.blinkUntil - now) / 155
      const close = Math.sin(p * Math.PI)
      micro.blinkL = 1 - close * 0.94
      micro.blinkR = 1 - close * 0.94
    }

    // 空闲且无人脸时的轻柔视线扫视
    if (this.state === 'idle' && !this.tracking) {
      if (now >= this.saccade.until) {
        const curious = emotions.curious || 0
        const range = 0.25 + curious * 0.35
        this.saccade = {
          x: (Math.random() * 2 - 1) * range,
          y: (Math.random() * 2 - 1) * (range * 0.6),
          until: now + 2200 + Math.random() * 3200
        }
      }
      micro.pupilX = this.saccade.x
      micro.pupilY = this.saccade.y
    }

    // 说话时的重读挑眉与轻点头
    if (this.state === 'talk' && this.mouth > 0.68) {
      micro.browY = (micro.browY || 0) - 6
      micro.headY += 2.5
    }

    // 一次性动作（nod / tilt / wink / look_away / yawn）
    if (this.gesture) {
      if (now >= this.gesture.end) {
        this.gesture = null
      } else {
        const p = (now - this.gesture.start) / (this.gesture.end - this.gesture.start)
        const env = Math.sin(p * Math.PI)
        if (this.gesture.type === 'nod') micro.headY += env * 14
        else if (this.gesture.type === 'tilt') micro.headTilt += env * 12
        else if (this.gesture.type === 'shake') micro.headX += Math.sin(p * Math.PI * 3) * 16 * (1 - p * 0.4)
        else if (this.gesture.type === 'wink') micro.blinkR = 1 - env * 0.94
        else if (this.gesture.type === 'look_away') {
          micro.pupilX = (micro.pupilX || 0) + env * 0.55
          micro.pupilY = (micro.pupilY || 0) - env * 0.25
        } else if (this.gesture.type === 'yawn') {
          micro.blinkL = 1 - env * 0.72
          micro.blinkR = 1 - env * 0.72
          micro.headY -= env * 10
          micro.mouthOpen = env * 0.85
        }
      }
    }
    return micro
  }

  _reflexState(now) {
    if (!this.reflex) return null
    if (now >= this.reflex.end) {
      this.reflex = null
      return null
    }
    const p = (now - this.reflex.start) / (this.reflex.end - this.reflex.start)
    // 快速进入，后半段平滑淡出
    const weight = p < 0.15 ? p / 0.15 : p > 0.55 ? (1 - p) / 0.45 : 1
    return { patch: this.reflex.patch, weight }
  }

  render(values) {
    if (!this.els) return
    const v = values
    const { head, eyeL, eyeR, laughL, laughR, browL, browR, looks, pupils, blush, smile, mouth, sparkle, sweat, zzz, anger, tear } = this.els
    if (head) head.setAttribute('transform', `translate(${v.headX.toFixed(1)} ${v.headY.toFixed(1)}) rotate(${v.headTilt.toFixed(2)} 500 280)`)

    const laughing = v.eyeSmile > 0.68
    if (eyeL) {
      eyeL.style.display = laughing ? 'none' : 'block'
      eyeL.setAttribute('transform', `scale(1 ${v.eyeOpenL.toFixed(3)})`)
    }
    if (eyeR) {
      eyeR.style.display = laughing ? 'none' : 'block'
      eyeR.setAttribute('transform', `scale(1 ${v.eyeOpenR.toFixed(3)})`)
    }
    if (laughL) laughL.style.display = laughing ? 'block' : 'none'
    if (laughR) laughR.style.display = laughing ? 'block' : 'none'

    const bYL = v.browY + v.browYL
    const bYR = v.browY + v.browYR
    const bAL = v.browAngle + v.browAngleL
    const bAR = v.browAngle + v.browAngleR
    if (browL) browL.setAttribute('transform', `translate(0 ${bYL.toFixed(1)}) rotate(${(-bAL).toFixed(1)} 0 -130)`)
    if (browR) browR.setAttribute('transform', `translate(0 ${bYR.toFixed(1)}) rotate(${bAR.toFixed(1)} 0 -130)`)

    const gx = (v.pupilX * 38).toFixed(1)
    const gy = (v.pupilY * 22).toFixed(1)
    for (const el of looks) el.setAttribute('transform', `translate(${gx} ${gy})`)
    for (const el of pupils) el.setAttribute('transform', `scale(${v.pupilSize.toFixed(3)})`)
    for (const el of blush) el.setAttribute('opacity', v.blush.toFixed(2))

    const openMouth = this.state === 'talk' || v.mouthOpen > 0.18
    if (smile) {
      const hw = 32 * v.mouthWidth
      if (v.mouthCurve >= 0.35) {
        // 可爱动漫猫猫嘴/微翘小甜笑
        const dip = (v.mouthCurve * 22).toFixed(1)
        const mid = (hw * 0.52).toFixed(1)
        smile.setAttribute('d', `M${(-hw).toFixed(1)} -2 Q${(-mid)} ${dip} 0 1 Q${mid} ${dip} ${hw.toFixed(1)} -2`)
      } else {
        const cy = (v.mouthCurve * 28).toFixed(1)
        smile.setAttribute('d', `M${(-hw).toFixed(1)} 0 Q0 ${cy} ${hw.toFixed(1)} 0`)
      }
      smile.style.display = openMouth ? 'none' : 'block'
    }
    if (mouth) {
      mouth.style.display = openMouth ? 'block' : 'none'
      const sy = Math.max(0.22, v.mouthOpen).toFixed(3)
      mouth.setAttribute('transform', `scale(${(v.mouthWidth * 0.92).toFixed(2)} ${sy})`)
    }
    if (sparkle) sparkle.setAttribute('opacity', v.sparkle.toFixed(2))
    if (sweat) sweat.setAttribute('opacity', v.sweat.toFixed(2))
    if (zzz) zzz.setAttribute('opacity', v.zzz.toFixed(2))
    if (anger) anger.setAttribute('opacity', v.anger.toFixed(2))
    if (tear) tear.setAttribute('opacity', v.tear.toFixed(2))
  }

  tick = (now) => {
    const dt = this.lastTime ? (now - this.lastTime) / 1000 : 1 / 60
    this.lastTime = now
    if (!document.hidden) {
      const emotions = { ...(this.getEmotions(Date.now()) || {}) }
      // 多模态强同步：说话时确保当前语音情绪在面部清晰呈现
      if (this.state === 'talk' && this.talkingEmotion) {
        emotions[this.talkingEmotion] = Math.max(emotions[this.talkingEmotion] || 0, 0.82)
      }
      if (this.sleepMode === 'nap') emotions.sleepy = Math.max(emotions.sleepy || 0, 0.95)
      else if (this.sleepMode === 'drowsy') emotions.sleepy = Math.max(emotions.sleepy || 0, 0.55)
      const target = composeFace({
        emotions,
        state: this.state,
        tracking: this.tracking,
        gaze: this.gaze,
        mouth: this.mouth,
        mouthWidth: this.mouthWidth,
        micro: this._micro(now, emotions),
        reflex: this._reflexState(now)
      })
      const current = this.reducedMotion ? target : this.spring.step(target, dt)
      this.render(current)
    }
    this.raf = requestAnimationFrame(this.tick)
  }

  start() {
    if (!this.raf && typeof requestAnimationFrame === 'function') {
      this.lastTime = performance.now()
      this.raf = requestAnimationFrame(this.tick)
    }
  }

  stop() {
    if (this.raf) {
      cancelAnimationFrame(this.raf)
      this.raf = 0
    }
  }
}
