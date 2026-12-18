import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { clientComponents } from './helpers.js'

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
let frames = new Map(), frameId = 0, time = 0, reduced = false, roots = [], activationListener
globalThis.requestAnimationFrame = window.requestAnimationFrame = (cb) => { frames.set(++frameId, cb); return frameId }
globalThis.cancelAnimationFrame = window.cancelAnimationFrame = (id) => frames.delete(id)
globalThis.ResizeObserver = class { observe() {} disconnect() {} }
window.matchMedia = () => ({ matches: reduced, addEventListener() {}, removeEventListener() {} })
window.HTMLElement.prototype.getBoundingClientRect = function () {
  return { left: 0, right: 232, top: 500, bottom: 528, width: 232, height: 28 }
}
window.HTMLElement.prototype.setPointerCapture = function (id) { this.capture = id }
window.HTMLElement.prototype.hasPointerCapture = function (id) { return this.capture === id }
window.HTMLElement.prototype.releasePointerCapture = function () { this.capture = null }
window.HTMLCanvasElement.prototype.getContext = () => ({
  clearRect() {}, setTransform() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {},
  createLinearGradient: () => ({ addColorStop() {} }),
})
const components = clientComponents(React, window)
const { ModelSeat, PersistentDock, PersistentSettings, ReasoningSlider, useGoalActivation, EN } = components
const t = (key, values = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), EN[key] ?? key)
const goal = { id: 'goal-test', revision: 1, objective: 'Test objective', phase: 'active', maxGoalRounds: 10 }
const catalog = { default: { provider: 'test', model: 'model', reasoningEffort: 'high' }, groups: [
  { id: 'test', name: 'Provider', models: [{ id: 'model', name: 'Test model', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'high' } }] },
] }
function props(overrides = {}) {
  const values = {
    goal: { goal, createdAt: Date.now(), roundsStarted: 0 },
    persistent: { active: true, waiting: false, startedAt: Date.now(), budgetSeconds: 86400 },
    modelSelection: { next: catalog.default },
  }
  return {
    sessionId: 'session-test', t, useProjection: (key) => values[key], useSession: (selector) => selector({ running: false }),
    readActivation: async () => ({ ok: true, value: { ...goal, activation: 'armed' } }),
    subscribeActivation: (listener) => { activationListener = listener; return () => { activationListener = undefined } },
    runCommand: async () => ({ ok: true }), loadCatalog: async () => ({ ok: true, value: catalog }), selectModel: async () => ({ ok: true }),
    ...overrides,
  }
}
async function mount(Component, initialProps) {
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  roots.push(root)
  const render = async (next) => { await act(async () => root.render(React.createElement(Component, next))) }
  await render(initialProps)
  return { el, render }
}
const click = async (el) => { assert.ok(el, 'click target exists'); await act(async () => el.click()) }
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r }); return { promise, resolve } }
function settingsForm(initial = {}) {
  let state = { status: 'ready', writable: true, revision: 1, value: { reasoningEffort: 'xhigh' }, ...initial }
  const listeners = new Set(), mutations = []
  const form = {
    mutations,
    getSnapshot() { return state },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    update(next) { state = { ...state, ...next }; listeners.forEach((listener) => listener()) },
    async mutate(ops, revision) {
      mutations.push({ ops, revision })
      if (revision !== state.revision) return false
      form.update({ value: { reasoningEffort: ops[0].op === 'unset' ? 'xhigh' : ops[0].value }, revision: state.revision + 1 })
      return true
    },
  }
  return form
}
async function selectSetting(el, value) {
  await act(async () => {
    el.value = value
    el.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
}
afterEach(async () => {
  await act(async () => roots.forEach((root) => root.unmount()))
  roots = []
  document.body.innerHTML = ''
  frames.clear()
  reduced = false
})

test('bundle detail settings registration targets the installed plugin and durable config form', () => {
  const slots = new Map(), requested = []
  components.plugin.apply({
    effect() {},
    uiConversation: { events: { register() {} } },
    slots: { inject: (_, register) => register(), register: (options, Component) => slots.set(options.name, { options, Component }) },
    remote: { models: { catalog: () => 'model-catalog' } },
    configForms: { get: (name) => { requested.push(name); return 'durable-form' } },
  })
  const entry = slots.get('plugins.bundle.config')
  assert.equal(entry.options.key, '@local/dsh-persistent-mode')
  const injected = entry.options.inject()
  assert.equal(injected.form, 'durable-form')
  assert.equal(injected.loadCatalog(), 'model-catalog')
  assert.deepEqual(requested, ['persistent-mode'])
  assert.equal(entry.Component, PersistentSettings)
})

test('internal command errors decode into readable client feedback while ordinary results stay intact', async () => {
  const slots = new Map()
  let outcome
  components.plugin.apply({
    effect() {}, uiConversation: { events: { register() {} } },
    slots: { inject: (_, register) => register(), register: (options, Component) => slots.set(options.name, { options, Component }) },
    remote: { commands: { execute: async () => ({ ok: true, value: { result: outcome } }) } },
  })
  const { runCommand } = slots.get('conversation.input.model').options.inject('session-test')
  outcome = { kind: 'error', text: JSON.stringify({ kind: 'persistent-next-error/v1', message: 'The selected reasoning effort is not supported by this model' }) }
  assert.deepEqual(await runCommand('/persistent next {}'), { ok: false, text: 'The selected reasoning effort is not supported by this model' })
  outcome = { kind: 'success', text: JSON.stringify({ kind: 'persistent-next/v1', choice: { mode: 'persistent', model: { provider: 'test', model: 'reasoner' } }, note: 'The requested effort is unavailable.' }) }
  assert.deepEqual(await runCommand('/persistent next {}'), { ok: true, text: 'The requested effort is unavailable.' })
  outcome = { kind: 'success', text: 'Persistent mode paused.' }
  assert.deepEqual(await runCommand('/persistent off'), { ok: true, text: 'Persistent mode paused.' })
})

test('settings show raw IDs and initially select xhigh and only persist changes after saving', async () => {
  const form = settingsForm()
  const { el } = await mount(PersistentSettings, { form, t })
  const select = el.querySelector('select')
  assert.equal(select.value, 'xhigh')
  assert.deepEqual([...select.options].map((option) => [option.value, option.textContent]), [['high', 'high'], ['xhigh', 'xhigh'], ['max', 'max']])
  assert.equal(el.querySelector('label').htmlFor, select.id)
  assert.equal(el.querySelector('button').disabled, true)
  await selectSetting(select, 'max')
  assert.equal(form.mutations.length, 0)
  await click(el.querySelector('button'))
  assert.deepEqual(form.mutations, [{ ops: [{ op: 'set', path: ['reasoningEffort'], value: 'max' }], revision: 1 }])
  assert.equal(form.getSnapshot().value.reasoningEffort, 'max')
  assert.match(el.querySelector('[role="status"]').textContent, /Saved/)
})

test('restore xhigh explicitly persists xhigh', async () => {
  const form = settingsForm({ value: { reasoningEffort: 'max' } })
  const { el } = await mount(PersistentSettings, { form, t })
  await click(el.querySelectorAll('button')[1])
  assert.equal(el.querySelectorAll('button')[1].textContent, 'Restore xhigh')
  assert.deepEqual(form.mutations[0].ops[0], { op: 'set', path: ['reasoningEffort'], value: 'xhigh' })
  assert.equal(el.querySelector('select').value, 'xhigh')
})

test('loading, unavailable and read-only settings disable changes', async () => {
  const form = settingsForm({ status: 'loading', writable: false, value: undefined })
  const { el } = await mount(PersistentSettings, { form, t })
  assert.match(el.textContent, /Loading settings/)
  assert.equal(el.querySelector('select').disabled, true)
  await act(async () => form.update({ status: 'unavailable' }))
  assert.match(el.textContent, /unavailable/)
  await act(async () => form.update({ status: 'ready', value: { reasoningEffort: 'high' } }))
  assert.match(el.textContent, /read-only/)
  assert.ok([...el.querySelectorAll('button')].every((button) => button.disabled))
})

test('failed settings save retains the selected effort and supports retry', async () => {
  const form = settingsForm()
  const mutate = form.mutate
  form.mutate = async () => false
  const { el } = await mount(PersistentSettings, { form, t })
  await selectSetting(el.querySelector('select'), 'high')
  await click(el.querySelector('button'))
  assert.match(el.querySelector('[role="alert"]').textContent, /Save failed/)
  assert.equal(el.querySelector('select').value, 'high')
  form.mutate = mutate
  await click(el.querySelector('button'))
  assert.equal(form.getSnapshot().value.reasoningEffort, 'high')
})

test('settings preserve concurrent edits by submitting the revision from when editing began', async () => {
  const form = settingsForm()
  const { el } = await mount(PersistentSettings, { form, t, loadCatalog: async () => ({ ok: true, value: catalog }) })
  await selectSetting(el.querySelector('select'), 'high')
  await act(async () => form.update({ revision: 2, value: { reasoningEffort: 'low' } }))
  await click(el.querySelector('button'))
  assert.equal(form.mutations[0].revision, 1)
  assert.equal(form.getSnapshot().value.reasoningEffort, 'low')
  assert.ok(el.querySelector('[role="alert"]'))
  await click(el.querySelector('button'))
  assert.equal(form.getSnapshot().value.reasoningEffort, 'high')
  assert.equal(form.mutations[1].revision, 2)
})

test('settings display network errors and prevent duplicate saves while a write is pending', async () => {
  const form = settingsForm(), pending = deferred()
  let writes = 0
  form.mutate = () => { writes++; return pending.promise }
  const { el } = await mount(PersistentSettings, { form, t })
  await selectSetting(el.querySelector('select'), 'max')
  await click(el.querySelector('button'))
  await click(el.querySelector('button'))
  assert.equal(writes, 1)
  assert.equal(el.querySelector('select').disabled, true)
  await act(async () => pending.resolve(false))
  form.mutate = async () => { throw new Error('Connection lost') }
  await click(el.querySelector('button'))
  assert.equal(el.querySelector('[role="alert"]').textContent, 'Connection lost')
})

test('settings start at high and exclude lower efforts and controls from the catalog', async () => {
  const ids = ['high', 'xhigh', 'max', 'u', 'ultra', 'extra_high', 'minimal', 'low', 'medium', 'light', ' LOW ', 'on', 'off', 'none', 'keep', 'default', '', '  ', 'OFF', 'u']
  const loadCatalog = async () => ({ ok: true, value: { groups: [{ models: [
    { reasoning: { efforts: ids.map((id) => ({ id, name: 'Translated name' })) } }, {},
  ] }] } })
  const form = settingsForm()
  const { el } = await mount(PersistentSettings, { form, loadCatalog, t })
  const select = el.querySelector('select')
  assert.deepEqual([...select.options].map((option) => option.value), ['high', 'xhigh', 'extra_high', 'max', 'u', 'ultra'])
  assert.ok([...select.options].every((option) => option.textContent === option.value))
  await selectSetting(select, 'ultra')
  await click(el.querySelector('button'))
  assert.equal(form.getSnapshot().value.reasoningEffort, 'ultra')
})

test('legacy control and lower-effort settings display xhigh and reset writes xhigh', async () => {
  for (const value of ['keep', 'default', 'on', 'off', 'none', '', 'minimal', 'low', 'medium', 'light', ' LOW ']) {
    const form = settingsForm({ value: { reasoningEffort: value } })
    const { el } = await mount(PersistentSettings, { form, t })
    assert.equal(el.querySelector('select').value, 'xhigh')
    assert.equal(el.querySelector('option[value="' + value + '"]'), null)
    await click(el.querySelectorAll('button')[1])
    assert.equal(form.getSnapshot().value.reasoningEffort, 'xhigh')
  }
})

test('unavailable catalog preserves common and saved custom IDs without inventing choices', async () => {
  for (const loadCatalog of [async () => { throw new Error('offline') }, async () => ({ ok: false })]) {
    const form = settingsForm({ value: { reasoningEffort: 'provider_effort' } })
    const { el } = await mount(PersistentSettings, { form, loadCatalog, t })
    assert.deepEqual([...el.querySelector('select').options].map((option) => option.value), ['high', 'xhigh', 'max', 'provider_effort'])
    assert.equal(el.querySelector('select').value, 'provider_effort')
  }
})

test('a late catalog response cannot replace the latest catalog choices', async () => {
  const pending = deferred(), form = settingsForm()
  const { el, render } = await mount(PersistentSettings, { form, t, loadCatalog: () => pending.promise })
  await render({ form, t, loadCatalog: async () => ({ ok: true, value: { groups: [{ models: [{ reasoning: { efforts: [{ id: 'ultra' }] } }] }] } }) })
  await act(async () => pending.resolve({ ok: true, value: { groups: [{ models: [{ reasoning: { efforts: [{ id: 'stale' }] } }] }] } }))
  assert.ok(el.querySelector('option[value="ultra"]'))
  assert.equal(el.querySelector('option[value="stale"]'), null)
})

test('live activation event takes precedence over an older RPC response', async () => {
  const pending = deferred()
  function Probe(p) { return React.createElement('output', null, useGoalActivation(p.readActivation, p.subscribeActivation, p.sessionId, goal, false) ?? 'unknown') }
  const p = props({ readActivation: () => pending.promise })
  const { el } = await mount(Probe, p)
  await act(async () => activationListener({ ...goal, activation: 'disarmed' }))
  assert.equal(el.textContent, 'disarmed')
  await act(async () => pending.resolve({ ok: true, value: { ...goal, activation: 'armed' } }))
  assert.equal(el.textContent, 'disarmed')
})

test('activation RPC for another goal revision is ignored', async () => {
  const { el } = await mount(PersistentDock, props({ readActivation: async () => ({ ok: true, value: { ...goal, revision: 2, activation: 'armed' } }) }))
  assert.equal(el.querySelector('.pm-pill').dataset.level, '0')
})

test('disarmed active goal shows resume and resumes persistent mode', async () => {
  const commands = []
  const { el } = await mount(PersistentDock, props({
    readActivation: async () => ({ ok: true, value: { ...goal, activation: 'disarmed' } }),
    runCommand: async (line) => { commands.push(line); return { ok: true } },
  }))
  assert.match(el.textContent, /Paused/)
  await click(el.querySelector('[aria-label="Resume goal"]'))
  assert.deepEqual(commands, ['/persistent resume'])
})

test('failed clear keeps the goal visible and displays the error', async () => {
  const { el } = await mount(PersistentDock, props({ runCommand: async () => ({ ok: false, text: 'Network unavailable' }) }))
  await click(el.querySelector('[aria-label="Clear goal"]'))
  assert.ok(el.querySelector('.pm-pill'))
  assert.equal(el.querySelector('[role="alert"]').textContent, 'Network unavailable')
})

test('model without reasoning levels still exposes persistent mode', async () => {
  const noEfforts = { default: { provider: 'other', model: 'simple' }, groups: [{ id: 'other', models: [{ id: 'simple', name: 'Simple model' }] }] }
  // A fresh factory gets a separate catalog cache, just like a fresh page.
  const { ModelSeat: Seat } = clientComponents(React, window)
  const p = props({ useProjection: (key) => key === 'modelSelection' ? { next: noEfforts.default } : null, loadCatalog: async () => ({ ok: true, value: noEfforts }) })
  const { el } = await mount(Seat, p)
  await click(el.querySelector('.pm-seat-trigger'))
  assert.ok(el.querySelector('[aria-label="Engage persistent mode ∞"]'))
})

test('clicking the composer outside the popover preserves composer focus', async () => {
  const { el } = await mount(ModelSeat, props())
  await click(el.querySelector('.pm-seat-trigger'))
  const input = document.createElement('input')
  document.body.append(input)
  await act(async () => {
    input.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }))
    input.focus()
    const batch = [...frames.values()]
    frames.clear()
    batch.forEach((cb) => cb(time))
  })
  assert.equal(document.activeElement, input)
})

