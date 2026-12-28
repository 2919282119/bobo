import test from 'node:test'
import assert from 'node:assert/strict'
import { Agent, currentMood, integrate } from '../../web/agent.mjs'

const stress = { estimated_emotion: '焦虑', uncertainty: 'low' }
const joy = { estimated_emotion: '开心', uncertainty: 'low' }

test('压力下用户更激动，Bobo 更平静，两者逐渐回落', () => {
  const state = integrate(null, stress, '', 0)
  assert.ok(state.user.v < 0 && state.user.a > 0)
  assert.ok(state.bobo.a < currentMood(null).bobo.a)
  const later = currentMood(state, 900000)
  assert.equal(later.user.v, state.user.v / 2)
  assert.ok(later.bobo.a > state.bobo.a)
  const tomorrow = currentMood(state, 86400000)
  assert.ok(Math.abs(tomorrow.user.v) < .001 && Math.abs(tomorrow.user.a) < .001)
  assert.deepEqual(tomorrow.bobo, currentMood(null).bobo)
})

test('冲突和不确定性降低权重，未知线索仅产生自然衰减', () => {
  const strong = integrate(null, joy, '', 0)
  for (const flag of [{ modal_conflict: true }, { uncertainty: 'high' }]) {
    assert.ok(integrate(null, { ...joy, ...flag }, '', 0).user.v < strong.user.v)
  }
  assert.deepEqual(integrate(strong, {}, '难过', 0), strong)
  assert.ok(integrate(null, { local: true }, '不开心', 0).user.v < 0)
})

const enabled = { enabled: true }
const turn = { ...enabled, text: '压力好大', result: stress }

test('只有完成对话后才主动关心，发言时让路，冷却期内不追问', () => {
  const agent = new Agent()
  assert.equal(agent.dispatch('idle', enabled, 100000), undefined)
  assert.equal(agent.dispatch('answer', turn, 100000).face, 'gentle')
  agent.dispatch('activity', {}, 150000)
  assert.equal(agent.dispatch('idle', enabled, 209999), undefined)
  assert.equal(agent.dispatch('idle', { ...enabled, busy: true }, 210000), undefined)
  assert.equal(agent.dispatch('idle', enabled, 212000).face, 'calm')
  assert.equal(agent.dispatch('idle', enabled, 300000), undefined)
  agent.dispatch('answer', turn, 310000)
  assert.equal(agent.dispatch('idle', enabled, 380000), undefined)
})

test('用户请求安静、主动关闭、插话或清空时取消关心', () => {
  for (const action of ['quiet', 'disable', 'interrupt', 'clear']) {
    const agent = new Agent()
    agent.dispatch('answer', action === 'quiet' ? { ...turn, text: '想安静一下' } : turn, 0)
    if (action === 'disable') agent.dispatch('idle', { enabled: false }, 60000)
    else agent.dispatch(action, {}, 100)
    assert.equal(agent.dispatch('idle', enabled, 62000), undefined)
    if (action === 'clear') assert.deepEqual(agent.mood, currentMood(null, 100))
  }
})

test('明确要求不打扰时，朗读结束也不能重新安排问候', () => {
  for (const text of ['别再打扰我', '让我一个人待会', '不要回复', '不要再问了', '不用再主动关心我']) {
    const agent = new Agent()
    agent.dispatch('answer', { ...turn, text }, 0)
    agent.dispatch('activity', {}, 65000)
    assert.equal(agent.dispatch('idle', enabled, 125000), undefined, text)
  }
})

test('朗读超过原问候时间，结束后仍留出完整等待时间', () => {
  const agent = new Agent()
  agent.dispatch('answer', turn, 0)
  assert.equal(agent.dispatch('idle', { ...enabled, busy: true }, 64000), undefined)
  agent.dispatch('activity', {}, 65000)
  assert.equal(agent.dispatch('idle', enabled, 124999), undefined)
  assert.equal(agent.dispatch('idle', enabled, 125000).face, 'calm')
})

test('不同情绪引导不同的主动话题，过期事件不会补发', () => {
  const agent = new Agent()
  agent.dispatch('answer', { ...turn, result: joy }, 0)
  assert.equal(agent.dispatch('idle', enabled, 60000).face, 'joy')
  agent.dispatch('answer', turn, 500000)
  assert.equal(agent.dispatch('idle', enabled, 700000), undefined)
  agent.dispatch('answer', turn, 800000)
  agent.dispatch('activity', {}, 930000)
  assert.equal(agent.dispatch('idle', enabled, 990000), undefined)
})

