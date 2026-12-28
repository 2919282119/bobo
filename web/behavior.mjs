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

  // 反射层仲裁：<150ms 即时反应 + 情绪余波 + TTS 暂停/不打断策略。
  handleReflex(event, { faceUI, agent, pauseSpeech, traits, speaking = false } = {}) {
    if (!event) return false
    const now = event.time || Date.now()
    switch (event.type) {
      case 'loud_sound':
        faceUI?.setReflex({
          eyeOpenL: 1.22, eyeOpenR: 1.22, pupilSize: 0.72,
          browY: -26, mouthOpen: 0.55, mouthWidth: 0.6, sweat: 0.9, headY: -12
        }, 1400)
        agent?.dispatch('emotion', { type: 'surprise', intensity: 0.75 }, now)
        if (speaking) pauseSpeech?.(500)
        return true
      case 'pet':
        faceUI?.setReflex({
          eyeSmile: 0.92, blush: 0.95, mouthCurve: 0.95, headTilt: -6
        }, 1300)
        agent?.dispatch('emotion', { type: 'shy', intensity: 0.6 }, now)
        agent?.dispatch('emotion', { type: 'joy', intensity: 0.5 }, now)
        return true
      case 'pet_shy':
        faceUI?.setReflex({
          eyeOpenL: 0.78, eyeOpenR: 0.78, pupilX: -0.5, pupilY: 0.45,
          blush: 1, mouthCurve: 0.4, headX: -26, headTilt: -10
        }, 1600)
        agent?.dispatch('emotion', { type: 'shy', intensity: 0.9 }, now)
        return true
      case 'poke': {
        const playful = (traits?.playfulness ?? 0.65) >= 0.55
        if (playful) {
          faceUI?.setReflex({
            eyeOpenL: 1.12, eyeOpenR: 0.15, browY: -12, mouthWidth: 0.55,
            mouthCurve: -0.35, blush: 0.65, headTilt: 8
          }, 1100)
          agent?.dispatch('emotion', { type: 'pout', intensity: 0.55 }, now)
        } else {
          faceUI?.setReflex({
            eyeOpenL: 1.16, eyeOpenR: 1.16, pupilSize: 0.82,
            blush: 0.75, browY: -16, headY: -6
          }, 1000)
          agent?.dispatch('emotion', { type: 'surprise', intensity: 0.5 }, now)
          agent?.dispatch('emotion', { type: 'shy', intensity: 0.45 }, now)
        }
        return true
      }
      case 'approach':
        faceUI?.setReflex({
          eyeOpenL: 1.14, eyeOpenR: 1.14, pupilSize: 0.85, headY: -8, blush: 0.45
        }, 900)
        faceUI?.triggerBlink()
        agent?.dispatch('emotion', { type: 'surprise', intensity: 0.4 }, now)
        return true
      default:
        return false
    }
  }

  // 行为原语执行器：消费大模型决策的 actions[] 列表。
  executeActions(actions, { faceUI, agent, mind, say, observeClosely, now = Date.now() } = {}) {
    const executed = []
    if (!Array.isArray(actions)) return executed
    for (const action of actions) {
      if (!action || typeof action.tool !== 'string') continue
      switch (action.tool) {
        case 'speak':
          if (action.text) {
            mind?.markSpoke(now)
            say?.({
              text: action.text,
              face: action.emotion || 'smile',
              speech: { emotion: action.emotion || 'smile', instruction: action.instruction || '' }
            }, 'prompt')
            executed.push('speak')
          }
          break
        case 'express':
          agent?.dispatch('emotion', { type: action.emotion || 'calm', intensity: action.intensity ?? 0.5 }, now)
          executed.push('express')
          break
        case 'gesture':
          faceUI?.triggerGesture(action.type)
          executed.push('gesture')
          break
        case 'gaze': {
          const map = { user: [0.5, 0.5], away: [0.85, 0.35], up: [0.65, 0.15], down: [0.45, 0.85] }
          faceUI?.setGaze(map[action.target] || [0.5, 0.5], false)
          executed.push('gaze')
          break
        }
        case 'observe_closely':
          observeClosely?.(action.reason || '')
          executed.push('observe_closely')
          break
        case 'remember_followup':
          mind?.addFollowUp(action.topic, action.due_hours ?? 24, now)
          executed.push('remember_followup')
          break
        case 'rest':
          if (mind) mind.sleepMode = action.mode === 'nap' ? 'nap' : 'drowsy'
          faceUI?.setSleepMode(action.mode === 'nap' ? 'nap' : 'drowsy')
          executed.push('rest')
          break
        case 'stay_silent':
          executed.push('stay_silent')
          break
      }
    }
    return executed
  }
}