test('Escape closes the popover and restores focus to its trigger', async () => {
  const { el } = await mount(ModelSeat, props())
  await click(el.querySelector('.pm-seat-trigger'))
  await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await act(async () => { const batch = [...frames.values()]; frames.clear(); batch.forEach((cb) => cb(time)) })
  assert.equal(el.querySelector('.pm-seat-card'), null)
  assert.equal(document.activeElement, el.querySelector('.pm-seat-trigger'))
})

test('slider maps the rail endpoints and midpoint to ordinary stops, including single-level models', () => {
  for (const width of [144, 232, 400]) {
    const layout = components.sliderLayout(width, 5)
    assert.equal(layout.pick(-20), 0)
    assert.equal(layout.pick(layout.max / 2), 2)
    assert.equal(layout.pick(width * 2), 4)
    assert.ok(layout.max < layout.enter && layout.enter > layout.end)
    assert.ok(layout.max < layout.exit && layout.exit < layout.enter)
    assert.equal(components.sliderLayout(width, 1).pick(0), 0)
    assert.equal(components.sliderLayout(width, 1).pick(width), 0)
  }
})

test('a pull stays bounded and the hold target remains reachable near the screen edge', () => {
  const rail = components.sliderLayout(230, 6, 40)
  assert.equal(rail.enter, rail.max + 40)
  assert.equal(rail.position(6), rail.end)
  assert.equal(rail.position(5), rail.max)
  let previous = 0
  for (let x = -10; x < 500; x++) {
    const current = rail.follow(x)
    assert.ok(current >= previous && current < rail.end)
    previous = current
  }
  assert.equal(previous, rail.follow(rail.enter))
})

