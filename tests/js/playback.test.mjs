import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { enableAudio, speak, silence, interruptProgress } from '../../web/devices.js'

const options = { speaker: 'Vivian', emotion: 'gentle', instruction: '轻声安慰' }
const block = 2880 * 2
const audio = {
  currentTime: 0,
  destination: {},
  createBuffer(_, size, sampleRate) {
    const samples = new Float32Array(size)
    return { getChannelData: () => samples, duration: size / sampleRate }
  },
  async decodeAudioData() { return { duration: .5 } }
}

function setup(t, reducedMotion = true) {
  const sources = [], requests = []
  let stream, frame, mouth
  const pcm = new ReadableStream({ start(controller) { stream = controller } })
  const started = t.mock.fn(), ended = t.mock.fn()
  const analyser = {
    level: 0, connect() {}, disconnect() {},
    getFloatTimeDomainData(samples) { samples.fill(this.level) }
  }
  audio.createAnalyser = () => analyser
  audio.createBufferSource = () => {
    const source = { connect() {}, stop: t.mock.fn(), start(when) { this.when = when } }
    sources.push(source)
    return source
  }
  const mocks = {
    AudioContext: class { constructor() { return audio } },
    matchMedia: () => ({ matches: reducedMotion }),
    document: { documentElement: { style: {
      setProperty(_, value) { mouth = Number(value) },
      removeProperty() { mouth = undefined }
    } } },
    requestAnimationFrame(callback) { frame = callback; return 1 },
    cancelAnimationFrame() { frame = null },
    async fetch(url, { body, signal }) {
      requests.push({ url, data: JSON.parse(body), signal })
      return new Response(url === '/api/stream' ? pcm : 'WAV')
    }
  }
  const originals = new Map(Object.keys(mocks).map(name => [name, globalThis[name]]))
  Object.assign(globalThis, mocks)
  t.after(() => {
    silence()
    for (const [name, value] of originals) {
      if (value === undefined) delete globalThis[name]
      else globalThis[name] = value
    }
    audio.currentTime = 0
  })
  enableAudio()
  return { stream, requests, sources, started, ended, analyser,
    say: (style = options) => speak('我在听', 1, started, ended, style),
    tick(time) { frame?.(time); return mouth } }
}

test('PCM 跨奇数字节拼接，首包开播，音频流结束后等待所有排程播放完毕', async t => {
  const s = setup(t)
  const request = s.say()
  const bytes = new Uint8Array(block * 2 + 2)
  bytes.set([0, 128, 255, 127])
  bytes.set([0, 64], block)
  bytes.set([0, 192], block * 2)
  s.stream.enqueue(bytes.slice(0, 1))
  s.stream.enqueue(bytes.slice(1, block + 1))
  await setImmediate()
  assert.equal(s.started.mock.callCount(), 1)
  assert.deepEqual(s.requests[0].data, { ...options, text: '我在听', rate: 1 })
  assert.deepEqual([...s.sources[0].buffer.getChannelData(0).slice(0, 2)], [-1, 32767 / 32768])
  s.stream.enqueue(bytes.slice(block + 1))
  s.stream.close()
  await request
  const [a, b, tail] = s.sources
  assert.equal(b.buffer.getChannelData(0)[0], .5)
  assert.equal(b.when, a.when + .12)
  assert.equal(tail.when, b.when + .12)
  assert.deepEqual([...tail.buffer.getChannelData(0)], [-.5])
  assert.equal(s.started.mock.callCount(), 1)
  a.onended()
  b.onended()
  assert.equal(s.ended.mock.callCount(), 0)
  tail.onended()
  assert.equal(s.ended.mock.callCount(), 1)
  assert.equal(s.tick(0), undefined)
})

