import { Turns } from './turns.mjs'
import { Behavior } from './behavior.mjs'
import { Agent, currentMood } from './agent.mjs'
import { FaceController } from './face.mjs'
import { EventBus, EventDetector } from './events.mjs'
import { Mind } from './mind.mjs'
import { WorldState } from './world.mjs'
import { BackchannelPlayer } from './backchannel.mjs'
import { recall, remember } from './memory.mjs'
import { camera, isVisualQuestion } from './camera.js'
import { post, microphone, enableAudio, getAudioContext, speak, silence, pauseSpeech, interruptProgress } from './devices.js'

const $ = id => document.getElementById(id)
const stage = $('stage')
const input = $('input')
const welcome = $('sentence').textContent
const settings = { sound: true, voice: 'Serena', persona: 'playful', theme: 'sakura', remember: true,
  proactive: true, smartPrompt: true, promptSound: true, saveMood: false,
  ...JSON.parse(localStorage.getItem('bobo.settings')) }
// 平滑迁移默认音色（Serena）、俏皮好奇风格和主动思考开关。
if (!settings.proactiveV2Migrated) {
  settings.smartPrompt = true
  settings.promptSound = true
  settings.proactiveV2Migrated = true
}
if (!settings.v3VoicePersonaMigrated) {
  settings.voice = 'Serena'
  settings.persona = 'playful'
  settings.v3VoicePersonaMigrated = true
}
if (!settings.theme) settings.theme = 'sakura'
// 旧版启动时自动保存了「自然」。用户之后手动选回这一档时保留选择。
if (settings.rate == null || (settings.rate === 1 && !settings.rateChosen)) settings.rate = 1.1
const journal = (settings.remember && JSON.parse(localStorage.getItem('bobo.journal'))) || { messages: [], notes: [] }
const agent = new Agent(
  settings.remember && settings.saveMood && journal.mood,
  settings.remember && journal.feedback,
  settings.remember && journal.relationship
)
const behavior = new Behavior()
const events = new EventBus()
const detector = new EventDetector(events)
const mind = new Mind(settings.remember && journal.mind)
const world = new WorldState()
const backchannel = new BackchannelPlayer(getAudioContext)
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const faceUI = new FaceController(document.querySelector('#robot .face'), { reducedMotion: motion.matches })
faceUI.getEmotions = now => agent.currentEmotions(now)
faceUI.start()
const visitEvent = mind.recordVisit()
for (const type of ['loud_sound', 'pet', 'pet_shy', 'poke', 'approach']) {
  events.on(type, event => {
    mind.onEvent(event)
    behavior.handleReflex(event, {
      faceUI,
      agent,
      pauseSpeech,
      traits: agent.traits,
      speaking: voiceState === 'playing'
    })
  })
}
for (const type of ['prolonged_frown', 'frequent_eye_rub', 'user_arrived', 'scene_changed', 'new_object', 'cough', 'sneeze', 'music_detected']) {
  events.on(type, event => {
    mind.onEvent(event)
    if (settings.smartPrompt) runThink(event)
  })
}
fetch('/api/persona').then(r => r.ok ? r.json() : null).then(p => {
  if (p?.traits) {
    agent.traits = p.traits
    mind.traits = p.traits
  }
}).catch(() => {})
let stopMic, cam, toastTimer, queuedClear
let active = false, recording = false, offline = false
let voiceState = '', voiceKind = '', partialTranscript = '', partialNods = 0
let pendingInterrupted = null, lastAiToneFlagged = false
const voiceParts = []

function toast(text) {
  clearTimeout(toastTimer)
  $('notice').textContent = text
  $('notice').hidden = false
  toastTimer = setTimeout(() => $('notice').hidden = true, 3600)
}

function label(button, text) {
  button.title = text
  button.setAttribute('aria-label', text)
}

function bubble(text, face = 'smile') {
  behavior.stopGesture()
  stage.dataset.face = face
  $('sentence').textContent = text
  $('sentence').classList.toggle('long', text.length > 28)
  $('sentence').scrollTop = 0
}