test('two resting discs form one continuous path during pull and settle into one circle', () => {
  const { liquidPath } = components
  const pieces = path => path.split('M').length - 1
  assert.equal(pieces(liquidPath(14, 49, 16, 14)), 2)
  assert.equal(pieces(liquidPath(28, 49, 15.6, 14)), 1)
  assert.equal(pieces(liquidPath(49, 49, 14, 14)), 1)
  for (let x = 14; x <= 49; x += .125) {
    const path = liquidPath(x, 49, 14, 14)
    assert.doesNotMatch(path, /Infinity|NaN|undefined/)
    assert.ok(path.endsWith('Z'))
  }
})

test('lock motion travels forward, expands, recoils and returns to the resting radius', () => {
  const { lockPose } = components
  assert.deepEqual(lockPose(0), { travel: 0, swell: 0 })
  assert.ok(lockPose(90).swell > 3)
  assert.ok(lockPose(190).swell < 0)
  let last = 0
  for (let ms = 0; ms < 500; ms++) {
    const { travel, swell } = lockPose(ms)
    assert.ok(travel >= last && travel <= 1)
    assert.ok(Math.abs(swell) < 4)
    last = travel
  }
  assert.equal(last, 1)
  assert.ok(Math.abs(lockPose(500).swell) < 1e-8)
})