test('低落不等于用户反感，明确负反馈暂停本轮问候并放慢后续节奏', () => {
  const agent = new Agent()
  agent.dispatch('answer', turn, 0)
  assert.deepEqual(agent.feedback, { last: 'neutral', score: 0 })
  const dislike = { ...turn, result: { feedback: 'negative' } }
  agent.dispatch('answer', dislike, 10000)
  assert.deepEqual(agent.feedback, { last: 'negative', score: -1 })
  assert.equal(agent.due, 0)
  agent.dispatch('answer', turn, 20000)
  assert.equal(agent.dispatch('idle', enabled, 139999), undefined)
  assert.match(agent.dispatch('idle', enabled, 140000).text, /不用急着回应/)
  agent.dispatch('answer', turn, 559999)
  assert.equal(agent.due, 0)
  agent.dispatch('answer', turn, 560000)
  assert.equal(agent.due, 680000)
  agent.dispatch('answer', { ...turn, result: { feedback: 'positive' } }, 600000)
  assert.equal(agent.due, 660000)
  assert.deepEqual(agent.feedback, { last: 'positive', score: 0 })
})

test('历史反馈分数有界，清空后恢复默认策略', () => {
  const agent = new Agent(null, { last: 'negative', score: -3 })
  agent.dispatch('answer', { ...turn, result: { feedback: 'negative' } })
  assert.equal(agent.feedback.score, -3)
  for (let i = 0; i < 7; i++) agent.dispatch('answer', { ...turn, result: { feedback: 'positive' } })
  assert.equal(agent.feedback.score, 3)
  agent.dispatch('clear')
  assert.deepEqual(agent.feedback, { last: 'neutral', score: 0 })
})

test('语音指令随情绪调整，保留匹配指令，舍弃冲突指令', () => {
  const agent = new Agent()
  const speech = { emotion: 'calm', instruction: '轻一些，留些停顿。' }
  const result = { ...stress, response: '我在听。', expression: 'smile', speech }
  assert.deepEqual(agent.dispatch('answer', { ...turn, result }, 0),
    { text: '我在听。', face: 'gentle', speech })
  const excited = { emotion: 'joy', instruction: '兴奋活泼' }
  assert.equal(agent.expression({ ...result, speech: excited }, 100).speech, undefined)
})

test('稳定的视觉线索仅在空闲时触发表情，不改变情绪估计', () => {
  const agent = new Agent()
  const before = structuredClone(agent.mood)
  for (const visual of ['可能在微笑', '可能在挥手']) {
    assert.equal(agent.dispatch('gesture', { visual }).face, 'joy')
    assert.equal(agent.dispatch('gesture', { visual, busy: true }), undefined)
  }
  assert.equal(agent.dispatch('gesture', { visual: '可能在低头' }).face, 'gentle')
  assert.equal(agent.dispatch('gesture', { visual: '' }), undefined)
  assert.deepEqual(agent.mood, before)
})

test('关系亲密度随互动缓慢变化、有边界且清空时重置', () => {
  const agent = new Agent()
  assert.equal(agent.relationship.stage, 'acquainted')
  assert.equal(agent.relationship.affection, 20)
  agent.dispatch('answer', { ...turn, result: { feedback: 'positive' } }, 1000)
  assert.equal(agent.relationship.affection, 21.5)
  agent.dispatch('answer', { ...turn, result: { feedback: 'negative' } }, 2000)
  assert.equal(agent.relationship.affection, 19.5)
  // 连续正向互动升到 familiar
  let t = 3000
  for (let i = 0; i < 12; i++, t += 1000) {
    agent.dispatch('answer', { ...turn, result: { feedback: 'positive' } }, t)
  }
  assert.equal(agent.relationship.stage, 'familiar')
  agent.dispatch('clear', {}, t + 1000)
  assert.equal(agent.relationship.affection, 20)
  assert.equal(agent.relationship.stage, 'acquainted')
})

test('离散情绪随时间指数衰减，高敏感人格放大波动，支持直接注入余波', () => {
  const agent = new Agent(null, null, null, { neuroticism: 0.9 })
  const action = agent.dispatch('answer', {
    ...turn,
    result: {
      response: '才没有脸红呢。',
      expression: 'smile',
      bobo_emotion: { type: 'shy', intensity: 0.7, reason: '被夸了' },
      gesture: 'tilt'
    }
  }, 0)
  assert.equal(action.emotion.type, 'shy')
  assert.equal(action.gesture, 'tilt')
  const t0 = agent.currentEmotions(0)
  assert.ok(t0.shy > 0.7)
  const t45 = agent.currentEmotions(45000)
  assert.ok(Math.abs(t45.shy - t0.shy / 2) < 0.01)

  agent.dispatch('emotion', { type: 'surprise', intensity: 0.8 }, 50000)
  assert.ok(agent.currentEmotions(50000).surprise > 0.7)
  assert.equal(agent.currentEmotions(300000).surprise, undefined)
})