function update() {
  sensors()
  const typing = !!input.value.trim()
  const pending = turns.pending
  const waiting = pending.length > 0
  const thinking = waiting && !voiceParts.length
  const speaking = voiceState === 'playing'
  stage.dataset.state = recording ? 'listen' : thinking ? 'think' : speaking ? 'talk' : 'idle'
  faceUI.setState(stage.dataset.state)
  $('status').textContent = recording ? '倾听中' : thinking ? '思考中' : speaking ? '说话中' : voiceState ? '合成中' :
    active ? '聆听中' : stopMic ? '连接中' : offline ? '本地模式' : '在线'
  $('status').classList.toggle('offline', offline)
  $('submit').hidden = !typing
  $('mic').hidden = typing && !stopMic
  $('mic').classList.toggle('active', !!stopMic)
  $('mic').classList.toggle('compact', typing)
  $('mic').querySelector('use').setAttribute('href', stopMic ? '#stop' : '#wave')
  const action = active ? '结束语音' : stopMic ? '取消连接' : '开始语音'
  $('mic').querySelector('span').textContent = action
  label($('mic'), action)
  $('stopVoice').hidden = !voiceState
  $('previewVoice').disabled = waiting
  $('previewVoice').textContent = voiceKind !== 'preview' ? '试听' : speaking ? '停止试听' : '合成中 · 停止'
  $('shortcuts').hidden = !!stopMic || waiting
  $('transcript').hidden = !$('shortcuts').hidden
  $('transcript').textContent = recording ? (partialTranscript || '正在听你说…') : voiceParts.length ? '正在转写…' :
    waiting ? pending.map(p => p.text).join(' ') :
    active ? '语音已开启，说话就能打断我' : '正在连接本机语音模型…'
}

function voiceEnded(error) {
  faceUI.setMouth(0)
  faceUI.setTalkingEmotion(null)
  if (voiceKind === 'reply') {
    faceUI.triggerBlink()
    agent.dispatch('activity')
  }
  if (voiceKind === 'reply' || voiceKind === 'prompt') {
    mind.markWaitingReply(Date.now())
  }
  if (error && voiceKind === 'preview') $('voiceHint').textContent = error
  else if (error) toast(error)
  voiceState = voiceKind = ''
  update()
}

function hush(captureInterrupt = false) {
  const wasReplying = captureInterrupt && voiceKind === 'reply' && !!voiceState
  if (wasReplying) {
    const progress = interruptProgress()
    if (progress) pendingInterrupted = progress
  }
  backchannel.stop()
  silence()
  voiceEnded()
  if (wasReplying && settings.sound) backchannel.play('huh', { volume: 0.65 })
}

function say({ text, face, speech, emotion, gesture }, kind = 'reply') {
  backchannel.stop()
  const activeEmo = emotion?.type || ({ angry: 'angry', pout: 'pout', curious: 'curious', joy: 'joy', gentle: 'calm', calm: 'calm' }[speech?.emotion || face]) || null
  if (activeEmo && kind !== 'preview') {
    agent.dispatch('emotion', { type: activeEmo, intensity: emotion?.intensity ?? 0.75 })
    faceUI.setTalkingEmotion(activeEmo)
    // 若未指定动作，自动配对自然微动作让声画一致
    if (!gesture || gesture === 'none') {
      const autoGesture = { angry: 'shake', curious: 'tilt', pout: 'look_away', joy: 'nod', shy: 'tilt' }[activeEmo]
      if (autoGesture) faceUI.triggerGesture(autoGesture, 680)
    }
  }
  if (kind !== 'preview') bubble(text, face)
  if (kind !== 'preview' && (!settings.sound || (kind === 'prompt' && !settings.promptSound))) {
    faceUI.setTalkingEmotion(null)
    mind.markWaitingReply(Date.now())
    return update()
  }
  voiceKind = kind
  voiceState = 'preparing'
  update()
  speak(text, settings.rate, () => {
    voiceState = 'playing'
    update()
  }, voiceEnded, {
    speaker: settings.voice,
    emotion: speech?.emotion || face,
    instruction: speech?.instruction || '',
    onLevel: (level, width) => faceUI.setMouth(level, width)
  })
}

