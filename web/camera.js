import { post } from './devices.js'

const interval = 2000

// 只在明确询问当前画面时补拍高清帧。语音转写可能在词间插入空格或标点。
export function isVisualQuestion(query = '') {
  const text = query.replace(/[\s，。！？、,.!?~～]/g, '')
  const scene = /画面|场景|镜头|摄像头|视频|屏幕|这里|这儿|眼前|旁边|身边|身后|前面|房间|屋里/.test(text)
  const looking = /看[得不]?[到见清]|你看|看看|看一下|看一看|数数|数一下|数一数/.test(text)
  if (/(几|多少)(个|位|张)?(人|脸|男生|女生|小朋友)|人数/.test(text)) {
    return scene || looking || /数人数/.test(text) ||
      /^(这|现在|我们|咱们|一共|总共|有)*(几|多少)(个|位|张)?(人脸?|脸)(啊|呀|呢|吗)?$/.test(text)
  }
  if (/手指|指头|手势|手[上里中]的?数字|伸[出了]|举起|比[划了的着几多个出]|在比(什么|啥)/.test(text) &&
      /几(?!天|岁)|多少|数字|数[一数]|[头指]数|什么|啥/.test(text)) return true
  if (scene && /什么|啥|谁|几个|多少|描述|认出/.test(text)) return true
  return /看[得不]?[到见清](了)?(我|什么|啥|吗|了没)|我.{0,5}(什么|啥)表情/.test(text) ||
    /[这那](个)?是(个)?(什么|啥|数字几|几)(东西|颜色|数字|根|呀|呢|啊|吗)*$/.test(text) ||
    /我.{0,6}(拿|举|穿|戴|手[上里中]|衣服|表情|在做|在干).{0,8}(什么|啥|颜色|几)/.test(text) ||
    /这件衣服.{0,4}颜色|我.{0,5}戴.{0,5}眼镜(吗|没|了没)/.test(text)
}