test('插话中止所有缓冲，旧流即使再来数据也不覆盖下一轮', async t => {
  const s = setup(t, false)
  const old = s.say()
  s.stream.enqueue(new Uint8Array(block * 4))
  await setImmediate()
  assert.equal(s.tick(0), .12)
  s.analyser.level = .2
  assert.equal(s.tick(40), 1)
  silence()
  assert.equal(s.tick(80), undefined)
  assert.ok(s.requests[0].signal.aborted)
  assert.equal(s.sources.length, 4)
  assert.ok(s.sources.every(item => item.stop.mock.callCount() === 1 && !item.onended))
  await s.say({ speaker: 'system' })
  s.stream.enqueue(new Uint8Array(block))
  s.stream.close()
  await old
  assert.equal(s.sources.length, 5)
  assert.equal(s.ended.mock.callCount(), 0)
  s.sources.at(-1).onended()
  assert.equal(s.ended.mock.callCount(), 1)
})

test('首包前取消时不会回退、播报或回写错误', async t => {
  const s = setup(t)
  const request = s.say()
  silence()
  s.stream.error(new Error('中断'))
  await request
  assert.equal(s.requests.length, 1)
  assert.equal(s.sources.length + s.started.mock.callCount() + s.ended.mock.callCount(), 0)
})

test('合成失败在首包前回退至系统语音，保持旧接口并通知用户', async t => {
  const s = setup(t)
  s.stream.error(new Error('初始化失败'))
  await s.say()
  assert.equal(s.requests[1].url, '/api/voice')
  assert.deepEqual(s.requests[1].data, { text: '我在听', rate: .9 })
  s.sources[0].onended()
  assert.match(s.ended.mock.calls[0].arguments[0], /系统朗读/)
})

test('中途断流只播已排程部分，不重复播放', async t => {
  const s = setup(t)
  const request = s.say()
  s.stream.enqueue(new Uint8Array(block))
  await setImmediate()
  s.stream.error(new Error('断流'))
  await request
  assert.equal(s.requests.length, 1)
  s.sources[0].onended()
  assert.match(s.ended.mock.calls[0].arguments[0], /中断/)
})

test('短时欠载不产生错误的结束事件，补来的音频从当前播放时钟恢复', async t => {
  const s = setup(t)
  const request = s.say()
  s.stream.enqueue(new Uint8Array(block))
  await setImmediate()
  audio.currentTime = 1
  s.sources[0].onended()
  assert.equal(s.ended.mock.callCount(), 0)
  s.stream.enqueue(new Uint8Array(block))
  s.stream.close()
  await request
  assert.ok(s.sources[1].when >= 1)
  assert.equal(s.started.mock.callCount(), 1)
  s.sources[1].onended()
  assert.equal(s.ended.mock.callCount(), 1)
})

test('浏览器支持 speechSynthesis 时系统朗读不请求 /api/voice 且可被取消', async t => {
  const s = setup(t)
  let current
  const synth = {
    cancel: t.mock.fn(),
    getVoices: () => [{ lang: 'zh-CN', name: 'Huihui' }],
    speak(utter) {
      current = utter
      queueMicrotask(() => utter.onstart?.())
    }
  }
  class FakeUtterance {
    constructor(text) { this.text = text }
  }
  globalThis.speechSynthesis = synth
  globalThis.SpeechSynthesisUtterance = FakeUtterance
  t.after(() => {
    delete globalThis.speechSynthesis
    delete globalThis.SpeechSynthesisUtterance
  })

  const speaking = s.say({ speaker: 'system', emotion: 'gentle' })
  await setImmediate()
  assert.equal(s.requests.length, 0)
  assert.equal(current.text, '我在听')
  assert.equal(current.lang, 'zh-CN')
  assert.equal(current.rate, .9)
  assert.equal(s.started.mock.callCount(), 1)
  silence()
  assert.ok(synth.cancel.mock.callCount() >= 2)
  await speaking
  assert.equal(s.ended.mock.callCount(), 0)
})

test('打断朗读时能估算已说与未说的文本片段', async t => {
  const s = setup(t)
  const req = speak('今天天气真不错呀，要不要一起出去走走', 1, s.started, s.ended, options)
  s.stream.enqueue(new Uint8Array(block))
  await setImmediate()
  const progress = interruptProgress(Date.now() + 1000)
  assert.ok(progress)
  assert.ok(progress.said.length > 0 && progress.unsaid.length >= 2)
  assert.equal(progress.said + progress.unsaid, '今天天气真不错呀，要不要一起出去走走')
  silence()
  assert.equal(interruptProgress(), null)
  s.stream.close()
  await req
})