function recentOpenings() {
  return journal.messages
    .slice(-6)
    .map(m => (m.reply || '').trim().split(/[，。！？,.!?\s]/)[0].slice(0, 8))
    .filter(Boolean)
}

function currentTimeInfo(now = Date.now()) {
  const d = new Date(now)
  const days = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  const h = d.getHours()
  const period = h < 6 ? '凌晨' : h < 12 ? '上午' : h < 14 ? '中午' : h < 18 ? '下午' : '晚上'
  const pad = n => String(n).padStart(2, '0')
  return {
    text: `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${days[d.getDay()]} ${period} ${pad(h)}:${pad(d.getMinutes())}`,
    hour: h,
    period
  }
}

async function context(query, signal, proactive = false) {
  const question = proactive ? '' : query
  const visual = cam ? await cam.observe(signal, question) :
    isVisualQuestion(question) ? '本次看图：无法确认，摄像头未开启，请先打开摄像头。' : ''
  const data = {
    visual, persona: settings.persona, mood: currentMood(agent.mood), feedback: agent.feedback,
    relationship: agent.relationship,
    time_info: currentTimeInfo(),
    internal_state: {
      emotions: agent.currentEmotions(),
      drives: mind.drives,
      recent_thoughts: mind.thoughts.slice(-3).map(t => t.text),
      world: world.toContext()
    },
    recent_openings: recentOpenings(),
    history: journal.messages.slice(-8).map(({ user, reply }) => ({ user, reply })),
    notes: journal.notes, episodes: recall(journal.messages, query)
  }
  if (!proactive && lastAiToneFlagged) data.ai_tone_warning = true
  return data
}

async function ask(parts, signal) {
  bubble('让我想一想…')
  update()
  const filler = settings.sound ? setTimeout(() => {
    if (!signal.aborted && turns.pending.length) backchannel.play('hmm', { volume: 0.55, cooldownMs: 12000 })
  }, 650) : 0
  try {
    const info = await context(parts.map(p => p.text).join('\n'), signal)
    if (pendingInterrupted) {
      info.interrupted = pendingInterrupted
      pendingInterrupted = null
    }
    lastAiToneFlagged = false
    const response = await post('chat', { parts, ...info }, signal)
    return response.json()
  } finally {
    clearTimeout(filler)
  }
}

function saveJournal() {
  journal.feedback = agent.feedback
  journal.relationship = agent.relationship
  journal.mind = mind.toJSON()
  if (settings.saveMood && settings.remember) journal.mood = agent.mood
  else delete journal.mood
  if (settings.remember) localStorage.setItem('bobo.journal', JSON.stringify(journal))
}

function wakeUp() {
  if (mind.onUserInteraction()) faceUI.setSleepMode('awake')
}

function answer(parts, result) {
  const user = parts.map(p => p.text).join('\n')
  const action = agent.dispatch('answer', { text: user, result, enabled: settings.proactive })
  offline = !!result.local
  lastAiToneFlagged = !!result.ai_tone_flagged
  if (offline) toast('DeepSeek 暂时不可用，已切换到本地简短回复')
  journal.messages.push({ user, reply: result.response, time: Date.now(), local: offline })
  if (journal.messages.length > 100) journal.messages.shift()
  journal.notes = remember(journal.notes, result.memory)
  if (result.follow_up?.topic) mind.addFollowUp(result.follow_up.topic, result.follow_up.due_hours)
  saveJournal()
  if ($('panel').open && !$('journal').hidden) showJournal()
  if (action.gesture) faceUI.triggerGesture(action.gesture)
  say(action)
}

const turns = new Turns(ask, answer, () => {
  offline = true
  input.value = turns.pending.map(p => p.text).join(' ')
  turns.clear()
  bubble('和本机服务断开了，重新连接后可以再发一次。', 'gentle')
  update()
})

function deferPrompt(event = 'activity') {
  behavior.cancel()
  behavior.stopGesture()
  agent.dispatch(event)
  if (voiceKind === 'prompt' || event === 'interrupt') hush(event === 'interrupt')
}

