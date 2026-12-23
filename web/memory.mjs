const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const fillers = new Set(('我 你 他 她 的 了 也 很 是 和 吗 呢 在 有 又 去 想 说 过 还 叫 啊 吧 那 这 ' +
  '我的 你的 我们 你们 他们 这个 那个 一个 一下 什么 时候 怎么 可以 现在 之前 上次 ' +
  '今天 昨天 明天 最近 刚才 记得 知道 说过 提到 喜欢 觉得 想要 你好 谢谢 bobo').split(' '))

function terms(text) {
  const words = []
  let last = ''
  for (const { segment, isWordLike } of segmenter.segment(text.toLowerCase())) {
    if (!isWordLike || fillers.has(segment)) {
      last = ''
    } else if (segment.length === 1) {
      // 分词器有时会拆开人名或“考研”这样的短词。
      if (last) words.push(last + segment)
      last = segment
    } else {
      words.push(segment)
      // “咖啡店”也可被“咖啡”命中。
      if (/^\p{Script=Han}{3,}$/u.test(segment)) {
        for (let i = 1; i < segment.length; i++) {
          const pair = segment.slice(i - 1, i + 1)
          if (!fillers.has(pair)) words.push(pair)
        }
      }
      last = ''
    }
  }
  return words
}

export function recall(messages, query) {
  const wanted = new Set(terms(query))
  if (!wanted.size || messages.length <= 8) return []

  // 最近八轮已随对话发送。旧对话只按用户原话计算 BM25，避免助手的猜测触发召回。
  const docs = messages.slice(0, -8).map(message => {
    const words = terms(message.user)
    const counts = new Map()
    for (const word of words) {
      if (wanted.has(word)) counts.set(word, (counts.get(word) || 0) + 1)
    }
    return { message, length: words.length, counts, score: 0 }
  })
  const average = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length
  for (const word of wanted) {
    const matches = docs.filter(doc => doc.counts.has(word))
    const idf = Math.log((docs.length + 1) / (matches.length + .5))
    for (const doc of matches) {
      const tf = doc.counts.get(word)
      doc.score += idf * tf * 2.2 / (tf + 1.2 * (.25 + .75 * doc.length / average))
    }
  }
  return docs.filter(doc => doc.score > 0)
    .sort((a, b) => b.score - a.score || b.message.time - a.message.time)
    .slice(0, 3)
    .map(({ message: { user, reply, time }, counts }) => {
      const start = Math.max(0, user.toLowerCase().indexOf(counts.keys().next().value) - 60)
      return { user: user.slice(start, start + 160), reply: reply.slice(0, 100), time }
    })
}

// 只替换可明确归为同一称呼、同一偏好对象或同一“最喜欢”类别的短句。
function noteKey(note) {
  const text = note.trim().toLowerCase().replace(/[。.!！]+$/, '').replace(/^用户/, '')
  const name = text.replace(/^(?:(?:希望|请|以后|喜欢)?(?:被称呼?为|被叫做|叫我|称呼我为|称呼用户为)|(?:我的|的)?(?:名字|昵称|称呼)[是叫]|名叫|我?叫)/, '')
  if (name !== text && /^[\p{L}\d_-]{1,16}$/u.test(name) && !/喜欢|爱好|讨厌|外卖/.test(name)) return 'name'
  const favorite = text.match(/^我?(?:现在)?最喜欢的([\p{L}]{1,8})是[\p{L}\d ]+$/u)
  if (favorite) return 'favorite:' + favorite[1]
  const preference = text.match(/^我?(?:现在|已经)?(?:不再喜欢|不喜欢|喜欢|讨厌|偏爱)([\p{L}\d ]+?)了?$/u)
  if (preference) return 'preference:' + preference[1]
  return 'note:' + text
}

export function remember(notes, memory) {
  if (typeof memory !== 'string' || !memory.trim()) return notes
  const key = noteKey(memory)
  return [...notes.filter(note => noteKey(note) !== key), memory.trim()].slice(-20)
}
