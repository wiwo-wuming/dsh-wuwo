import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { host } from './helpers.js'

const style = `
*{box-sizing:border-box}body{margin:0;background:#f8f9fb;color:#24272e;font-family:system-ui,"Microsoft YaHei",sans-serif}
main{max-width:800px;margin:48px auto;padding:0 24px}h1{font-size:24px;font-weight:600}.hint{font-size:13px;color:#787e89}
.composer-wrap{position:fixed;bottom:48px;left:50%;transform:translateX(-50%);width:min(720px,calc(100vw - 32px))}
.composer{padding:12px;border-radius:22px;background:#fff;box-shadow:0 2px 16px #0000000d;border:1px solid #e4e6eb}
textarea{display:block;resize:none;width:100%;height:72px;border:0;background:transparent;color:inherit;font:14px/1.6 inherit;outline:none}
footer{display:flex;justify-content:space-between;align-items:center}.send{border:0;border-radius:18px;background:#22262e;color:white;padding:7px 16px}
body[data-ds-dark-theme]{background:#141518;color:#ececf0}body[data-ds-dark-theme] .composer{background:#202126;border-color:#33353b}
`
test('browser interactions, gestures, layout, dark theme and reduced motion', { timeout: 90000 }, async (t) => {
  const bundle = await build({ entryPoints: [fileURLToPath(new URL('./fixture.jsx', import.meta.url))], bundle: true, external: ['/client.js'], format: 'esm', write: false, define: { 'process.env.NODE_ENV': '"development"' } })
  const client = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const html = `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>持续模式验证</title><style>${style}</style><div id="app"></div><script type="module" src="/fixture.js"></script></html>`
  // Run the real Host command handler behind the real UI components. Only the
  // DSH service boundary is mocked, including model capability metadata.
  let reasoningEffort = 'xhigh', settingsRevision = 1
  const backend = await host({ time: Date.now(), selection: { provider: 'demo', model: 'reasoner', reasoningEffort: 'high' }, config: { reasoningEffort: { get: () => reasoningEffort } } })
  backend.ctx.llm.resolveModelInfo = async (_, model) => model === 'simple' ? {} : {
    reasoning: { efforts: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((id) => ({ id })), defaultEffort: 'high' },
  }
  const server = createServer(async (req, res) => {
    if (req.url === '/settings') {
      res.setHeader('Content-Type', 'application/json')
      if (req.method === 'POST') {
        let body = ''
        for await (const chunk of req) body += chunk
        const { ops, revision } = JSON.parse(body)
        if (revision !== settingsRevision) { res.writeHead(409); res.end('{}'); return }
        reasoningEffort = ops[0].op === 'unset' ? 'xhigh' : ops[0].value
        settingsRevision++
      }
      res.end(JSON.stringify({ status: 'ready', writable: true, revision: settingsRevision, value: { reasoningEffort } }))
      return
    }
    if (req.url === '/host') {
      try {
        let body = ''
        for await (const chunk of req) body += chunk
        const { line, text, selection, activation, age } = JSON.parse(body)
        if (JSON.stringify(backend.selection) !== JSON.stringify(selection)) backend.agent.model.select(selection)
        if (backend.goal) backend.goal.activation = activation
        if (age && backend.goal) backend.mutate('edit', { createdAt: Date.now() - age })
        const result = line ? await backend.command(line.replace(/^\/persistent\s*/, '')) : (text && backend.claim(text), { kind: 'success' })
        await new Promise(resolve => setImmediate(resolve))
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ result, state: {
          persistent: backend.view,
          persistentNext: backend.projections.get('persistentNext').definition.wire.view(backend.projections.get('persistentNext').state),
          goal: backend.goal ? { goal: backend.goal, createdAt: backend.goal.createdAt, roundsStarted: backend.goal.roundsStarted } : null,
          modelSelection: { next: backend.selection },
          events: backend.events,
        } }))
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: error.message }))
      }
      return
    }
    res.setHeader('Content-Type', req.url === '/' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8')
    res.end(req.url === '/fixture.js' ? bundle.outputFiles[0].text : req.url === '/client.js' ? client : html)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge', headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  const trigger = page.locator('.pm-seat-trigger')
  const transcript = page.getByRole('region', { name: '对话记录' })
  await trigger.click()
  const slider = page.getByRole('slider')
  await slider.waitFor()
  await slider.press('Home')
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.model.reasoningEffort === 'minimal')
  await slider.press('End')
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.model.reasoningEffort === 'max')
  assert.equal(await transcript.locator('.native-command-row').count(), 0)
  assert.equal(await transcript.evaluate(el => el.childElementCount), 0)
  const particlePixels = () => page.locator('.pm-rs canvas').evaluate(canvas => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    let visible = 0, hash = 0
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i]) visible++
      hash = (Math.imul(hash, 31) + pixels[i]) | 0
    }
    return { visible, hash }
  })
  await page.waitForTimeout(350)
  const driftFrame = await particlePixels()
  assert.ok(driftFrame.visible > 20, 'highest effort draws particles on the real canvas')
  await page.waitForTimeout(120)
  assert.notEqual((await particlePixels()).hash, driftFrame.hash, 'drift particles move')
  await mkdir(new URL('../test-results/', import.meta.url), { recursive: true })
  await page.screenshot({ path: fileURLToPath(new URL('../test-results/01-max.png', import.meta.url)) })

  // Preview changes the UI during a drag. Settings persist once on release.
  const rail = await page.locator('.pm-rs').boundingBox()
  let thumb = await slider.boundingBox()
  const modelCalls = await page.evaluate(() => window.fixture.calls.filter((c) => c.type === 'command' && c.line.startsWith('/persistent next ')).length)
  await page.mouse.move(thumb.x + 14, thumb.y + 14)
  await page.mouse.down()
  await page.mouse.move(rail.x + 14, rail.y + 14, { steps: 10 })
  assert.equal(await page.evaluate(() => window.fixture.calls.filter((c) => c.type === 'command' && c.line.startsWith('/persistent next ')).length), modelCalls)
  await page.mouse.up()
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.model.reasoningEffort === 'minimal')
  assert.equal(await page.evaluate(() => window.fixture.calls.filter((c) => c.type === 'command' && c.line.startsWith('/persistent next ')).length), modelCalls + 1)

  // Cancelling a hold keeps the highest effort. Completing it arms the mode.
  await slider.press('End')
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.model.reasoningEffort === 'max')
  await page.waitForTimeout(350)
  thumb = await slider.boundingBox()
  const startX = thumb.x + 14, startY = thumb.y + 14
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 90, startY, { steps: 8 })
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.pm-rs').getAttribute('data-mode'), 'holding')
  assert.ok(await page.locator('.pm-rs-ink').isVisible())
  await page.mouse.up()
  assert.equal(await page.locator('.pm-rs').getAttribute('data-mode'), 'max')
  assert.equal(await page.evaluate(() => window.fixture.state.persistent.waiting), false)
  await page.waitForTimeout(350)
  thumb = await slider.boundingBox()
  await page.mouse.move(thumb.x + 14, thumb.y + 14)
  await page.mouse.down()
  await page.mouse.move(thumb.x + 104, thumb.y + 14, { steps: 8 })
  await page.waitForFunction(() => document.querySelector('.pm-rs')?.dataset.mode === 'infinity')
  assert.equal(await page.evaluate(() => window.fixture.state.persistent.waiting), false)
  await page.mouse.up()
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.mode === 'persistent')
  assert.equal(await page.evaluate(() => window.fixture.state.persistentNext.choice.model.reasoningEffort), 'xhigh')
  assert.equal(await page.evaluate(() => window.fixture.state.modelSelection.next.reasoningEffort), 'high')
  assert.equal(await page.locator('.pm-seat-sub').textContent(), '下次发送生效，当前任务不变')
  assert.equal(await transcript.evaluate(el => el.childElementCount), 0)
  await page.waitForTimeout(350)
  await page.waitForTimeout(1200)
  const loopFrame = await particlePixels()
  assert.ok(loopFrame.visible > driftFrame.visible * 2, 'dense infinity path covers more pixels than sparse drift')
  await page.waitForTimeout(120)
  assert.notEqual((await particlePixels()).hash, loopFrame.hash, 'infinity particles move')
  await page.screenshot({ path: fileURLToPath(new URL('../test-results/02-armed.png', import.meta.url)) })
  if (process.env.PARTICLE_PREVIEW === '1') {
    const directory = new URL('../test-results/infinity-frames/', import.meta.url)
    await mkdir(directory, { recursive: true })
    for (let frame = 0; frame < 40; frame++) {
      await page.locator('.pm-seat-card').screenshot({ path: fileURLToPath(new URL(`${frame}.png`, directory)), scale: 'css' })
      await page.waitForTimeout(100)
    }
  }

  // Dragging out of infinity, then losing focus, must discard the preview.
  const mode = () => page.locator('.pm-rs').getAttribute('data-mode')
  const choice = () => page.evaluate(() => window.fixture.state.persistentNext.choice.mode)
  const dragLeft = async () => {
    const currentRail = await page.locator('.pm-rs').boundingBox()
    const maxX = currentRail.x + startX - rail.x
    const box = await slider.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(maxX, box.y + box.height / 2, { steps: 5 })
    assert.equal(await mode(), 'max')
    assert.equal(await choice(), 'persistent')
  }
  await dragLeft()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  assert.equal(await mode(), 'infinity')
  assert.equal(await choice(), 'persistent')
  await page.waitForTimeout(250)
  await dragLeft()
  await page.mouse.up()
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.mode === 'normal')
  assert.equal(await slider.getAttribute('aria-valuenow'), '5')

  // A retreat during the countdown must cancel its deadline, even if still pressed.
  await page.waitForTimeout(250)
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 90, startY)
  assert.equal(await mode(), 'holding')
  await page.mouse.move(startX, startY)
  await page.waitForTimeout(1100)
  assert.equal(await mode(), 'max')
  await page.mouse.up()
  assert.equal(await choice(), 'normal')
  await page.getByRole('button', { name: '开启持续模式 ∞', exact: true }).click()
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.mode === 'persistent')

  // Outside click leaves the composer ready to type. A message creates a goal.
  await page.getByRole('textbox', { name: '消息' }).click()
  assert.equal(await page.locator('.pm-seat-card').count(), 0)
  assert.equal(await page.getByRole('textbox', { name: '消息' }).evaluate((el) => el === document.activeElement), true)
  await page.getByRole('textbox', { name: '消息' }).fill('优化插件并验证全部测试')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByRole('region', { name: '处理中控制' }).waitFor()
  await page.evaluate(async () => { await window.fixture.ageGoal(300000); window.fixture.setRunning(true) })
  const runningBefore = await page.evaluate(() => ({ goal: window.fixture.state.goal, persistent: window.fixture.state.persistent, selection: window.fixture.state.modelSelection }))
  assert.equal(await transcript.evaluate(el => el.childElementCount), 0)
  const elapsed = () => page.locator('.pm-pill-time').textContent()
  assert.match(await elapsed(), /^5分/)
  await trigger.click()
  for (let i = 0; i < 3; i++) {
    await slider.press('Home')
    await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.mode === 'normal')
    assert.deepEqual(await page.evaluate(() => ({ goal: window.fixture.state.goal, persistent: window.fixture.state.persistent, selection: window.fixture.state.modelSelection })), runningBefore)
    assert.match(await elapsed(), /^5分/)
    await page.getByRole('button', { name: '开启持续模式 ∞', exact: true }).click()
    await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.mode === 'persistent')
    assert.deepEqual(await page.evaluate(() => ({ goal: window.fixture.state.goal, persistent: window.fixture.state.persistent, selection: window.fixture.state.modelSelection })), runningBefore)
    assert.match(await elapsed(), /^5分/)
  }
  assert.equal(await transcript.evaluate(el => el.childElementCount), 0)
  await slider.press('End')
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.model.reasoningEffort === 'max')
  assert.equal(await page.evaluate(() => window.fixture.state.persistentNext.choice.mode), 'normal')
  await page.getByRole('textbox', { name: '消息' }).fill('按刚才选择的 max 继续')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => !window.fixture.state.persistent.active && !window.fixture.state.persistentNext.choice)
  assert.equal(await page.evaluate(() => window.fixture.state.modelSelection.next.reasoningEffort), 'max')
  assert.match(await elapsed(), /^5分/)
  assert.equal(await transcript.evaluate(el => el.childElementCount), 0)
  await page.screenshot({ path: fileURLToPath(new URL('../test-results/07-no-command-rows.png', import.meta.url)) })
  // Select persistent for the next human input, then exercise dock controls.
  await trigger.click()
  await page.getByRole('button', { name: '开启持续模式 ∞', exact: true }).click()
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.mode === 'persistent')
  await page.getByRole('textbox', { name: '消息' }).fill('继续持续任务')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => window.fixture.state.persistent.active)
  await page.locator('.pm-pill').hover()
  await page.getByRole('button', { name: '暂停目标', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.pm-pill-title')?.textContent === '已暂停')
  assert.equal(await transcript.locator('.native-command-row').count(), 1)
  assert.match(await transcript.textContent(), /paused/i)
  await page.getByRole('button', { name: '继续目标', exact: true }).click()
  await page.waitForFunction(() => window.fixture.state.persistent.active)
  await page.evaluate(() => window.fixture.setActivation('disarmed'))
  await page.getByRole('button', { name: '继续目标', exact: true }).waitFor()
  assert.equal(await page.locator('.pm-pill-title').textContent(), '已暂停')
  await page.getByRole('button', { name: '继续目标', exact: true }).click()

  // A failed mutation remains visible and recoverable.
  await page.evaluate(() => window.fixture.failNext())
  await page.getByRole('button', { name: '清除目标', exact: true }).click()
  assert.equal(await page.getByRole('alert').textContent(), 'Simulated network failure')
  assert.equal(await page.locator('.pm-pill').count(), 1)

  await trigger.click()
  await slider.press('Home')
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.mode === 'normal')
  assert.equal(await page.evaluate(() => window.fixture.state.persistent.active), true)
  await page.getByRole('button', { name: '切换模型：DeepSeek Reasoner', exact: true }).click()
  const first = page.getByRole('menuitemradio').first()
  await first.focus()
  await first.press('ArrowDown')
  assert.equal(await page.getByRole('menuitemradio').nth(1).evaluate((el) => el === document.activeElement), true)
  await page.getByRole('menuitemradio', { name: 'Model without reasoning levels' }).click()
  await page.getByRole('button', { name: '开启持续模式 ∞', exact: true }).click()
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.mode === 'persistent')
  assert.equal(await page.evaluate(() => window.fixture.state.modelSelection.next.model), 'reasoner')
  assert.equal(await page.locator('.pm-seat-title').textContent(), 'Persistent')
  await page.getByRole('dialog').getByRole('button', { name: '选择普通模式' }).click()
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.mode === 'normal')
  assert.equal(await page.evaluate(() => window.fixture.state.persistent.active), true)
  await page.getByRole('textbox', { name: '消息' }).fill('现在按已选模型继续')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => window.fixture.state.modelSelection.next.model === 'simple' && !window.fixture.state.persistent.active)
  await trigger.click()

  // The card stays inside a narrow viewport even when its trigger is on the left.
  await page.setViewportSize({ width: 320, height: 440 })
  await page.evaluate(() => { window.fixture.setSelection('reasoner', 'max'); document.body.setAttribute('data-ds-dark-theme', '') })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForTimeout(200)
  assert.equal((await particlePixels()).visible, 0, 'reduced motion clears animated particles')
  let card = await page.getByRole('dialog').boundingBox()
  assert.ok(card.x >= 7 && card.y >= 7 && card.x + card.width <= 313 && card.y + card.height <= 433, JSON.stringify(card))
  await page.screenshot({ path: fileURLToPath(new URL('../test-results/03-dark-narrow.png', import.meta.url)) })
  // With motion disabled, holding must still work without a particle loop.
  const reducedThumb = await slider.boundingBox()
  await page.mouse.move(reducedThumb.x + 14, reducedThumb.y + 14)
  await page.mouse.down()
  await page.mouse.move(319, reducedThumb.y + 14)
  await page.waitForFunction(() => document.querySelector('.pm-rs')?.dataset.mode === 'infinity', null, { timeout: 2500 })
  assert.equal((await particlePixels()).visible, 0)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  assert.equal(await mode(), 'max')
  await page.getByRole('button', { name: '切换模型：DeepSeek Reasoner', exact: true }).click()
  await page.waitForTimeout(100)
  card = await page.getByRole('dialog').boundingBox()
  assert.ok(card.x >= 7 && card.y >= 7 && card.x + card.width <= 313 && card.y + card.height <= 433, JSON.stringify(card))
  await page.screenshot({ path: fileURLToPath(new URL('../test-results/04-model-list.png', import.meta.url)) })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  assert.equal(await trigger.evaluate((el) => el === document.activeElement), true)

  // The actual bundle configuration slot persists settings through the Host
  // form boundary. A saved effort is used on the next infinity activation.
  await page.getByRole('button', { name: '插件详情', exact: true }).click()
  const select = page.getByRole('combobox', { name: '开启时的思考强度' })
  await page.waitForFunction(() => !document.querySelector('.pm-settings select')?.disabled)
  assert.equal(await select.inputValue(), 'xhigh')
  await page.waitForFunction(() => !!document.querySelector('.pm-settings option[value="ultra"]'))
  const options = await select.locator('option').evaluateAll((items) => items.map((item) => ({ value: item.value, label: item.textContent })))
  assert.ok(options.every((item) => item.label === item.value))
  assert.equal(options[0].value, 'high')
  assert.ok(options.some((item) => item.value === 'ultra'))
  assert.ok(options.every((item) => !['on', 'off', 'none', 'keep', 'default', 'minimal', 'low', 'medium', 'light'].includes(item.value)))
  await select.selectOption('high')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  assert.equal(reasoningEffort, 'high')
  assert.equal(await page.evaluate(() => window.fixture.state.modelSelection.next.reasoningEffort), 'max')
  const settingsBox = await page.locator('.pm-settings').boundingBox()
  assert.ok(settingsBox.x >= 0 && settingsBox.x + settingsBox.width <= 320)
  await page.screenshot({ path: fileURLToPath(new URL('../test-results/05-settings-narrow.png', import.meta.url)) })
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.evaluate(() => document.body.removeAttribute('data-ds-dark-theme'))
  await page.screenshot({ path: fileURLToPath(new URL('../test-results/06-settings.png', import.meta.url)) })
  await page.getByRole('button', { name: '返回对话', exact: true }).click()
  await trigger.click()
  await page.getByRole('button', { name: '开启持续模式 ∞', exact: true }).click()
  await page.waitForFunction(() => window.fixture.state.persistentNext.choice?.mode === 'persistent')
  assert.equal(await page.evaluate(() => window.fixture.state.persistentNext.choice.model.reasoningEffort), 'high')
  assert.equal(await page.evaluate(() => window.fixture.state.modelSelection.next.reasoningEffort), 'max')
  await page.getByRole('textbox', { name: '消息' }).fill('使用新的持续强度继续')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => window.fixture.state.persistent.active && window.fixture.state.modelSelection.next.reasoningEffort === 'high')

  // Reloading the page reads the saved value back from the Host. Restoring
  // xhigh explicitly saves the initial effort.
  await page.reload()
  await page.getByRole('button', { name: '插件详情', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.pm-settings select')?.value === 'high')
  await page.getByRole('button', { name: '恢复 xhigh', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.pm-settings select')?.value === 'xhigh')
  assert.equal(reasoningEffort, 'xhigh')
  assert.deepEqual(errors, [])
})
