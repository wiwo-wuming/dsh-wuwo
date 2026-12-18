import test from 'node:test'
import assert from 'node:assert/strict'
import { host } from './helpers.js'
import { Config } from '../index.js'
import z from '@deepseek-ai/schemastery'

test('settings expose a live xhigh initial value and accept provider-specific effort IDs', () => {
  assert.equal(Config({}).reasoningEffort.get(), 'xhigh')
  assert.equal(Config({ reasoningEffort: 'ultra' }).reasoningEffort.get(), 'ultra')
  assert.equal(Config.dict.reasoningEffort.meta.volatile, true)
  assert.equal(new z(Config.toJSON())({}).reasoningEffort.get(), 'xhigh')
})

test('entering infinity selects XHigh before a goal is created', async () => {
  const h = await host()
  assert.equal((await h.command('on')).kind, 'success')
  assert.equal(h.selection.reasoningEffort, 'xhigh')
  h.claim('use XHigh from the first round')
  assert.equal(h.view.active, true)
  assert.ok(h.events.findIndex((e) => e.type === 'model/selection') < h.events.findIndex((e) => e.type === 'goal/change'))
})

test('direct start and resume also apply the configured effort before goal changes', async () => {
  const h = await host({ config: Config({ reasoningEffort: 'max' }) })
  await h.command('on objective')
  assert.equal(h.selection.reasoningEffort, 'max')
  assert.equal(h.view.active, true)
  await h.command('off')
  h.agent.model.select({ ...h.selection, reasoningEffort: 'low' })
  await h.command('resume')
  assert.equal(h.selection.reasoningEffort, 'max')
  assert.equal(h.view.active, true)
})

test('a live settings edit applies on the next activation', async () => {
  let effort = 'high'
  const h = await host({ config: { reasoningEffort: { get: () => effort } } })
  await h.command('objective')
  assert.equal(h.selection.reasoningEffort, 'high')
  effort = 'max'
  assert.equal(h.selection.reasoningEffort, 'high')
  await h.command('off')
  await h.command('resume')
  assert.equal(h.selection.reasoningEffort, 'max')
})

test('legacy control values and empty values use xhigh on activation', async () => {
  for (const effort of ['keep', 'default', 'on', 'off', 'none', '', '  ', 'OFF']) {
    const h = await host({ config: Config({ reasoningEffort: effort }) })
    assert.equal((await h.command('objective')).kind, 'success', effort)
    assert.equal(h.selection.reasoningEffort, 'xhigh', effort)
    assert.equal(h.view.active, true, effort)
  }
})

test('saved lower efforts use xhigh when starting and resuming persistent mode', async () => {
  for (const effort of ['minimal', 'low', 'medium', 'light', ' LOW ']) {
    const h = await host({ config: Config({ reasoningEffort: effort }) })
    assert.equal((await h.command('objective')).kind, 'success', effort)
    assert.equal(h.selection.reasoningEffort, 'xhigh', effort)
    await h.command('off')
    h.agent.model.select({ ...h.selection, reasoningEffort: 'low' })
    assert.equal((await h.command('resume')).kind, 'success', effort)
    assert.equal(h.selection.reasoningEffort, 'xhigh', effort)
  }
})

test('provider-specific IDs are validated against the exact active model', async () => {
  for (const effort of ['u', 'ultra']) {
    const config = Config({ reasoningEffort: effort })
    const h = await host({ config, modelInfo: { reasoning: { efforts: [{ id: effort }] } } })
    assert.equal((await h.command('objective')).kind, 'success')
    assert.equal(h.selection.reasoningEffort, effort)
    const unsupported = await host({ config })
    const result = await unsupported.command('objective')
    assert.equal(result.kind, 'success')
    assert.equal(unsupported.selection.reasoningEffort, 'medium')
    assert.match(result.text, /not supported/)
  }
})

test('unsupported XHigh and models without reasoning keep their original selection', async () => {
  for (const modelInfo of [{}, { reasoning: { efforts: [{ id: 'high' }], defaultEffort: 'high' } }]) {
    const h = await host({ modelInfo })
    const result = await h.command('objective')
    assert.equal(result.kind, 'success')
    assert.equal(h.selection.reasoningEffort, 'medium')
    assert.equal(h.view.active, true)
    assert.match(result.text, /xhigh.*not supported/i)
  }
})

