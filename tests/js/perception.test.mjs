import test from 'node:test'
import assert from 'node:assert/strict'
import { NaturalGaze, extractFaceSignals } from '../../web/perception.mjs'

function makeLandmarks(cx = 0.4, cy = 0.5, span = 0.2, noseOffset = 0) {
  const arr = Array.from({ length: 400 }, () => ({ x: cx, y: cy }))
  arr[33] = { x: cx - span * 0.6, y: cy }
  arr[133] = { x: cx - span * 0.4, y: cy }
  arr[362] = { x: cx + span * 0.4, y: cy }
  arr[263] = { x: cx + span * 0.6, y: cy }
  arr[1] = { x: cx + noseOffset, y: cy + 0.05 }
  return arr
}

test('extractFaceSignals 正确镜像视线坐标并提取微笑/皱眉与朝向', () => {
  const lm = makeLandmarks(0.3, 0.4, 0.2, 0.01)
  const bs = [
    { categoryName: 'mouthSmileLeft', score: 0.7 },
    { categoryName: 'mouthSmileRight', score: 0.8 },
    { categoryName: 'browDownLeft', score: 0.2 },
    { categoryName: 'browDownRight', score: 0.1 }
  ]
  const sig = extractFaceSignals(lm, bs)
  assert.ok(Math.abs(sig.gaze[0] - 0.7) < 0.001)
  assert.ok(Math.abs(sig.gaze[1] - 0.4) < 0.001)
  assert.equal(sig.lookingAtScreen, true)
  assert.equal(sig.smile, 0.75)
  assert.equal(sig.frown, 0.15)
  assert.ok(sig.faceSize > 0.19 && sig.faceSize < 0.21)

  const turned = extractFaceSignals(makeLandmarks(0.5, 0.5, 0.2, 0.12), [])
  assert.equal(turned.lookingAtScreen, false)
})

test('NaturalGaze 持续对视超时后短暂移开再恢复', () => {
  const ng = new NaturalGaze()
  const base = [0.5, 0.5]
  assert.deepEqual(ng.apply(base, true, 0), base)
  assert.deepEqual(ng.apply(base, true, 3000), base)
  // 超过 4200ms 触发移开
  const averted = ng.apply(base, true, 4300)
  assert.notDeepEqual(averted, base)
  // 1200ms 后恢复对视
  assert.deepEqual(ng.apply(base, true, 5600), base)
})