test('a cancelled pointer releases capture, clears preview and ignores subsequent up', async () => {
  const changes = [], previews = []
  const { el } = await mount(ReasoningSlider, {
    levels: [{ id: 'high' }, { id: 'max' }], value: 0, preview: null, t,
    onPreview: x => previews.push(x), onChange: x => changes.push(x),
  })
  const rail = el.querySelector('.pm-rs')
  const send = async (type, clientX) => act(async () => {
    rail.dispatchEvent(new window.PointerEvent(type, { pointerId: 8, isPrimary: true, bubbles: true, clientX }))
  })
  await send('pointerdown', 100)
  await send('pointermove', 280)
  assert.equal(previews.at(-1), 'holding')
  await send('pointercancel', 240)
  assert.equal(rail.hasPointerCapture(8), false)
  assert.equal(previews.at(-1), null)
  await send('pointerup', 240)
  assert.deepEqual(changes, [])
})

test('ordinary effort settles without a perpetual animation loop and unmount cancels frames', async () => {
  const p = { levels: [{ id: 'low' }, { id: 'high' }], value: 0, preview: null, onPreview() {}, onChange() {}, t }
  await mount(ReasoningSlider, p)
  await act(async () => {
    for (let i = 0; i < 100 && frames.size; i++) {
      time += 16
      const batch = [...frames.values()]
      frames.clear()
      batch.forEach((cb) => cb(time))
    }
  })
  assert.equal(frames.size, 0)
})

