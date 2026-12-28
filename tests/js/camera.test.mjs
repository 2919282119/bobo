import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { camera, isVisualQuestion } from '../../web/camera.js'

const turn = new AbortController().signal

function setup(t, detect, permission, inspect) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 100000 })
  const track = { stop: t.mock.fn() }
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] }
  const video = { readyState: 2, srcObject: null, videoWidth: 1920, videoHeight: 1080 }
  const sizes = [], questions = []
  const document = new EventTarget()
  document.createElement = () => ({
    getContext: () => ({ drawImage(_, x, y, w, h) { sizes.push([w, h]) } }),
    toDataURL: () => 'data:image/jpeg;base64,c3ludGhldGlj',
    toBlob: callback => callback(new Blob(['synthetic']))
  })
  const gestures = [], frames = [], statuses = []
  const close = t.mock.fn()
  let releases = 0
  const mocks = {
    document,
    navigator: { mediaDevices: { getUserMedia: () => permission || stream } },
    async fetch(url, options) {
      if (url === '/api/see') {
        questions.push(options)
        const visual = await inspect()
        return { ok: true, json: async () => ({ visual }) }
      }
      assert.equal(url, '/api/look')
      if (options.method === 'DELETE') releases++
      if (!options.body?.size) return { ok: true }
      frames.push(options.signal)
      const visual = await detect()
      return { ok: true, json: async () => ({ visual }) }
    }
  }
  for (const [name, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else delete globalThis[name]
    })
  }
  const cam = camera(video, text => statuses.push(text), close, cue => gestures.push(cue))
  return {
    cam, track, video, stream, gestures, frames, statuses, close, sizes, questions,
    releases: () => releases,
    async tick(ms = 2000) {
      t.mock.timers.tick(ms)
      await setImmediate()
    },
    hide(hidden) {
      document.hidden = hidden
      document.dispatchEvent(new Event('visibilitychange'))
    }
  }
}

test('识别人像、手势和看图口语，普通聊天不触发主动看图', () => {
  for (const question of [
    '视频里面有几个人', '画面中有多少人？', '数一下有几个人', '镜头前几张脸', '你看到几个人',
    '这里有几张人脸', '数人数', '现在有几个人呢', '咱们一共几个人', '你数一数这里有多少位小朋友',
    '你看，我比的几', '这是几', '这是几根？', '我现在比的是数字几', '几根指头', '这个是几',
    '我手上的数字是多少', '我伸了几根指头', '几根手指', '我比的几', '手指比的是几，能看清吗',
    '你看现在有几个人啊', '这是数字几', '我伸了几根',
    '我手上比的是多少', '我现在比了个几', '我手比几', '手指比的是几', '这个手势是什么',
    '我，伸了几 根 手指？', '请看看我手里拿着的东西是什么', '看看我穿什么颜色', '我拿的什么',
    '我的衣服是什么颜色的', '这件衣服是什么颜色', '你看得到我吗', '这是什么', '你看到了什么？',
    '描述一下当前画面', '描述一下当前场景', '我现在拿的是什么东西'
  ]) assert.equal(isVisualQuestion(question), true, question)
  for (const question of [
    '', '我有几个朋友', '我今天很累', '你怎么看这件事', '我比你多几岁', '你觉得我比他强多少',
    '这是什么原因', '手指很痛', '你在做什么', '怎么打开摄像头', '明天会议有几个人参加',
    '几个人可以组队', '我比你大几岁', '几个人去了图书馆', '我手指受伤几天能好'
  ]) assert.equal(isVisualQuestion(question), false, question)
})

test('追问重拍，切换话题、清空或超时后不再沿用之前的问题', async t => {
  const answers = ['本次看图：2 根', '本次看图：4 根']
  const s = setup(t, () => '', null, () => answers.shift() || '本次看图：1 根')
  await setImmediate()
  const question = '我比的是几？'
  assert.equal(await s.cam.observe(turn, question), '本次看图：2 根')
  assert.equal(await s.cam.observe(turn, '那现在呢？'), '本次看图：4 根')
  assert.equal(JSON.parse(s.questions[1].body).question, question)
  await s.cam.observe(turn, '今天天气很好')
  assert.equal(await s.cam.observe(turn, '现在呢'), '')
  await s.cam.observe(turn, question)
  s.cam.forget()
  assert.equal(await s.cam.observe(turn, '这次呢'), '')
  await s.cam.observe(turn, question)
  await s.tick(46000)
  assert.equal(await s.cam.observe(turn, '这次呢'), '')
  assert.equal(s.questions.length, 4)
  s.cam.stop()
})

test('低分辨率画面保留原尺寸，暂时没有有效尺寸时不发送空图', async t => {
  const s = setup(t, () => '', null, () => '本次看图：一人')
  s.video.videoWidth = 0
  s.video.videoHeight = 0
  await setImmediate()
  assert.match(await s.cam.observe(turn, '数人数'), /^本次看图：无法确认/)
  assert.equal(s.questions.length, 0)
  assert.equal(s.frames.length, 0)
  s.video.videoWidth = 320
  s.video.videoHeight = 240
  await s.tick()
  assert.equal(await s.cam.observe(turn, '数人数'), '本次看图：一人')
  assert.deepEqual(s.sizes, [[320, 240], [320, 240]])
  s.cam.stop()
})

