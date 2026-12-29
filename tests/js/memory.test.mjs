import test from 'node:test'
import assert from 'node:assert/strict'
import { recall, remember } from '../../web/memory.mjs'

const recent = Array.from({ length: 8 }, (_, i) => ({
  user: '又一场羽毛球比赛', reply: '打得如何？', time: 100 + i
}))

function history(...texts) {
  return texts.map((user, time) => ({ user, reply: '后来怎么样了？', time })).concat(recent)
}

test('排除最近八轮，跨话题检索用户原话，多词精确匹配优先', () => {
  const messages = history('昨天参加了羽毛球比赛', '刚搬家', '我喜欢打羽毛球', '早上喝了咖啡')
  assert.deepEqual(recall(recent, '羽毛球'), [])
  assert.deepEqual(recall(messages, '还记得我上次的羽毛球比赛吗？'), [messages[0], messages[2]])
  assert.deepEqual(recall(messages, '想聊聊搬家的事'), [messages[1]])
})

test('忽略空消息、单字、泛泛问候、无关主题及单纯来自助手的线索', () => {
  const messages = history('我今天喜欢画画', '上次去过上海')
  messages[0].reply = '会打网球吗？'
  for (const query of ['', '画', '你好！', '你还记得吗？', '我今天喜欢游泳', '网球']) {
    assert.deepEqual(recall(messages, query), [])
  }
})

test('复合词和英文大小写可匹配，最多三条，同分时优先近期记录', () => {
  const messages = history('咖啡店开张', '用 Python 做开发', '用 PYTHON 做开发', '用 python 做开发', '用 Python 做开发')
  assert.deepEqual(recall(messages, '咖啡'), [messages[0]])
  assert.deepEqual(recall(messages, 'python').map(item => item.time), [4, 3, 2])
})

test('仅返回限定长度的原话、回答与时间，保留靠后命中的内容', () => {
  const messages = history('很好。'.repeat(100) + '天文馆开业' + '很好。'.repeat(100))
  Object.assign(messages[0], { reply: '真好。'.repeat(100), local: true })
  const [event] = recall(messages, '天文馆')
  assert.deepEqual(Object.keys(event).sort(), ['reply', 'time', 'user'])
  assert.match(event.user, /天文馆/)
  assert.ok(event.user.length <= 160 && event.reply.length <= 100)
})

test('新称呼覆盖旧称呼，保留朋友、宠物与带有其他信息的记录', () => {
  const keep = ['朋友叫小林', '用户的小猫叫布丁', '用户叫小林，喜欢画画']
  const notes = [...keep, '用户的昵称是小明', '用户希望被称为阿明']
  assert.deepEqual(remember(notes, '  以后叫我明明。 '), [...keep, '以后叫我明明。'])
  assert.deepEqual(remember(notes, '用户的名字叫小飞'), [...keep, '用户的名字叫小飞'])
  assert.equal(notes.length, 5)
})

test('仅替换同一偏好对象及明确的最喜欢类别', () => {
  let notes = ['用户喜欢喝茶', '用户喜欢喝咖啡', '用户最喜欢的颜色是绿色']
  notes = remember(notes, '用户不再喜欢喝咖啡了。')
  notes = remember(notes, '用户现在最喜欢的颜色是蓝色')
  assert.deepEqual(notes, ['用户喜欢喝茶', '用户不再喜欢喝咖啡了。', '用户现在最喜欢的颜色是蓝色'])
  assert.deepEqual(remember(notes, '喜欢喝茶'), [...notes.slice(1), '喜欢喝茶'])
})

test('记忆不重复入库，拒绝空值，最多保留四十条', () => {
  const notes = Array.from({ length: 40 }, (_, i) => '事实' + i)
  for (const memory of [null, '  ', {}]) assert.deepEqual(remember(notes, memory), notes)
  assert.deepEqual(remember(notes, '事实39'), notes)
  assert.deepEqual(remember(notes, '事实40'), [...notes.slice(1), '事实40'])
})
