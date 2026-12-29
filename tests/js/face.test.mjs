import test from 'node:test'
import assert from 'node:assert/strict'
import { BASE_PARAMS, EMOTION_PRESETS, SpringBank, blendEmotions, composeFace } from '../../web/face.mjs'

test('10 种离散情绪各自产生可辨认的特征参数，混合情绪平滑折中', () => {
  assert.equal(Object.keys(EMOTION_PRESETS).length, 10)
  const angry = blendEmotions({ angry: 0.8 })
  assert.ok(angry.anger > 0.7 && angry.browAngle < -15 && angry.browY > 20)
  const shy = blendEmotions({ shy: 0.9 })
  const surprise = blendEmotions({ surprise: 0.9 })
  const sleepy = blendEmotions({ sleepy: 0.9 })
  const pout = blendEmotions({ pout: 0.9 })

  assert.ok(shy.blush > 0.7)
  assert.ok(surprise.eyeOpenL > 1.1 && surprise.pupilSize < 0.85)
  assert.ok(sleepy.eyeOpenL < 0.5 && sleepy.zzz > 0.5)
  assert.ok(pout.mouthWidth < 0.7 && pout.browAngle < -5)

  const mixed = blendEmotions({ shy: 0.6, joy: 0.3 })
  assert.ok(mixed.blush > BASE_PARAMS.blush)
  assert.ok(mixed.mouthCurve > BASE_PARAMS.mouthCurve)
})

test('四层叠加顺序：反射层覆盖情绪层与微行为层，思考态视线上飘', () => {
  const thinking = composeFace({ state: 'think', tracking: false })
  assert.ok(thinking.pupilX > 0.5 && thinking.pupilY < -0.4)

  const blinking = composeFace({ emotions: { joy: 0.8 }, micro: { blinkL: 0.05, blinkR: 0.05 } })
  assert.ok(blinking.eyeOpenL < 0.1 && blinking.eyeOpenR < 0.1)

  const startled = composeFace({
    emotions: { sleepy: 0.9 },
    reflex: { weight: 1, patch: { eyeOpenL: 1.2, eyeOpenR: 1.2, pupilSize: 0.72, sweat: 0.9 } }
  })
  assert.ok(startled.eyeOpenL > 1.15)
  assert.ok(startled.pupilSize < 0.75)
  assert.ok(startled.sweat > 0.85)
})

test('临界阻尼弹簧平滑收敛到目标值且不发散', () => {
  const bank = new SpringBank()
  const target = { ...BASE_PARAMS, blush: 0.9, headTilt: 10, eyeOpenL: 0.4 }
  for (let i = 0; i < 60; i++) bank.step(target, 1 / 60)
  assert.ok(Math.abs(bank.values.blush - 0.9) < 0.02)
  assert.ok(Math.abs(bank.values.headTilt - 10) < 0.3)
  assert.ok(Math.abs(bank.values.eyeOpenL - 0.4) < 0.01)
})

test('说话态支持频谱口型宽窄参数（区分圆唇哦与扁唇咿）', () => {
  const oShape = composeFace({ state: 'talk', mouth: 0.7, mouthWidth: 0.62 })
  const iShape = composeFace({ state: 'talk', mouth: 0.5, mouthWidth: 1.2 })
  assert.ok(oShape.mouthWidth < 0.7)
  assert.ok(iShape.mouthWidth > 1.15)
})
