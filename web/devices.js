export async function post(path, data, signal) {
  const response = await fetch('/api/' + path, {
    method: 'POST', body: data instanceof Blob ? data : JSON.stringify(data), signal
  })
  if (!response.ok) throw new Error(path + ' ' + response.status)
  return response
}

let output, playback, currentSpeech = null, pauseTimer = null

export function getAudioContext() {
  return output
}

export function enableAudio() {
  output ??= new AudioContext()
  if (output.state === 'suspended') output.resume()
}

export function pauseSpeech(ms = 500) {
  if (!output || !playback || output.state !== 'running') return false
  clearTimeout(pauseTimer)
  output.suspend?.()
  pauseTimer = setTimeout(() => {
    pauseTimer = null
    if (playback && output?.state === 'suspended') output.resume?.()
  }, ms)
  return true
}

export function interruptProgress(now = Date.now()) {
  if (!currentSpeech || !currentSpeech.text) return null
  const { text, startedAt, rate } = currentSpeech
  if (!startedAt) return { said: '', unsaid: text }
  const elapsed = Math.max(0, (now - startedAt) / 1000)
  const charsPerSec = 4.5 * Math.max(0.5, rate || 1)
  const spoken = Math.min(text.length, Math.floor(elapsed * charsPerSec))
  if (text.length - spoken < 2) return null
  return { said: text.slice(0, spoken), unsaid: text.slice(spoken) }
}

export function silence() {
  clearTimeout(pauseTimer)
  pauseTimer = null
  if (output?.state === 'suspended') output.resume?.()
  playback?.abort()
  playback = null
  currentSpeech = null
}

function followVolume(onLevel) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const analyser = output.createAnalyser()
  analyser.fftSize = 1024
  analyser.connect(output.destination)
  const samples = new Float32Array(analyser.fftSize)
  const freqs = analyser.frequencyBinCount ? new Uint8Array(analyser.frequencyBinCount) : null
  const style = document.documentElement.style
  let frame, last = -Infinity
  function draw(time) {
    if (time - last >= 32) {
      last = time
      analyser.getFloatTimeDomainData(samples)
      let energy = 0
      for (const sample of samples) energy += sample * sample
      const rms = Math.sqrt(energy / samples.length)
      const level = Math.min(1, .12 + 8 * rms)
      // 用频谱高低频比近似元音口型宽窄：低频偏多（哦/呜）变窄，中高频偏多（咿/诶）变宽。
      let width = 1
      if (freqs && analyser.getByteFrequencyData) {
        analyser.getByteFrequencyData(freqs)
        let low = 0, high = 0
        for (let i = 2; i < Math.min(16, freqs.length); i++) low += freqs[i]
        for (let i = 20; i < Math.min(85, freqs.length); i++) high += freqs[i]
        const ratio = (high + 1) / (low + high + 2)
        width = Math.max(0.58, Math.min(1.25, 0.58 + ratio * 0.95))
      }
      style.setProperty('--mouth', level.toFixed(2))
      onLevel?.(level, width)
    }
    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)
  return {
    analyser,
    stop() {
      cancelAnimationFrame(frame)
      analyser.disconnect()
      style.removeProperty('--mouth')
      onLevel?.(0, 1)
    }
  }
}

// 网络分块可能在一个采样点中间断开。按 120 ms 聚合，保留未填满的尾部。
async function readPCM(body, signal, schedule) {
  const bytes = new Uint8Array(2880 * 2)
  const view = new DataView(bytes.buffer)
  let used = 0
  function flush() {
    const buffer = output.createBuffer(1, used / 2, 24000)
    const samples = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768
    schedule(buffer)
    used = 0
  }
  for await (const chunk of body) {
    if (signal.aborted) return
    let offset = 0
    while (offset < chunk.length) {
      const size = Math.min(bytes.length - used, chunk.length - offset)
      bytes.set(chunk.subarray(offset, offset + size), used)
      offset += size
      used += size
      if (used === bytes.length) flush()
    }
  }
  if (used % 2) throw new Error('PCM 采样不完整')
  if (used) flush()
}

