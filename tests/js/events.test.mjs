import test from 'node:test'
import assert from 'node:assert/strict'
import { EventBus, EventDetector } from '../../web/events.mjs'
import { Behavior } from '../../web/behavior.mjs'
import { Agent } from '../../web/agent.mjs'

test('巨响检测在 20 dB 突跃时触发并带冷却', () => {
  const bus = new EventBus()
  const det = new EventDetector(bus)
  const seen = []
  bus.on('loud_sound', e => seen.push(e))

  for (let t = 0; t < 500; t += 50) det.feedAudioRms(0.015, t)
  assert.equal(seen.length, 0)
  // 拍手巨响
  det.feedAudioRms(0.45, 550)
  assert.equal(seen.length, 1)
  // 冷却期内不重复触发
  det.feedAudioRms(0.5, 1000)
  assert.equal(seen.length, 1)
  // 冷却后安静再响再次触发
  for (let t = 1500; t < 3500; t += 100) det.feedAudioRms(0.015, t)
  det.feedAudioRms(0.5, 3600)
  assert.equal(seen.length, 2)
})

test('头顶抚摸触发 pet，连续抚摸触发 pet_shy', () => {
  const bus = new EventBus()
  const det = new EventDetector(bus)
  const types = []
  bus.on('*', e => types.push(e.type))

  // 非头顶区域不触发
  det.feedPointerMove(0.5, 0.7, 0)
  det.feedPointerMove(0.7, 0.7, 100)
  assert.deepEqual(types, [])

  // 连续三次头顶来回抚摸
  const stroke = (t0) => {
    det.feedPointerMove(0.35, 0.2, t0)
    det.feedPointerMove(0.55, 0.2, t0 + 50)
  }
  stroke(1000)
  stroke(2300)
  stroke(3600)
  assert.deepEqual(types, ['pet', 'pet', 'pet_shy'])
})

test('时间窗口聚合：持续皱眉、揉眼三次、在场防抖与突然凑近', () => {
  const bus = new EventBus()
  const det = new EventDetector(bus)
  const types = []
  bus.on('*', e => types.push(e.type))

  det.feedFrown(true, 0)
  det.feedFrown(true, 4000)
  assert.deepEqual(types, [])
  det.feedFrown(true, 5100)
  assert.deepEqual(types, ['prolonged_frown'])

  det.feedEyeRub(10000)
  det.feedEyeRub(20000)
  assert.equal(types.length, 1)
  det.feedEyeRub(30000)
  assert.equal(types.at(-1), 'frequent_eye_rub')

  // 在场防抖 + 突然凑近
  det.feedPresence(true, 0.2, 40000)
  det.feedPresence(true, 0.2, 42100) // 首次确立在场不发 arrived
  det.feedPresence(true, 0.35, 43000) // 突然放大 > 35%
  assert.equal(types.at(-1), 'approach')

  det.feedPresence(false, null, 45000)
  det.feedPresence(false, null, 47100)
  assert.equal(types.at(-1), 'user_left')
  det.feedPresence(true, 0.2, 50000)
  det.feedPresence(true, 0.2, 52100)
  assert.equal(types.at(-1), 'user_arrived')
})

test('反射仲裁：说话时巨响暂停 TTS，抚摸不打断且注入害羞与开心余波', () => {
  const behavior = new Behavior()
  const agent = new Agent()
  const reflexes = []
  let pausedMs = 0
  const faceUI = { setReflex: (patch, ms) => reflexes.push({ patch, ms }), triggerBlink: () => {} }
  const pauseSpeech = ms => { pausedMs = ms }

  behavior.handleReflex({ type: 'loud_sound', time: 1000 }, { faceUI, agent, pauseSpeech, speaking: true })
  assert.equal(pausedMs, 500)
  assert.ok(reflexes[0].patch.eyeOpenL > 1.15)
  assert.ok(agent.currentEmotions(1000).surprise > 0.7)

  pausedMs = 0
  behavior.handleReflex({ type: 'pet', time: 2000 }, { faceUI, agent, pauseSpeech, speaking: true })
  assert.equal(pausedMs, 0)
  assert.ok(reflexes[1].patch.blush > 0.9)
  assert.ok(agent.currentEmotions(2000).shy > 0.5)
  assert.ok(agent.currentEmotions(2000).joy > 0.4)

  behavior.handleReflex({ type: 'poke', time: 3000 }, { faceUI, agent, traits: { playfulness: 0.8 } })
  assert.ok(agent.currentEmotions(3000).pout > 0.5)
})