test('提问立即取新帧，本机 JPEG 保持宽高比。普通观察不会复用问答结果或立即覆盖提示', async t => {
  const answers = ['本次看图：有两个人', '本次看图：有三个人']
  const s = setup(t, () => '挥手', null, () => answers.shift())
  await setImmediate()
  assert.equal(await s.cam.observe(turn, '今天好累'), '挥手')
  assert.equal(s.questions.length, 0)
  const question = '现在有几个人？'
  assert.equal(await s.cam.observe(turn, question), '本次看图：有两个人')
  assert.equal(s.questions[0].headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(s.questions[0].body), { question, image: 'c3ludGhldGlj' })
  s.video.videoWidth = 1080
  s.video.videoHeight = 1920
  assert.equal(await s.cam.observe(turn, question), '本次看图：有三个人')
  assert.deepEqual(s.sizes, [[480, 270], [1280, 720], [720, 1280]])
  assert.equal(await s.cam.observe(turn), '挥手')
  await s.tick()
  assert.equal(s.statuses.at(-1), '有三个人')
  await s.tick()
  assert.equal(s.statuses.at(-1), '挥手')
  s.cam.stop()
})

test('看图抢占背景任务，用户插话取消问答，迟到结果不会成为动作或对话线索', async t => {
  const background = Promise.withResolvers()
  const answer = Promise.withResolvers()
  const s = setup(t, () => background.promise, null, () => answer.promise)
  await setImmediate()
  const controller = new AbortController()
  const result = s.cam.observe(controller.signal, '我比了几根手指')
  assert.ok(s.frames[0].aborted)
  background.resolve('挥手')
  await s.tick(4000)
  assert.equal(s.statuses.at(-1), '正在看画面…')
  assert.equal(s.frames.length, 1)
  controller.abort()
  assert.ok(s.questions[0].signal.aborted)
  answer.resolve('本次看图：三根手指')
  assert.equal(await result, '')
  assert.equal(s.statuses.at(-1), '本机感知中')
  assert.deepEqual(s.gestures, [])
  s.cam.stop()
})

test('未授权、取帧失败和无结果均标记无法确认，隐藏或关闭则立即中断', async t => {
  const pending = Promise.withResolvers()
  let count = 0
  const s = setup(t, () => '微笑', null, () => {
    if (count++ === 0) throw new Error('offline')
    return count === 2 ? '' : pending.promise
  })
  const ask = () => s.cam.observe(turn, '我拿的什么')
  assert.match(await ask(), /^本次看图：无法确认/)
  assert.equal(s.questions.length, 0)
  await setImmediate()
  assert.match(await ask(), /^本次看图：无法确认/)
  assert.match(await ask(), /^本次看图：无法确认/)
  const hidden = ask()
  s.hide(true)
  assert.ok(s.questions.at(-1).signal.aborted)
  assert.match(await ask(), /^本次看图：无法确认/)
  assert.equal(s.questions.length, 3)
  assert.equal(s.statuses.at(-1), '感知已暂停')
  s.hide(false)
  const closed = ask()
  s.cam.stop()
  assert.ok(s.questions.at(-1).signal.aborted)
  pending.resolve('本次看图：水杯')
  assert.match(await hidden, /^本次看图：无法确认/)
  assert.match(await closed, /^本次看图：无法确认/)
  assert.ok(!s.statuses.includes('水杯'))
})

test('短时间复用已有线索，连续两帧确认，短暂漏检不重复触发', async t => {
  const actions = ['微笑', '微笑', '', '微笑', '微笑', '挥手', '挥手', '', '', '挥手', '挥手']
  const s = setup(t, () => actions.shift())
  await setImmediate()
  assert.equal(await s.cam.observe(turn), '微笑')
  assert.equal(s.frames.length, 1)
  assert.deepEqual(s.gestures, [])
  await s.tick()
  assert.deepEqual(s.gestures, ['微笑'])
  for (let i = 0; i < 9; i++) await s.tick()
  assert.deepEqual(s.gestures, ['微笑', '挥手', '挥手'])
  s.cam.stop()
})

test('在途取帧和对话共享推理，过时结果和已取消的对话不会带入动作', async t => {
  const pending = Promise.withResolvers()
  const s = setup(t, () => pending.promise)
  await setImmediate()
  const aborted = new AbortController()
  const waiting = s.cam.observe(aborted.signal)
  aborted.abort()
  await s.tick(3000)
  assert.equal(s.frames.length, 1)
  pending.resolve('微笑')
  assert.equal(await waiting, '')
  assert.equal(s.statuses.at(-1), '本机感知中')
  assert.equal(await s.cam.observe(turn), '微笑')
  assert.equal(s.frames.length, 2)
  s.cam.stop()
})

test('隐藏页面中断、不采集，恢复后重新观察，拔出摄像头清理计时器和模型', async t => {
  const pending = Promise.withResolvers()
  const s = setup(t, () => pending.promise)
  await setImmediate()
  s.hide(true)
  assert.equal(s.track.enabled, false)
  assert.ok(s.frames[0].aborted)
  pending.resolve('低头')
  await s.tick(6000)
  assert.equal(await s.cam.observe(turn), '')
  assert.equal(s.frames.length, 1)
  s.hide(false)
  await setImmediate()
  assert.equal(s.track.enabled, true)
  assert.equal(s.frames.length, 2)
  assert.deepEqual(s.gestures, [])
  s.track.onended()
  s.cam.stop()
  s.hide(false)
  await s.tick()
  assert.equal(s.track.stop.mock.callCount(), 1)
  assert.equal(s.releases(), 1)
  assert.equal(s.close.mock.callCount(), 1)
  assert.equal(s.video.srcObject, null)
  assert.equal(s.frames.length, 2)
})

test('等待授权时取消，之后到达的视频流立即关闭', async t => {
  const permission = Promise.withResolvers()
  const s = setup(t, () => '', permission.promise)
  s.cam.stop()
  permission.resolve(s.stream)
  await setImmediate()
  assert.equal(s.track.stop.mock.callCount(), 1)
  assert.equal(s.video.srcObject, null)
  assert.equal(s.frames.length, 0)
})
