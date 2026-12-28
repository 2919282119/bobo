import test from 'node:test'
import assert from 'node:assert/strict'
import { Mind } from '../../web/mind.mjs'
import { Behavior } from '../../web/behavior.mjs'
import { Agent } from '../../web/agent.mjs'

test('四维驱力按真实时间差演化，互动后社交欲下降并唤醒打盹', () => {
  const start = new Date(2026, 11, 28, 1, 30, 0).getTime() // 深夜 01:30
  const mind = new Mind(null, { extraversion: 0.8 }, start)
  const beforeEnergy = mind.drives.energy
  const beforeSocial = mind.drives.social

  mind.tick({ present: true, userMood: { v: -0.5, a: 0.2 }, now: start + 20 * 60000 })
  assert.ok(mind.drives.social > beforeSocial)
  assert.ok(mind.drives.energy < beforeEnergy)
  assert.ok(mind.drives.concern > 0.2)

  // 深夜无人超过 10 分钟进入打盹
  const act = mind.localIdleBehavior({ present: false, busy: false, now: start + 20 * 60000 })
  assert.deepEqual(act, { tool: 'rest', mode: 'nap' })
  assert.equal(mind.sleepMode, 'nap')

  // 用户互动唤醒
  assert.equal(mind.onUserInteraction(start + 21 * 60000), true)
  assert.equal(mind.sleepMode, 'awake')
})

test('惦记清单到期触发、去重与标记已问', () => {
  const t0 = 1_000_000
  const mind = new Mind(null, null, t0)
  mind.addFollowUp('明天面试', 12, t0)
  mind.addFollowUp('明天面试', 12, t0 + 1000) // 去重
  assert.equal(mind.followUps.length, 1)
  assert.equal(mind.dueFollowUps(t0 + 6 * 3600000).length, 0)
  const due = mind.dueFollowUps(t0 + 13 * 3600000)
  assert.equal(due.length, 1)
  assert.equal(due[0].topic, '明天面试')
  mind.markFollowUpAsked(due[0].id)
  assert.equal(mind.dueFollowUps(t0 + 14 * 3600000).length, 0)
})

test('思考循环严格受每小时 12 次预算和 3 分钟开口冷却限制', () => {
  const t0 = 2_000_000
  const mind = new Mind(null, null, t0)
  const ev = { type: 'prolonged_frown' }
  assert.equal(mind.shouldThink(ev, { busy: true, now: t0 }), false)
  assert.equal(mind.shouldThink(ev, { quiet: true, now: t0 }), false)
  assert.equal(mind.shouldThink(ev, { now: t0 }), true)

  mind.markSpoke(t0)
  assert.equal(mind.shouldThink(ev, { now: t0 + 60000 }), false)
  assert.equal(mind.shouldThink(ev, { now: t0 + 200000 }), true)

  // 12 次后达到每小时上限
  for (let i = 0; i < 12; i++) mind.markThoughtRequested(t0 + 200000 + i * 1000)
  assert.equal(mind.shouldThink(ev, { now: t0 + 300000 }), false)
  assert.equal(mind.shouldThink(ev, { now: t0 + 4_000_000 }), true)
})

test('行为原语执行器依次执行 express / gesture / speak / observe_closely / rest / remember_followup', () => {
  const behavior = new Behavior()
  const agent = new Agent()
  const mind = new Mind(null, null, 0)
  const calls = []
  const faceUI = {
    triggerGesture: g => calls.push('gesture:' + g),
    setGaze: () => calls.push('gaze'),
    setSleepMode: m => calls.push('sleep:' + m)
  }
  const say = (action, kind) => calls.push(`say:${kind}:${action.text}`)
  const observeClosely = r => calls.push('observe:' + r)

  const ran = behavior.executeActions([
    { tool: 'express', emotion: 'worry', intensity: 0.6 },
    { tool: 'gesture', type: 'tilt' },
    { tool: 'observe_closely', reason: '看清拿了什么' },
    { tool: 'remember_followup', topic: '周三答辩', due_hours: 48 },
    { tool: 'speak', text: '卡壳了吗？歇两分钟吧。', emotion: 'gentle' }
  ], { faceUI, agent, mind, say, observeClosely, now: 5000 })

  assert.deepEqual(ran, ['express', 'gesture', 'observe_closely', 'remember_followup', 'speak'])
  assert.ok(agent.currentEmotions(5000).worry >= 0.5)
  assert.equal(mind.followUps[0].topic, '周三答辩')
  assert.ok(calls.includes('gesture:tilt'))
  assert.ok(calls.includes('observe:看清拿了什么'))
  assert.ok(calls.includes('say:prompt:卡壳了吗？歇两分钟吧。'))
})