function send(text) {
  if (!text.trim()) return
  wakeUp()
  deferPrompt('interrupt')
  enableAudio()
  const part = turns.start()
  turns.finish(part, text)
  update()
}

$('composer').onsubmit = event => {
  event.preventDefault()
  send(input.value)
  input.value = ''
  update()
}
input.oninput = () => {
  deferPrompt()
  update()
}
$('shortcuts').onclick = event => {
  const button = event.target.closest('button')
  if (button) send(button.dataset.text)
}
$('stopVoice').onclick = () => deferPrompt('interrupt')
function showControls(open) {
  stage.classList.toggle('open', open)
  $('robot').setAttribute('aria-expanded', String(open))
  label($('robot'), open ? '隐藏操作栏' : '显示操作栏')
}

function sensors() {
  const devices = [stopMic && '麦克风', cam && '摄像头'].filter(Boolean)
  $('sensors').hidden = !devices.length
  $('sensors').textContent = devices.join(' · ') + ' · 查看'
}

$('robot').onclick = () => showControls(!stage.classList.contains('open'))
$('sensors').onclick = () => showControls(true)
document.addEventListener('keydown', event => {
  if ($('panel').open || event.isComposing) return
  if (event.key === 'Escape') showControls(false)
  if (event.key === 'Enter' && event.target === document.body) {
    event.preventDefault()
    showControls(true)
    input.focus()
  }
})

function lookAt(x = .5, y = .5) {
  stage.style.setProperty('--gx', Math.max(-39, Math.min(39, (x - .5) * 115)) + 'px')
  stage.style.setProperty('--gy', Math.max(-22, Math.min(22, (y - .5) * 60)) + 'px')
  faceUI.setGaze([x, y], stage.classList.contains('tracking'))
}
function trackFace(target, status) {
  $('gazeStatus').textContent = status
  stage.classList.toggle('tracking', !!target)
  if (target) lookAt(...target)
  else {
    stage.style.setProperty('--gx', '0px')
    stage.style.setProperty('--gy', '0px')
    faceUI.setGaze(null, false)
  }
}
$('robot').onpointermove = event => {
  const nx = event.clientX / innerWidth
  const ny = event.clientY / innerHeight
  if (!cam && !motion.matches) lookAt(nx, ny)
  detector.feedPointerMove(nx, ny)
}
$('robot').ondblclick = event => {
  detector.feedPoke(event.clientX / innerWidth, event.clientY / innerHeight)
}
$('robot').onpointerleave = () => { if (!cam) { stage.style.setProperty('--gx', '0px'); stage.style.setProperty('--gy', '0px'); faceUI.setGaze(null, false) } }

$('hello').onclick = () => {
  if (turns.pending.length) return
  const wasSpeaking = !!voiceState
  deferPrompt('interrupt')
  if (wasSpeaking) return
  enableAudio()
  say({ text: '我在呀，给你一个大大的拥抱！', face: 'joy' })
}

function reactWhileListening(text, state) {
  if (!text) return
  const now = Date.now()
  if (/累|难过|委屈|哭|分手|压力|好烦|痛苦|崩溃/.test(text)) {
    agent.dispatch('emotion', { type: 'worry', intensity: 0.45 }, now)
  } else if (/开心|好消息|升职|通过|拿到|offer|哈哈|喜欢你/.test(text)) {
    agent.dispatch('emotion', { type: 'joy', intensity: 0.45 }, now)
  } else if (/吓|竟然|居然|突然|天哪|卧槽/.test(text)) {
    agent.dispatch('emotion', { type: 'surprise', intensity: 0.4 }, now)
  }
  // 用户半句停顿未说完时，轻轻点头表示「我在听，你继续」（一句最多 2 次）
  if (state === 'incomplete' && partialNods < 2) {
    partialNods++
    faceUI.triggerGesture('nod', 550)
    if (partialNods === 1 && settings.sound) backchannel.play('yeah', { volume: 0.5, cooldownMs: 8000 })
  }
}

