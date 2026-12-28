import test from 'node:test'
import assert from 'node:assert/strict'
import { Behavior } from '../../web/behavior.mjs'

test('慢系统未返回时仍能回应动作，问候不能覆盖即时表情', () => {
  const behavior = new Behavior()
  const stage = { dataset: { face: 'calm' } }
  const request = behavior.beginPrompt()
  behavior.gesture(stage, 'joy')
  assert.equal(stage.dataset.face, 'joy')
  assert.equal(behavior.acceptPrompt(request, false, true), false)
  behavior.stopGesture()
  assert.equal(stage.dataset.face, 'calm')
})

test('打断作废旧意图，迟到结果不影响下一次问候，执行前复查忙碌和开关', () => {
  const behavior = new Behavior()
  const old = behavior.beginPrompt()
  behavior.cancel()
  assert.ok(old.signal.aborted)
  const next = behavior.beginPrompt()
  assert.equal(behavior.acceptPrompt(old, false, true), false)
  assert.equal(behavior.acceptPrompt(next, false, true), true)
  assert.equal(behavior.acceptPrompt(next, false, true), false)
  assert.equal(behavior.acceptPrompt(behavior.beginPrompt(), true, true), false)
  assert.equal(behavior.acceptPrompt(behavior.beginPrompt(), false, false), false)
})
