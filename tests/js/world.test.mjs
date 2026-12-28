import test from 'node:test'
import assert from 'node:assert/strict'
import { WorldState, frameDiff, shouldSendKeyframe } from '../../web/world.mjs'

test('帧差检测与关键帧限流：变化时 5 秒节流，无变化 60 秒心跳', () => {
  const a = new Uint8Array([10, 20, 30, 40])
  const b = new Uint8Array([10, 20, 30, 40])
  const c = new Uint8Array([200, 210, 220, 230])
  assert.equal(frameDiff(a, b), 0)
  assert.ok(frameDiff(a, c) > 0.5)

  assert.equal(shouldSendKeyframe({ changed: true, lastSentAt: 0, now: 3000 }), false)
  assert.equal(shouldSendKeyframe({ changed: true, lastSentAt: 0, now: 5100 }), true)
  assert.equal(shouldSendKeyframe({ changed: false, lastSentAt: 0, now: 30000 }), false)
  assert.equal(shouldSendKeyframe({ changed: false, lastSentAt: 0, now: 61000 }), true)
})

test('WorldState 正确识别用户在忙（看手机/打字）并导出精简上下文', () => {
  const ws = new WorldState()
  assert.equal(ws.userBusy, false)
  ws.update({ present: true, people: 1, user: { activity: '在电脑前专心敲代码', attention: 'screen' } }, '摘要')
  assert.equal(ws.userBusy, true)
  ws.update({ present: true, people: 1, user: { activity: '放松聊天', attention: 'phone' } }, '摘要')
  assert.equal(ws.userBusy, true)
  ws.update({ present: true, people: 1, user: { activity: '在和屏幕聊天', attention: 'screen' } }, '摘要')
  assert.equal(ws.userBusy, false)
  assert.equal(ws.toContext().user_busy, false)
  ws.clear()
  assert.equal(ws.toContext(), null)
})