function onSpeech(event) {
  if (event.type === 'ready') {
    active = true
    if (!turns.pending.length && !voiceState) bubble('我在听，慢慢说。')
  } else if (event.type === 'start') {
    wakeUp()
    deferPrompt('interrupt')
    recording = true
    partialTranscript = ''
    partialNods = 0
    voiceParts.push(turns.start())
    bubble('嗯，我在听。', 'gentle')
  } else if (event.type === 'sound_event') {
    const kind = event.event
    const now = Date.now()
    if (kind === 'cough' || kind === 'sneeze') {
      agent.dispatch('emotion', { type: 'worry', intensity: 0.55 }, now)
      events.emit(kind, { source: 'sensevoice' }, now)
    } else if (kind === 'music') {
      agent.dispatch('emotion', { type: 'joy', intensity: 0.45 }, now)
      faceUI.triggerGesture('nod', 650)
      events.emit('music_detected', { source: 'sensevoice' }, now)
    } else if (kind === 'laughter') {
      agent.dispatch('emotion', { type: 'joy', intensity: 0.5 }, now)
    }
  } else if (event.type === 'partial') {
    partialTranscript = event.text || ''
    reactWhileListening(partialTranscript, event.state)
  } else if (event.type === 'end') {
    recording = false
    partialTranscript = ''
    bubble('听到了…')
  } else {
    const part = voiceParts.shift()
    const text = event.text || ''
    if (!text && !recording) bubble('刚才没听清，可以再说一遍吗？')
    turns.finish(part, text, event.scores)
  }
  update()
}

$('mic').onclick = () => {
  deferPrompt()
  if (stopMic) {
    $('mic').disabled = true
    stopMic()
    return
  }
  enableAudio()
  const stop = microphone(event => {
    if (stopMic === stop) onSpeech(event)
  }, error => {
    if (stopMic !== stop) return
    active = recording = false
    stopMic = null
    $('mic').disabled = false
    for (const part of voiceParts.splice(0)) turns.finish(part, '')
    if (error) toast(error)
    if (!turns.pending.length && !voiceState && $('sentence').textContent === '我在听，慢慢说。') bubble(welcome)
    update()
  }, rms => {
    if (stopMic === stop) detector.feedAudioRms(rms)
  })
  stopMic = stop
  update()
}

function closeCamera(error) {
  behavior.cancel()
  behavior.stopGesture()
  cam?.stop()
  cam = null
  world.clear()
  sensors()
  $('preview').hidden = true
  $('cameraBtn').setAttribute('aria-pressed', 'false')
  label($('cameraBtn'), '开启摄像头')
  if (error) toast(error)
}

function busy() {
  return document.hidden || $('panel').open || input.value || turns.pending.length ||
    recording || voiceState || (stopMic && !active)
}

function onGesture(visual) {
  const action = agent.dispatch('gesture', { visual, busy: busy() })
  if (action) {
    behavior.gesture(stage, action.face)
    agent.dispatch('emotion', { type: action.face === 'joy' ? 'joy' : 'calm', intensity: 0.55 })
  }
}

function onSceneUpdate({ scene, visual, events: sceneEvents = [] }) {
  world.update(scene, visual)
  const now = Date.now()
  if (scene) {
    detector.feedPresence(!!scene.present, null, now)
    const desc = `${scene.user?.expression || ''} ${scene.user?.posture || ''} ${scene.salient || ''}`
    detector.feedFrown(/皱眉|不悦|愁/.test(desc), now)
    if (/揉眼|揉眼睛/.test(desc)) detector.feedEyeRub(now)
  }
  for (const ev of sceneEvents) events.emit(ev.type, ev, now)
}

let lastSmileMimic = 0
function onFaceSignals(sig, now) {
  if (!sig) {
    detector.feedPresence(false, null, now)
    detector.feedFrown(false, now)
    return
  }
  detector.feedPresence(true, sig.faceSize, now)
  detector.feedFrown(sig.frown > 0.45, now)
  // 表情模仿：用户对你笑时，Bobo 回一个轻笑（冷却 6 秒）
  if (sig.smile > 0.55 && now - lastSmileMimic > 6000 && !busy()) {
    lastSmileMimic = now
    agent.dispatch('emotion', { type: 'joy', intensity: 0.45 }, now)
  }
}