export function camera(video, status, close, onGesture, onGaze) {
  const session = new AbortController()
  const { signal } = session
  let track, timer, pending, frameController, inspection
  let gazeTimer, tracking, lastSeen = 0
  let resultUntil = 0
  let lastQuestion = '', askedAt = 0
  let ready = false, latest = null, stable = ''

  function hasFrame() {
    return ready && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0
  }

  function snapshot(maxWidth, maxHeight) {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, maxWidth / video.videoWidth, maxHeight / video.videoHeight)
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas
  }

  async function capture() {
    const at = Date.now()
    frameController = new AbortController()
    const frameSignal = AbortSignal.any([signal, frameController.signal, AbortSignal.timeout(2500)])
    try {
      const canvas = snapshot(480, 360)
      const frame = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .8))
      if (!frame || frameSignal.aborted) return ''
      const response = await post('look', frame, frameSignal)
      const { visual } = await response.json()
      if (frameSignal.aborted || document.hidden || Date.now() - at > 2500) return ''
      // 连续两帧确认变化，短暂漏检不重复触发同一个动作。
      const confirmed = latest?.visual === visual && at - latest.at < interval * 2
      latest = { visual, at }
      if (Date.now() >= resultUntil) status(visual || '本机感知中')
      if (confirmed && stable !== visual) {
        stable = visual
        if (visual) onGesture?.(visual)
      }
      return visual
    } catch {
      if (!signal.aborted && !frameController.signal.aborted) {
        latest = null
        if (Date.now() >= resultUntil) status('视觉暂不可用，正在重试')
      }
      return ''
    }
  }

  function sample() {
    if (!hasFrame() || signal.aborted || document.hidden || inspection) return ''
    if (!pending) pending = capture().finally(() => { pending = null })
    return pending
  }

  async function inspect(turnSignal, question) {
    if (signal.aborted || document.hidden) return '本次看图：无法确认，摄像头已关闭或暂停。'
    if (!hasFrame()) return '本次看图：无法确认，画面还没准备好。'
    frameController?.abort()
    inspection?.abort()
    latest = null
    const current = inspection = new AbortController()
    const requestSignal = AbortSignal.any([turnSignal, signal, current.signal, AbortSignal.timeout(12000)])
    status('正在看画面…')
    let visual
    try {
      const image = snapshot(1280, 1280).toDataURL('image/jpeg', .8).split(',')[1]
      const response = await fetch('/api/see', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, image }), signal: requestSignal
      })
      if (response.ok) visual = (await response.json()).visual
    } catch {
      visual = ''
    }
    if (current === inspection) inspection = null
    if (signal.aborted || current.signal.aborted || document.hidden) return '本次看图：无法确认，画面已关闭或暂停。'
    if (turnSignal.aborted) {
      status('本机感知中')
      return ''
    }
    if (!visual || requestSignal.aborted) visual = '本次看图：无法确认，本机视觉暂不可用。'
    const label = visual.replace(/^本次看图：/, '').replace(/^画面里检测到 |^我看到你伸出了 /, '')
      .replace(/^两只手.*合计 /, '双手共 ').replace(/^本机模型的观察.*$/, '已查看画面')
      .replace(/^无法确认，.*$/, '没看清')
    status(label.length > 11 ? label.slice(0, 10) + '…' : label)
    resultUntil = Date.now() + 4000
    return visual
  }

  async function follow() {
    if (tracking || video.readyState < 2 || !video.videoWidth || !video.videoHeight || document.hidden) return
    const current = tracking = new AbortController()
    const active = AbortSignal.any([signal, current.signal, AbortSignal.timeout(500)])
    try {
      const frame = await new Promise(resolve => snapshot(320, 240).toBlob(resolve, 'image/jpeg', .8))
      if (!frame || active.aborted) {
        if (!signal.aborted && !current.signal.aborted) onGaze(null, '跟踪不可用')
        return
      }
      const target = await (await post('gaze', frame, active)).json()
      if (active.aborted || document.hidden) return
      if (target) {
        lastSeen = Date.now()
        onGaze(target, '跟随中')
      } else if (Date.now() - lastSeen > 450) onGaze(null, '未检测到人脸')
    } catch {
      if (!signal.aborted && !current.signal.aborted) onGaze(null, '跟踪不可用')
    } finally {
      if (tracking === current) tracking = null
    }
  }

  function pauseGaze() {
    clearInterval(gazeTimer)
    tracking?.abort()
    onGaze?.(null, document.hidden ? '已暂停' : '等待画面')
  }

  function visibility() {
    pauseGaze()
    if (onGaze && !document.hidden) gazeTimer = setInterval(follow, 66)
    clearInterval(timer)
    track.enabled = !document.hidden
    if (document.hidden) {
      lastQuestion = ''
      frameController?.abort()
      inspection?.abort()
      latest = null
      stable = ''
      status('感知已暂停')
    } else if (ready) {
      status('本机感知中')
      sample()
      timer = setInterval(sample, interval)
    } else {
      status('正在加载感知模型')
    }
  }

  function stop() {
    if (signal.aborted) return
    session.abort()
    pauseGaze()
    clearInterval(timer)
    if (track) {
      track.onended = null
      track.stop()
      fetch('/api/look', { method: 'DELETE', keepalive: true }).catch(() => {})
    }
    video.srcObject = null
    latest = null
  }

  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } })
      if (signal.aborted) return stream.getTracks().forEach(t => t.stop())
      video.srcObject = stream
      track = stream.getVideoTracks()[0]
      track.onended = () => {
        stop()
        close()
      }
      document.addEventListener('visibilitychange', visibility, { signal })
      visibility()
      try {
        await post('look', new Blob(), signal)
      } catch {
        if (!signal.aborted) status('看图模型不可用')
        return
      }
      if (signal.aborted) return
      ready = true
      visibility()
    } catch {
      if (signal.aborted) return
      stop()
      close(track ? '视觉模型未能加载' : '无法使用摄像头，请检查设备和浏览器权限')
    }
  }

  start()
  return {
    async observe(turnSignal, query = '') {
      if (turnSignal.aborted) return ''
      // “那现在呢”只沿用刚才的问题，每次都重新拍，绝不沿用上次的答案。
      if (lastQuestion && Date.now() - askedAt < 45000 &&
          /^(那|那么)?(现在|这次|这回|这样|这个)呢[？?。！!]*$/.test(query.trim())) query = lastQuestion
      if (isVisualQuestion(query)) {
        lastQuestion = query
        askedAt = Date.now()
        return inspect(turnSignal, query)
      }
      if (query) lastQuestion = ''
      if (signal.aborted || document.hidden) return ''
      if (latest && Date.now() - latest.at < interval) return latest.visual
      const cue = await sample()
      return turnSignal.aborted || signal.aborted || document.hidden ? '' : cue
    },
    forget() { lastQuestion = '' },
    stop
  }
}