test('reduced motion does not keep particle frames running', async () => {
  reduced = true
  await mount(ReasoningSlider, { levels: [{ id: 'high' }], value: 1, preview: null, onPreview() {}, onChange() {}, t })
  await act(async () => { const batch = [...frames.values()]; frames.clear(); batch.forEach((cb) => cb(time += 16)) })
  assert.equal(frames.size, 0)
})

test('particle animation suspends while the document is hidden and releases frames on unmount', async () => {
  await mount(ReasoningSlider, { levels: [{ id: 'high' }], value: 1, preview: null, onPreview() {}, onChange() {}, t })
  assert.ok(frames.size > 0)
  await act(async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new window.Event('visibilitychange'))
  })
  assert.equal(frames.size, 0)
  await act(async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    document.dispatchEvent(new window.Event('visibilitychange'))
  })
  assert.ok(frames.size > 0)
  await act(async () => roots.forEach((root) => root.unmount()))
  roots = []
  assert.equal(frames.size, 0)
})

test('changing session invalidates activation before the next read finishes', async () => {
  const pending = deferred()
  function Probe(p) { return React.createElement('output', null, useGoalActivation(p.readActivation, p.subscribeActivation, p.sessionId, goal, false) ?? 'unknown') }
  const p = props()
  const { el, render } = await mount(Probe, p)
  assert.equal(el.textContent, 'armed')
  await render({ ...p, sessionId: 'session-other', readActivation: () => pending.promise })
  assert.equal(el.textContent, 'unknown')
})