$('cameraBtn').onclick = () => {
  deferPrompt()
  if (cam) return closeCamera()
  label($('cameraBtn'), '关闭摄像头')
  $('cameraBtn').setAttribute('aria-pressed', 'true')
  $('preview').hidden = false
  $('cameraStatus').textContent = '等待摄像头授权'
  cam = camera($('video'), status => $('cameraStatus').textContent = status, closeCamera, onGesture, trackFace, onSceneUpdate, onFaceSignals)
  sensors()
}
$('closeCam').onclick = () => closeCamera()
window.addEventListener('pagehide', () => {
  deferPrompt('interrupt')
  turns.clear()
  voiceParts.length = 0
  stopMic?.(false)
  stopMic = null
  active = recording = false
  closeCamera()
})

function voiceHint() {
  $('voiceHint').textContent = settings.voice === 'system'
    ? '使用 Windows 中文朗读，不支持情感指令。'
    : '情感语音在本机合成，首次加载需要一点时间。'
}

function preferences(save = true) {
  for (const key of ['proactive', 'smartPrompt', 'promptSound', 'saveMood']) $(key).checked = settings[key]
  $('voice').value = settings.voice
  voiceHint()
  $('persona').value = settings.persona
  if ($('theme')) $('theme').value = settings.theme
  stage.dataset.theme = settings.theme || 'sakura'
  $('smartPrompt').disabled = !settings.proactive
  $('promptSound').disabled = !settings.proactive || !settings.sound
  $('saveMood').disabled = !settings.remember
  $('readAloud').checked = settings.sound
  $('remember').checked = settings.remember
  $('rate').value = settings.rate
  $('rateValue').value = ['慢', '稍慢', '自然', '稍快', '快'][Math.round(settings.rate * 10) - 8]
  $('volume').querySelector('use').setAttribute('href', settings.sound ? '#sound' : '#muted')
  label($('volume'), settings.sound ? '关闭朗读' : '开启朗读')
  if (save) localStorage.setItem('bobo.settings', JSON.stringify(settings))
}

function toggleSound() {
  settings.sound = !settings.sound
  if (settings.sound) enableAudio()
  else hush()
  preferences()
  if (!$('panel').open) toast(settings.sound ? '已开启自动朗读' : '已关闭自动朗读')
}
$('volume').onclick = toggleSound
$('readAloud').onchange = toggleSound
$('rate').oninput = event => {
  settings.rate = Number(event.target.value)
  settings.rateChosen = true
  preferences()
}
for (const key of ['voice', 'persona', 'theme']) {
  if ($(key)) $(key).onchange = () => {
    if (voiceKind === 'preview') hush()
    settings[key] = $(key).value
    preferences()
  }
}
$('previewVoice').onclick = () => {
  if (voiceKind === 'preview') return hush()
  voiceHint()
  enableAudio()
  const face = { warm: 'gentle', quiet: 'calm', playful: 'joy' }[settings.persona]
  say({ text: '嗨，我是 Bobo。今天有什么想和我分享的吗？', face }, 'preview')
}
$('remember').onchange = () => {
  if (settings.remember && journal.messages.length) {
    $('remember').checked = true
    return confirmClear(true)
  }
  settings.remember = !settings.remember
  preferences()
  if (settings.remember) saveJournal()
  else localStorage.removeItem('bobo.journal')
}

function append(parent, tag, text, name) {
  const node = document.createElement(tag)
  node.textContent = text
  if (name) node.className = name
  parent.appendChild(node)
}

function showJournal() {
  $('notes').replaceChildren()
  $('messages').replaceChildren()
  if (journal.notes.length) {
    append($('notes'), 'strong', 'Bobo 记得')
    for (const note of journal.notes) append($('notes'), 'p', note)
  }
  if (!journal.messages.length) append($('messages'), 'p', '和我聊聊吧，对话会出现在这里。', 'empty')
  for (const message of [...journal.messages].reverse()) {
    const card = document.createElement('article')
    const date = new Date(message.time).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
    append(card, 'small', date + (message.local ? ' · 本地回复' : ''))
    append(card, 'p', message.user, 'mine')
    append(card, 'p', message.reply)
    $('messages').appendChild(card)
  }
  $('erase').hidden = !journal.messages.length
}