test('metadata lookup failure cannot start a goal or change effort', async () => {
  const h = await host()
  h.ctx.llm.resolveModelInfo = async () => { throw new Error('model metadata unavailable') }
  const result = await h.command('objective')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /model metadata unavailable/)
  assert.equal(h.goal, undefined)
  assert.equal(h.selection.reasoningEffort, 'medium')
  assert.equal(h.view.waiting, false)
})

test('pausing during a slow activation prevents a late activation or effort change', async () => {
  const h = await host()
  let release
  h.ctx.llm.resolveModelInfo = () => new Promise((resolve) => { release = resolve })
  const start = h.command('objective')
  await h.command('off')
  release({ reasoning: { efforts: [{ id: 'xhigh' }] } })
  assert.equal((await start).kind, 'error')
  assert.equal(h.goal, undefined)
  assert.equal(h.view.waiting, false)
  assert.equal(h.selection.reasoningEffort, 'medium')
})

test('a model changed during activation is preserved and activation asks for a retry', async () => {
  const h = await host()
  let release
  h.ctx.llm.resolveModelInfo = () => new Promise((resolve) => { release = resolve })
  const start = h.command('objective')
  h.agent.model.select({ provider: 'other', model: 'simple' })
  release({ reasoning: { efforts: [{ id: 'xhigh' }] } })
  assert.equal((await start).kind, 'error')
  assert.deepEqual(h.selection, { provider: 'other', model: 'simple' })
  assert.equal(h.goal, undefined)
})

test('invalid resume and read-only controls do not change effort', async () => {
  const h = await host()
  assert.equal((await h.command('resume')).kind, 'error')
  await h.command('status')
  await h.command('off')
  assert.equal(h.selection.reasoningEffort, 'medium')
})

test('a failing overlapping edit cannot prevent a direct start from engaging the policy', async () => {
  const h = await host()
  const [start, edit] = await Promise.all([h.command('objective'), h.command('edit replacement')])
  assert.equal(start.kind, 'success')
  assert.equal(edit.kind, 'error')
  assert.equal(h.view.active, true)
  assert.equal(h.goal.objective, 'objective')
})

test('an aborted activation leaves the goal and model untouched', async () => {
  const h = await host()
  let release
  h.ctx.llm.resolveModelInfo = () => new Promise((resolve) => { release = resolve })
  const start = h.command('objective')
  h.ctx.agents.get = () => undefined
  release({ reasoning: { efforts: [{ id: 'xhigh' }] } })
  assert.equal((await start).kind, 'error')
  assert.equal(h.goal, undefined)
  assert.equal(h.selection.reasoningEffort, 'medium')
})

test('a goal changed during metadata lookup cannot be resumed or change effort', async () => {
  const h = await host()
  h.ctx.goals.create(h.agent, { objective: 'old objective' })
  let release
  h.ctx.llm.resolveModelInfo = () => new Promise((resolve) => { release = resolve })
  const start = h.command('resume')
  h.mutate('complete', { phase: 'complete', activation: 'disarmed' })
  release({ reasoning: { efforts: [{ id: 'xhigh' }] } })
  const result = await start
  assert.equal(result.kind, 'error')
  assert.match(result.text, /goal changed/)
  assert.equal(h.goal.phase, 'complete')
  assert.equal(h.selection.reasoningEffort, 'medium')
})

test('legacy settings preserve command correlation under overlapping edits', async () => {
  const h = await host({ config: Config({ reasoningEffort: 'keep' }) })
  const [start, edit] = await Promise.all([h.command('objective'), h.command('edit')])
  assert.equal(start.kind, 'success')
  assert.equal(edit.kind, 'error')
  assert.equal(h.view.active, true)
  assert.equal(h.selection.reasoningEffort, 'xhigh')
})

test('already selected XHigh does not append another model selection on resume', async () => {
  const h = await host({ selection: { provider: 'test', model: 'reasoner', reasoningEffort: 'xhigh' } })
  await h.command('objective')
  await h.command('off')
  await h.command('resume')
  assert.equal(h.events.filter((e) => e.type === 'model/selection').length, 0)
})

