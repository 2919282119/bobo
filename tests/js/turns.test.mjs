import assert from 'node:assert/strict'
import test from 'node:test'
import { Turns } from '../../web/turns.mjs'

function session() {
  const requests = [], answers = [], errors = []
  const turns = new Turns((parts, signal) => {
    const request = Promise.withResolvers()
    requests.push({ ...request, parts, signal })
    return request.promise
  }, (parts, reply) => answers.push({ parts, reply }), error => errors.push(error))
  return { turns, requests, answers, errors }
}

test('插话取消旧回复，按段保留语气，迟到的旧回复不覆盖新回复', async () => {
  const { turns, requests, answers } = session()
  const parts = [
    { text: '今天心情很差', scores: { sad: 0.7 } },
    { text: '不过刚收到好消息', scores: { happy: 0.8 } }
  ]
  const old = turns.finish(turns.start(), parts[0].text, parts[0].scores)
  const next = turns.start()
  assert.ok(requests[0].signal.aborted)
  const current = turns.finish(next, parts[1].text, parts[1].scores)
  assert.deepEqual(requests[1].parts, parts)
  requests[1].resolve('新回复')
  await current
  requests[0].resolve('旧回复')
  await old
  assert.deepEqual(answers, [{ parts, reply: '新回复' }])
})

test('后开口的内容先转写完时仍等前一段，合并时按开口顺序', async () => {
  const { turns, requests } = session()
  const first = turns.start(), second = turns.start()
  await turns.finish(second, '第二段')
  assert.equal(requests.length, 0)
  const done = turns.finish(first, '第一段')
  assert.deepEqual(requests[0].parts.map(p => p.text), ['第一段', '第二段'])
  requests[0].resolve('收到')
  await done
})

test('单独空转写不发请求，空插话不丢弃前文，被取消的请求失败时不报错', async () => {
  const { turns, requests, answers, errors } = session()
  await turns.finish(turns.start(), '   ')
  assert.equal(requests.length, 0)
  const old = turns.finish(turns.start(), '  我有点累  ')
  const current = turns.finish(turns.start(), '')
  requests[0].reject(new Error('已取消'))
  await old
  assert.deepEqual(errors, [])
  assert.deepEqual(requests[1].parts, [{ text: '我有点累', scores: {} }])
  requests[1].resolve('休息一会吧')
  await current
  assert.equal(answers.length, 1)
})

test('已回答的内容不再合并到新一轮', async () => {
  const { turns, requests } = session()
  const first = turns.finish(turns.start(), '第一轮')
  requests[0].resolve('收到')
  await first
  const second = turns.finish(turns.start(), '第二轮')
  assert.deepEqual(requests[1].parts, [{ text: '第二轮', scores: {} }])
  requests[1].resolve('收到')
  await second
})

test('清空后忽略旧回复和旧转写，不影响后来开口的内容', async () => {
  const { turns, requests, answers } = session()
  const old = turns.finish(turns.start(), '旧请求')
  turns.clear()
  assert.ok(requests[0].signal.aborted)
  const stale = turns.start()
  turns.clear()
  const fresh = turns.start()
  requests[0].resolve('旧回复')
  await old
  await turns.finish(stale, '旧转写')
  assert.equal(requests.length, 1)
  assert.deepEqual(answers, [])
  assert.deepEqual(turns.pending, [fresh])
})