function panel(records) {
  deferPrompt()
  $('panelName').textContent = records ? '对话记录' : '设置'
  $('journal').hidden = !records
  $('preferences').hidden = records
  $('erase').hidden = true
  if (records) showJournal()
  else showMood()
  $('panel').showModal()
  $('journal').scrollTop = 0
}
$('records').onclick = () => panel(true)
$('options').onclick = () => panel(false)
$('dismiss').onclick = () => $('panel').close()
$('panel').onclick = event => {
  if (event.target !== $('panel')) return
  const rect = $('panel').getBoundingClientRect()
  if (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom) $('panel').close()
}

function confirmClear(disable) {
  queuedClear = disable
  $('confirmClear').showModal()
}
$('erase').onclick = () => confirmClear(false)
$('cancel').onclick = () => $('confirmClear').close()
function resetJournal() {
  $('confirmClear').close()
  cam?.forget()
  behavior.cancel()
  hush()
  stopMic?.(false)
  stopMic = null
  active = recording = false
  $('mic').disabled = false
  voiceParts.length = 0
  turns.clear()
  agent.dispatch('clear')
  mind.clear()
  faceUI.setSleepMode('awake')
  delete journal.mood
  delete journal.feedback
  delete journal.mind
  journal.messages.length = journal.notes.length = 0
  $('messages').replaceChildren()
  $('notes').replaceChildren()
  $('erase').hidden = true
  if (!$('journal').hidden) showJournal()
  showMood()
  bubble(welcome)
  update()
}
$('clear').onclick = () => {
  resetJournal()
  localStorage.removeItem('bobo.journal')
  if (queuedClear) settings.remember = false
  preferences()
}

// 其他页面删除记录时，同步取消本页的在途回复，避免旧对话被重新写回。
window.addEventListener('storage', ({ key, newValue }) => {
  if (key === null || (key === 'bobo.journal' && newValue === null)) resetJournal()
  if (key !== 'bobo.settings') return
  const remember = JSON.parse(newValue)?.remember !== false
  if (settings.remember === remember) return
  settings.remember = remember
  resetJournal()
  preferences(false)
})

function showMood() {
  const { user, bobo } = currentMood(agent.mood)
  const describe = state => '效价 ' + state.v.toFixed(2) + '　唤醒度 ' + state.a.toFixed(2)
  $('userVA').textContent = '你（估计）　' + describe(user)
  $('boboVA').textContent = 'Bobo　' + describe(bobo)
}

for (const key of ['proactive', 'smartPrompt', 'promptSound', 'saveMood']) {
  $(key).onchange = () => {
    settings[key] = $(key).checked
    if (!settings.proactive) agent.dispatch('interrupt')
    if (key === 'saveMood') saveJournal()
    preferences()
  }
}

document.addEventListener('visibilitychange', () => deferPrompt())
$('panel').addEventListener('close', () => {
  if (voiceKind === 'preview') hush()
  agent.dispatch('activity')
})

async function checkIn(action) {
  const last = journal.messages.at(-1)
  if (settings.smartPrompt) {
    const request = behavior.beginPrompt()
    const signal = behavior.promptSignal
    let silent = false
    try {
      const info = await context(last.user, signal, true)
      const response = await post('proactive', info, signal)
      const result = await response.json()
      // 模型可以主动选择静默。仅当服务不可用时使用本地关心语。
      if (!result.local) {
        silent = !result.response
        if (!silent) action = agent.expression(result)
      }
    } catch {
      // 服务失败时保留本地关心语，超时或被打断则丢弃。
    }
    if (!behavior.acceptPrompt(request, busy(), settings.proactive) ||
        silent || last !== journal.messages.at(-1)) return
  }
  last.reply += '\n' + action.text
  saveJournal()
  say(action, 'prompt')
}