test('client registration remounts session-owned UI when the session changes', async () => {
  const slots = new Map()
  const { plugin } = clientComponents(React, window)
  plugin.apply({
    effect() {}, locale: { register() {} },
    uiConversation: { events: { register() {} } },
    slots: { inject: (_, register) => register(), register: (options, Component) => slots.set(options.name, Component) },
  })
  const pending = deferred()
  const p = props({ runCommand: () => pending.promise })
  const { el, render } = await mount(slots.get('conversation.input.dock'), p)
  await click(el.querySelector('[aria-label="Clear goal"]'))
  assert.equal(el.querySelector('[aria-label="Clear goal"]').disabled, true)
  await render({ ...p, sessionId: 'session-other' })
  assert.equal(el.querySelector('[aria-label="Clear goal"]').disabled, false)
  await act(async () => pending.resolve({ ok: false, text: 'Error from old session' }))
  assert.equal(el.querySelector('[role="alert"]'), null)
})

test('initial catalog failure leaves the trigger enabled so loading can be retried', async () => {
  const { ModelSeat: Seat } = clientComponents(React, window)
  let calls = 0
  const { el } = await mount(Seat, props({
    useProjection: () => null,
    loadCatalog: async () => ++calls === 1 ? { ok: false, error: { message: 'offline' } } : { ok: true, value: catalog },
  }))
  assert.equal(el.querySelector('.pm-seat-trigger').disabled, false)
  await click(el.querySelector('.pm-seat-trigger'))
  assert.equal(calls, 2)
  assert.ok(el.querySelector('[role="slider"]'))
})

test('catalog cache deduplicates fresh reads and refreshes after expiry', async (context) => {
  const { ModelSeat: Seat } = clientComponents(React, window)
  let calls = 0
  const { el } = await mount(Seat, props({ loadCatalog: async () => { calls++; return { ok: true, value: catalog } } }))
  await click(el.querySelector('.pm-seat-trigger'))
  assert.equal(calls, 1)
  await click(el.querySelector('.pm-seat-trigger'))
  const now = Date.now()
  context.mock.method(Date, 'now', () => now + 61000)
  await click(el.querySelector('.pm-seat-trigger'))
  assert.equal(calls, 2)
})