test('arming waits for a real user text and the same turn receives the policy', async () => {
  const h = await host()
  await h.command('on')
  assert.equal(h.view.waiting, true)
  assert.equal(h.goal, undefined)
  assert.equal(h.policy(), '')
  h.claim('automatic round', 'goal')
  h.claim('context', 'environment')
  h.claim('   ')
  assert.equal(h.goal, undefined)
  h.claim('完成迁移\n并运行测试')
  assert.equal(h.goal.objective, '完成迁移\n并运行测试')
  assert.equal(h.view.active, true)
  assert.equal(h.view.waiting, false)
  assert.match(h.policy(), /Persistent mode \(active\)/)
})

test('pause, resume, focus and ordinary goal resume preserve their semantics', async () => {
  const h = await host()
  await h.command('on objective')
  const firstStart = h.view.startedAt
  await h.command('off')
  assert.equal(h.view.active, false)
  assert.equal(h.view.startedAt, firstStart)
  assert.equal(h.policy(), '')
  await h.command('resume')
  assert.equal(h.view.active, true)
  assert.ok(h.view.startedAt > firstStart)
  await h.command('focus')
  assert.equal(h.view.active, false)
  assert.equal(h.view.startedAt, null)
  assert.equal(h.goal.activation, 'armed')
  await h.command('pause')
  h.ctx.goals.resume()
  assert.equal(h.view.active, false)
  await h.command('resume')
  assert.equal(h.view.active, true)
  await h.command('clear')
  assert.equal(h.goal, undefined)
  assert.equal(h.view.active, false)
})

test('completed goal can be armed again and status explains the next message', async () => {
  const h = await host()
  await h.command('objective')
  h.mutate('complete', { phase: 'complete', activation: 'disarmed' })
  await h.command('on')
  assert.equal(h.view.waiting, true)
  assert.match((await h.command('status')).text, /waiting for your next message/)
  h.claim('next objective')
  assert.equal(h.goal.objective, 'next objective')
  assert.equal(h.view.active, true)
})

test('overlapping status does not swallow an arming command', async () => {
  const h = await host()
  await Promise.all([h.command('on'), h.command('status')])
  assert.equal(h.view.waiting, true)
})

test('overlapping failed edit does not swallow a successful arming command', async () => {
  const h = await host()
  const results = await Promise.all([h.command('on'), h.command('edit replacement')])
  assert.equal(results[1].kind, 'error')
  assert.equal(h.view.waiting, true)
  assert.equal(h.state.pending, null)
})

test('overlapping on and off settle in order and leave no pending commands', async () => {
  const h = await host()
  await Promise.all([h.command('on'), h.command('off')])
  assert.equal(h.view.waiting, false)
  assert.equal(h.state.pending, null)
  await Promise.all([h.command('on'), h.command('on')])
  assert.equal(h.view.waiting, true)
  assert.equal(h.state.pending, null)
})

test('failed command and unrelated events leave the mode unchanged', async () => {
  const h = await host()
  assert.equal((await h.command('resume')).kind, 'error')
  assert.equal(h.view.active, false)
  await h.command('on')
  assert.equal((await h.command('edit')).kind, 'error')
  assert.equal(h.view.waiting, true)
  const before = h.state
  h.emit('unrelated', {})
  assert.equal(h.state, before)
  await h.command('off')
  assert.equal(h.view.waiting, false)
})

test('projection replay is deterministic and wire views do not change for command bookkeeping', async () => {
  const h = await host()
  await h.command('objective')
  const before = h.view
  await h.command('status')
  assert.equal(h.view, before)
  await h.command('pause')
  await h.command('resume')
  const replay = h.events.reduce(h.definition.apply, h.definition.init())
  assert.deepEqual(replay, h.state)
})

test('event time fallback uses the durable goal timestamp during replay', async () => {
  const h = await host()
  await h.command('on')
  const next = h.definition.apply(h.state, {
    type: 'goal/change', data: { operation: 'create', updatedAt: 1234 },
  })
  assert.equal(next.startedAt, 1234)
})

test('policy is absent for process-local disarmed goals and honors elapsed budget', async () => {
  const h = await host()
  await h.command('objective')
  h.goal.activation = 'disarmed'
  assert.equal(h.policy(), '')
  h.goal.activation = 'armed'
  assert.match(h.policy(), /planned budget has elapsed/)
})

test('a failed authoritative goal read cannot report a successful pause', async () => {
  const h = await host()
  await h.command('objective')
  h.ctx.goals.get = () => { throw new Error('goal state unavailable') }
  const result = await h.command('off')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /goal state unavailable/)
  assert.equal(h.goal.phase, 'active')
})
