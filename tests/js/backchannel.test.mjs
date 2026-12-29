import test from 'node:test'
import assert from 'node:assert/strict'
import { BackchannelPlayer } from '../../web/backchannel.mjs'

test('BackchannelPlayer 按需加载并缓存音频，遵守冷却且缺失时静默降级', async t => {
  let fetches = 0, starts = 0
  const origFetch = globalThis.fetch
  globalThis.fetch = async url => {
    fetches++
    if (url.endsWith('hmm.wav')) return new Response(new Uint8Array([1, 2, 3, 4]))
    return new Response('', { status: 404 })
  }
  t.after(() => { globalThis.fetch = origFetch })

  const ctx = {
    state: 'running',
    destination: {},
    decodeAudioData: async () => ({ duration: 0.3 }),
    createBufferSource: () => ({ connect() { return { connect() {} } }, start() { starts++ } }),
    createGain: () => ({ gain: { value: 1 }, connect() {} })
  }
  const player = new BackchannelPlayer(() => ctx)

  assert.equal(await player.play('hmm', { cooldownMs: 3000, now: 1000 }), true)
  assert.equal(fetches, 1)
  assert.equal(starts, 1)
  // 冷却期内不重复播放
  assert.equal(await player.play('hmm', { cooldownMs: 3000, now: 2000 }), false)
  // 冷却后命中缓存，不再 fetch
  assert.equal(await player.play('hmm', { cooldownMs: 3000, now: 5000 }), true)
  assert.equal(fetches, 1)
  assert.equal(starts, 2)
  // 不存在的音频静默返回 false
  assert.equal(await player.play('yawn', { now: 6000 }), false)
})