async function runThink(event) {
  const now = Date.now()
  if (!mind.shouldThink(event, {
    busy: busy() || world.userBusy || !!behavior.gestureTimer,
    enabled: settings.proactive && settings.smartPrompt,
    feedbackScore: agent.feedback.score,
    now
  })) return
  const request = behavior.beginPrompt()
  const signal = behavior.promptSignal
  if (event?.type === 'unanswered_nudge') mind.markNudged(now)
  try {
    const dueItems = mind.dueFollowUps(now)
    const response = await post('think', {
      visual: world.summary || '',
      persona: settings.persona,
      mood: currentMood(agent.mood),
      feedback: agent.feedback,
      relationship: agent.relationship,
      recent_openings: recentOpenings(),
      history: journal.messages.slice(-8).map(({ user, reply }) => ({ user, reply })),
      notes: journal.notes,
      event,
      drives: mind.drives,
      world: world.toContext(),
      thoughts: mind.thoughts.slice(-5).map(t => t.text),
      follow_ups: dueItems.map(f => f.topic),
      impressions: mind.impressions,
      time_info: { ...currentTimeInfo(now), sleep_mode: mind.sleepMode }
    }, signal)
    const result = await response.json()
    if (result.local || !behavior.acceptPrompt(request, busy(), settings.proactive)) return
    if (result.thought) mind.addThought(result.thought, Date.now())
    if (event?.type === 'followup_due') {
      for (const f of dueItems) mind.markFollowUpAsked(f.id)
    }
    const sayProactive = (action, kind) => {
      mind.markThoughtRequested(Date.now())
      journal.messages.push({ user: '（主动开口）', reply: action.text, time: Date.now(), local: false })
      if (journal.messages.length > 100) journal.messages.shift()
      if ($('panel').open && !$('journal').hidden) showJournal()
      say(action, kind)
    }
    behavior.executeActions(result.actions, {
      faceUI, agent, mind, say: sayProactive,
      observeClosely: () => { if (cam) cam.observe(new AbortController().signal, '看看眼前发生了什么').catch(() => {}) }
    })
    saveJournal()
  } catch {
    // 思考失败静默忽略，不打扰用户
  }
}

setInterval(() => {
  if ($('panel').open && $('moods').open) showMood()
  // 开启智能思考时统一由 Mind 自主决策，避免旧版静态 checkIn 与之冲突
  if (settings.smartPrompt) return
  const action = agent.dispatch('idle', { enabled: settings.proactive, busy: busy() || !!behavior.gestureTimer })
  if (action) checkIn(action)
}, 2000)

const pageLoadedAt = Date.now()
let initialGreeted = false
let lastDriveCheckAt = 0

setInterval(() => {
  const now = Date.now()
  mind.tick({ present: !document.hidden, userMood: currentMood(agent.mood, now).user, now })
  const localAct = mind.localIdleBehavior({ present: !document.hidden, busy: busy(), now })
  if (localAct) {
    behavior.executeActions([localAct], { faceUI, agent, mind, now })
    if (localAct.tool === 'gesture' && localAct.type === 'yawn' && settings.sound) {
      backchannel.play('yawn', { volume: 0.55, cooldownMs: 60000 })
    }
  }
  if (settings.smartPrompt) {
    const due = mind.dueFollowUps(now)
    const nudge = mind.shouldNudge(now)
    const silentSec = Math.round((now - (mind.lastInteractionAt ?? now)) / 1000)
    if (due.length) runThink({ type: 'followup_due', topics: due.map(f => f.topic) })
    else if (nudge && !document.hidden) runThink(nudge)
    else if (!initialGreeted && now - pageLoadedAt >= 12000 && mind.lastInteractionAt <= pageLoadedAt && !document.hidden) {
      initialGreeted = true
      runThink({ type: 'page_opened' })
    }
    else if (visitEvent && now - mind.visits.at(-1)?.time < 45000) runThink(visitEvent)
    else if (silentSec >= 35 && !document.hidden) runThink({ type: 'user_silent', silent_seconds: silentSec })
    else if (now - lastDriveCheckAt >= 45000) {
      lastDriveCheckAt = now
      runThink({ type: 'drive_threshold' })
    }
  }
}, 5000)

preferences()
update()
