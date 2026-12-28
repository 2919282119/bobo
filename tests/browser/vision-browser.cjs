// 直接加载 web/ 下的页面，使用 Chrome 模拟摄像头和模拟接口，无需启动 Python。
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { join } = require('node:path')

async function run() {
  const browser = await chromium.launch({
    channel: 'chrome', headless: true,
    args: ['--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    const errors = [], frames = [], chats = []
    const answers = ['有 2 个人', '伸出了 3 根手指', '手里拿着水杯']
    const late = Promise.withResolvers()
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const file = new URL(route.request().url()).pathname.slice(1) || 'index.html'
      if (!/^\w+\.(html|css|m?js|png)$/.test(file)) return route.abort()
      return route.fulfill({ path: join(__dirname, '../../web', file) })
    })
    await page.route('**/api/look', route => route.fulfill({ json: { visual: '' } }))
    await page.route('**/api/see', async route => {
      frames.push(route.request().postDataJSON())
      const answer = answers[frames.length - 1] ?? await late.promise
      await route.fulfill({ json: { visual: '本次看图：' + answer } })
    })
    await page.route('**/api/chat', route => {
      const data = route.request().postDataJSON()
      chats.push(data)
      return route.fulfill({ json: { response: data.visual || '普通回复' } })
    })
    async function send(text) {
      await page.fill('#input', text)
      await page.press('#input', 'Enter')
    }

    let target = [.2, .4]
    await page.route('**/api/gaze', route => route.fulfill({ body: JSON.stringify(target) }))
    await page.goto('http://127.0.0.1:8765/')
    assert.equal(await page.isVisible('#composer'), false)
    assert.equal(await page.locator('#stage img').count(), 0)
    assert.equal(await page.locator('.eyes').count(), 2)
    await page.mouse.move(880, 300)
    assert.ok(await page.evaluate(() => parseFloat(document.querySelector('#stage').style.getPropertyValue('--gx')) > 0))
    await page.screenshot({ path: 'tests/browser/screenshots/electronic.png' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: 'tests/browser/screenshots/electronic-mobile.png' })
    await page.keyboard.press('Enter')
    assert.equal(await page.isVisible('#composer'), true)
    await page.keyboard.press('Escape')
    assert.equal(await page.isVisible('#composer'), false)
    await page.click('#robot')
    await page.click('#volume')
    await send('画面中有几个人？')
    await page.locator('#sentence').filter({ hasText: '摄像头未开启' }).waitFor()
    assert.equal(frames.length, 0)
    await page.click('#cameraBtn')
    await page.getByText('本机感知中').waitFor()
    await page.click('#robot')
    await page.waitForFunction(() => parseFloat(document.querySelector('#stage').style.getPropertyValue('--gx')) < 0,
      undefined, { timeout: 3000 })
    await page.getByRole('button', { name: '摄像头 · 查看' }).click()
    await page.getByText('跟随中', { exact: true }).waitFor()
    await page.waitForFunction(() => document.querySelector('.look').getCTM().e <
      document.querySelector('.eyes').getCTM().e - 5)
    target = [.8, .4]
    await page.waitForFunction(() => document.querySelector('.look').getCTM().e >
      document.querySelector('.eyes').getCTM().e + 5)
    target = null
    await page.getByText('未检测到人脸', { exact: true }).waitFor()
    const video = page.locator('#video')
    for (const [i, question] of ['视频里面有几个人？', '手指比的是几？', '我手里拿的是什么？'].entries()) {
      await video.evaluate(v => new Promise(resolve => v.requestVideoFrameCallback(() => resolve())))
      await send(question)
      await page.locator('#sentence').filter({ hasText: answers[i] }).waitFor()
      assert.equal(frames[i].question, question)
      assert.match(frames[i].image, /^\/9j\//)
    }
    assert.equal(new Set(frames.map(frame => frame.image)).size, 3)
    await send('今天心情很好')
    await page.getByText('普通回复', { exact: true }).waitFor()
    assert.equal(frames.length, 3)
    assert.equal(chats.at(-1).visual, '')

    // 关摄像头时问答还在进行。迟到的数字不能出现在下一次回复里。
    const track = await video.evaluateHandle(v => v.srcObject.getVideoTracks()[0])
    const sent = page.waitForRequest('**/api/see')
    await send('我比了几根手指？')
    const request = await sent
    const aborted = page.waitForEvent('requestfailed', req => req === request)
    await page.click('#closeCam')
    late.resolve('过时的 5 根手指')
    await aborted
    await page.locator('#sentence').filter({ hasText: '无法确认' }).waitFor()
    assert.equal(await track.evaluate(t => t.readyState), 'ended')
    assert.equal(await video.evaluate(v => v.srcObject), null)
    assert.doesNotMatch(JSON.stringify(chats), /过时的|"image"|base64|\/9j\//)
    assert.deepEqual(errors, [])
    console.log('PASS 模拟摄像头、人数、手势、物品、普通聊天、关闭时取消和图像隔离')
  } finally {
    await browser.close()
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