function speakBrowser(text, rate, signal, started) {
  const synth = globalThis.speechSynthesis
  const Utterance = globalThis.SpeechSynthesisUtterance
  if (!synth || typeof Utterance !== 'function') return null
  return new Promise((resolve, reject) => {
    synth.cancel()
    const utter = new Utterance(text)
    utter.lang = 'zh-CN'
    utter.rate = Math.max(0.5, Math.min(2, rate))
    const voices = synth.getVoices?.() || []
    const zh = voices.find(v => /^zh(-|_)?cn/i.test(v.lang)) || voices.find(v => /^zh/i.test(v.lang))
    if (zh) utter.voice = zh
    let began = false
    const onAbort = () => {
      utter.onstart = utter.onend = utter.onerror = null
      synth.cancel()
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
    utter.onstart = () => {
      if (signal.aborted || began) return
      began = true
      started()
    }
    utter.onend = () => {
      signal.removeEventListener('abort', onAbort)
      if (!signal.aborted && !began) started()
      resolve()
    }
    utter.onerror = event => {
      signal.removeEventListener('abort', onAbort)
      if (signal.aborted || event?.error === 'canceled' || event?.error === 'interrupted') resolve()
      else reject(new Error(event?.error || 'speechSynthesis failed'))
    }
    synth.speak(utter)
  })
}

export async function speak(text, rate, started, ended, { speaker = 'Vivian', emotion, instruction, onLevel } = {}) {
  silence()
  const { signal } = playback = new AbortController()
  currentSpeech = { text, startedAt: 0, rate }
  const sources = new Set()
  let next = 0, finished = false, mouth, notice
  const notifyStart = () => {
    if (currentSpeech && !currentSpeech.startedAt) currentSpeech.startedAt = Date.now()
    started()
  }
  signal.onabort = () => {
    for (const source of sources) {
      source.onended = null
      source.stop()
    }
    mouth?.stop()
    currentSpeech = null
  }

  function finish() {
    if (signal.aborted || !finished || sources.size) return
    playback = null
    currentSpeech = null
    mouth?.stop()
    ended(notice)
  }

  function schedule(buffer) {
    if (signal.aborted) return
    const first = !next
    if (first) mouth = followVolume(onLevel)
    const source = output.createBufferSource()
    source.buffer = buffer
    source.connect(mouth?.analyser ?? output.destination)
    source.onended = () => {
      sources.delete(source)
      finish()
    }
    const when = next > output.currentTime ? next : output.currentTime + .06
    source.start(when)
    sources.add(source)
    next = when + buffer.duration
    if (first) notifyStart()
  }

  try {
    if (speaker !== 'system') {
      try {
        const response = await post('stream', { text, rate, speaker, emotion, instruction }, signal)
        await readPCM(response.body, signal, schedule)
      } catch {
        // 已经听过的内容不从头重播。
        if (next) notice = '语音流中断，请稍后再试'
      }
    }
    if (!next && !signal.aborted) {
      if (speaker !== 'system') notice = '情感语音暂不可用，本次已改用系统朗读'
      const pace = emotion === 'calm' || emotion === 'gentle' ? .9 : 1
      const browserSpeech = speakBrowser(text, rate * pace, signal, notifyStart)
      if (browserSpeech) {
        await browserSpeech
      } else {
        const response = await post('voice', { text, rate: rate * pace }, signal)
        schedule(await output.decodeAudioData(await response.arrayBuffer()))
      }
    }
  } catch {
    notice = '朗读失败，请检查本机中文语音包'
  }
  finished = true
  finish()
}

export function microphone(onEvent, onClose, onRms) {
  const ws = new WebSocket('ws://' + location.host + '/api/listen')
  const context = new AudioContext({ sampleRate: 16000 })
  let stream, ready = false, listening = false, closing = false, error = ''

  function connect() {
    if (!stream || !ready || closing) return
    const input = context.createMediaStreamSource(stream)
    const capture = new AudioWorkletNode(context, 'capture')
    input.connect(capture).connect(context.destination)
    capture.port.onmessage = ({ data }) => {
      if (onRms && data instanceof ArrayBuffer && data.byteLength === 1024) {
        const samples = new Int16Array(data)
        let energy = 0
        for (let i = 0; i < samples.length; i++) {
          const s = samples[i] / 32768
          energy += s * s
        }
        onRms(Math.sqrt(energy / samples.length))
      }
      if (!closing && ws.readyState === WebSocket.OPEN) ws.send(data)
    }
    listening = true
    onEvent({ type: 'ready' })
  }

  function release() {
    stream?.getTracks().forEach(track => track.stop())
    if (context.state !== 'closed') context.close()
  }

  function stop(flush = true) {
    closing = true
    release()
    if (flush && listening && ws.readyState === WebSocket.OPEN) {
      ws.send('finish')
    } else {
      ws.close()
    }
  }

  ws.onclose = () => {
    const interrupted = !closing
    closing = true
    release()
    onClose(error || (interrupted ? '语音连接已断开，请重新开启' : ''))
  }
  ws.onmessage = ({ data }) => {
    const event = JSON.parse(data)
    if (event.type === 'ready') {
      ready = true
      connect()
    } else if (event.type === 'unavailable') {
      error = '语音模型没有加载成功，可以先打字'
    } else {
      onEvent(event)
    }
  }

  async function setup() {
    try {
      await context.resume()
      await context.audioWorklet.addModule('/capture.js')
      if (closing) return
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false, channelCount: 1 }
      })
      if (closing || ws.readyState >= WebSocket.CLOSING) return release()
      stream.getAudioTracks()[0].onended = () => stop()
      connect()
    } catch {
      error = '无法使用麦克风，请检查设备和浏览器权限'
      stop(false)
    }
  }

  setup()
  return stop
}