test('connection reset refreshes process-local activation without a goal revision change', async () => {
  let reset, reads = 0
  function Probe(p) { return React.createElement('output', null, useGoalActivation(p.readActivation, p.subscribeActivation, p.sessionId, goal, false, p.subscribeReset) ?? 'unknown') }
  const { el } = await mount(Probe, props({
    readActivation: async () => ({ ok: true, value: { ...goal, activation: ++reads === 1 ? 'armed' : 'disarmed' } }),
    subscribeReset: (listener) => { reset = listener; return () => { reset = undefined } },
  }))
  assert.equal(el.textContent, 'armed')
  assert.equal(typeof reset, 'function')
  await act(async () => reset())
  assert.equal(el.textContent, 'disarmed')
})

test('composer changes stage a preference without changing the live goal or model', async () => {
  const calls = []
  const values = { goal: { goal, createdAt: Date.now() - 300000, roundsStarted: 2 }, persistent: { active: true, waiting: false, startedAt: Date.now() - 300000, budgetSeconds: 86400 }, modelSelection: { next: catalog.default }, persistentNext: { choice: null } }
  const { el } = await mount(ModelSeat, props({ useProjection: key => values[key], useSession: selector => selector({ running: true }), runCommand: async line => { calls.push(line); return { ok: true } }, selectModel: async value => { calls.push(value); return { ok: true } } }))
  await click(el.querySelector('.pm-seat-trigger'))
  await act(async () => el.querySelector('[role="slider"]').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true })))
  assert.equal(calls.length, 1)
  assert.match(calls[0], /^\/persistent next /)
  assert.deepEqual(JSON.parse(calls[0].replace('/persistent next ', '')), { mode: 'normal', model: { provider: 'test', model: 'model', reasoningEffort: 'low' } })
  assert.equal(values.persistent.active, true)
  assert.equal(values.modelSelection.next.reasoningEffort, 'high')
})

test('goal clock has the same origin when persistent mode changes', async () => {
  const values = { goal: { goal, createdAt: Date.now() - 300000, roundsStarted: 2 }, persistent: { active: false, waiting: false, startedAt: null, budgetSeconds: 86400 } }
  const p = props({ useProjection: key => values[key] })
  const { el, render } = await mount(PersistentDock, p)
  const before = el.querySelector('.pm-pill-time').textContent
  assert.match(before, /^5m /)
  values.persistent = { ...values.persistent, active: true, startedAt: Date.now() }
  await render({ ...p })
  assert.equal(el.querySelector('.pm-pill-time').textContent, before)
})

test('staged hint survives remount and a failed new choice keeps the saved selection', async () => {
  const values = { goal: { goal, createdAt: Date.now() - 300000 }, persistent: { active: true, startedAt: Date.now() - 300000 }, modelSelection: { next: catalog.default }, persistentNext: { choice: { id: 'saved', mode: 'normal', model: { provider: 'test', model: 'model', reasoningEffort: 'high' } } } }
  const calls = []
  const p = props({ useProjection: key => values[key], runCommand: async line => { calls.push(line); return { ok: false, text: 'Saving failed' } } })
  const { el } = await mount(ModelSeat, p)
  await click(el.querySelector('.pm-seat-trigger'))
  assert.match(el.querySelector('[role="status"]').textContent, /next message/)
  await act(async () => el.querySelector('[role="slider"]').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true })))
  assert.equal(calls.length, 1)
  assert.equal(el.querySelector('[role="alert"]').textContent, 'Saving failed')
  assert.equal(el.querySelector('.pm-seat-title').textContent, 'High')
  const remount = await mount(ModelSeat, p)
  await click(remount.el.querySelector('.pm-seat-trigger'))
  assert.match(remount.el.querySelector('[role="status"]').textContent, /next message/)
  assert.equal(remount.el.querySelector('.pm-seat-title').textContent, 'High')
})
