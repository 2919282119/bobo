// 需先启动 server.py。浏览器使用临时资料、模拟摄像头和模型自带样音。
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { unlinkSync } = require('node:fs')

async function main() {
  const sample = join(tmpdir(), 'bobo-test-' + process.pid + '.wav')
  execFileSync('python', ['-B', '-c', `
import numpy as np, soundfile as sf, sys
from pathlib import Path
audio, rate = sf.read(Path.home()/'.cache/modelscope/models/iic--SenseVoiceSmall/snapshots/master/example/zh.mp3')
sf.write(sys.argv[1], np.pad(audio, (rate, 4*rate)), rate)
`, sample])
  const browser = await chromium.launch({
    channel: 'chrome', headless: true,
    args: ['--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-audio-capture=' + sample + '%noloop']
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    await page.addInitScript(() => {
      const original = AudioBufferSourceNode.prototype.stop
      window.stopped = 0
      AudioBufferSourceNode.prototype.stop = function (...args) {
        window.stopped++
        return original.apply(this, args)
      }
    })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()) })
    page.setDefaultTimeout(35000)
    const requests = [], voices = []
    page.on('response', response => {
      if (response.url().endsWith('/api/stream')) voices.push(response.status())
    })
    // 冷启动模拟麦克风可能要两秒多。用长开场白确保样音打断的是正在播放的声音。
    await page.route(/\/api\/(stream|voice)$/, route => {
      const data = route.request().postDataJSON()
      if (!requests.length) data.text = '嗨，今天过得怎么样？想和我聊聊今天发生的事情吗？我就在这里，你慢慢说。'
      return route.continue({ postData: JSON.stringify(data) })
    })
    await page.route('**/api/chat', async route => {
      const data = route.request().postDataJSON()
      requests.push(data)
      if (process.env.BOBO_LIVE && requests.length === 1) return route.continue()
      if (data.parts[0].text === '第一段' && data.parts.length === 1) {
        await new Promise(resolve => setTimeout(resolve, 1100))
        return route.fulfill({ json: { response: '过时回复' } })
      }
      await route.fulfill({ json: {
        response: '今天也很高兴见到你。', expression: 'joy', memory: '喜欢晴天'
      } })
    })
    const shot = name => process.env.BOBO_SHOTS && page.screenshot({ path: 'tests/browser/screenshots/' + name + '.png' })
    const wait = selector => page.locator(selector).waitFor()
    const send = async text => {
      await page.fill('#input', text)
      await page.press('#input', 'Enter')
    }
    await page.goto('http://127.0.0.1:8765/')
    await shot('home')
    await page.click('#robot')
    await page.click('#hello')
    await wait('#stage[data-state="talk"]')
    await page.click('#mic')
    await wait('#stage[data-state="listen"]')
    assert.equal(await page.isVisible('#stopVoice'), false)
    assert.ok(await page.evaluate(() => window.stopped >= 1))
    await wait('#stage[data-state="talk"]')
    await shot('listening')
    if (process.env.BOBO_TTS) {
      assert.deepEqual(voices, [200, 200])
      await page.waitForFunction(() => Number(document.documentElement.style.getPropertyValue('--mouth')) > .12)
    }
    console.log('语音', requests[0].parts, '回复', await page.innerText('#sentence'))
    // 浏览器采集的起点会变，记录逐字误差，校验整段时间信息。固定样音另见 test_speech.py。
    const transcript = requests[0].parts[0].text
    if (!transcript.includes('开放时间')) console.warn('样音首词有误', transcript)
    assert.match(transcript, /时间早上9点至下午5点/)
    assert.ok(Object.keys(requests[0].parts[0].scores).length >= 5)
    if (process.env.BOBO_LIVE) assert.equal(await page.locator('#status.offline').count(), 0)
    await page.click('#stopVoice')
    await page.click('#mic')
    await wait('#mic:not(.active)')
    await page.click('#volume')
    await page.click('#cameraBtn')
    await page.getByText('本机感知中').waitFor()
    await shot('camera')
    const vision = page.waitForResponse('**/api/look')
    const first = page.waitForRequest('**/api/chat')
    await send('第一段')
    await first
    await send('补充一句')
    assert.ok((await vision).ok())
    await page.getByText('今天也很高兴见到你。', { exact: true }).first().waitFor()
    assert.deepEqual(requests.at(-1).parts.map(p => p.text), ['第一段', '补充一句'])
    await page.click('#closeCam')
    assert.equal(await page.locator('#video').evaluate(node => node.srcObject), null)
    await page.waitForTimeout(1200)
    assert.equal(await page.innerText('#sentence'), '今天也很高兴见到你。')
    await page.reload()
    await page.click('#robot')
    await page.click('#records')
    await shot('journal')
    assert.equal(await page.locator('article').count(), 2)
    await page.click('#dismiss')
    await page.click('#shortcuts button:first-child')
    await page.getByText('今天也很高兴见到你。', { exact: true }).first().waitFor()
    assert.ok(requests.at(-1).notes.includes('喜欢晴天'))
    assert.equal(requests.at(-1).history.length, 2)
    await page.click('#records')
    await page.click('#erase')
    await page.click('#clear')
    await page.reload()
    await page.click('#robot')
    await page.click('#records')
    assert.equal(await page.locator('article').count(), 0)
    assert.equal(await page.innerText('#notes'), '')
    await page.click('#dismiss')
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('mobile')
    await page.click('#options')
    await page.click('#remember')
    await shot('settings')
    await page.reload()
    await page.click('#robot')
    assert.equal(await page.isChecked('#remember'), false)
    assert.deepEqual(errors, [])
    console.log('PASS 语音、朗读、摄像头、合并、跨刷新记忆、清除、设置')
  } finally {
    await browser.close()
    unlinkSync(sample)
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
