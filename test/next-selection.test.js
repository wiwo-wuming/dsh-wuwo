import test from 'node:test'
import assert from 'node:assert/strict'
import { host } from './helpers.js'
import { nextProjection, validateChoice } from '../next-selection.js'

const normal = (effort = 'high', model = 'reasoner') => ({ mode: 'normal', model: { provider: 'test', model, reasoningEffort: effort } })
const persistent = () => ({ mode: 'persistent', model: { provider: 'test', model: 'reasoner', reasoningEffort: 'high' } })
const stage = (h, choice) => h.command('next ' + JSON.stringify(choice))
const choice = h => h.projections.get('persistentNext').state.choice
const settle = () => new Promise(resolve => setImmediate(resolve))
const snapshot = h => structuredClone({ goal: h.goal, view: h.view, selection: h.selection, policy: h.policy() })
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }

for (const setup of ['absent', 'standard', 'persistent', 'paused', 'disarmed', 'complete']) {
  for (const mode of ['normal', 'persistent']) {
    test(`staging ${mode} leaves ${setup} task unchanged and applies at human input`, async () => {
      const h = await host({ time: Date.now() })
      if (setup !== 'absent') await h.command('on original objective')
      if (setup === 'standard') await h.command('focus')
      if (setup === 'paused') await h.command('off')
      if (setup === 'disarmed') h.goal.activation = 'disarmed'
      if (setup === 'complete') h.mutate('complete', { phase: 'complete' })
      const before = snapshot(h)
      assert.equal((await stage(h, mode === 'persistent' ? persistent() : normal())).kind, 'success')
      assert.deepEqual(snapshot(h), before)
      assert.equal(choice(h).mode, mode)
      for (const kind of ['goal', 'environment', 'job', 'tool']) h.claim('automatic input', kind)
      await h.command('status')
      assert.deepEqual(snapshot(h), before)
      h.claim('new human constraint')
      // Inbox boundary must apply synchronously before the model/policy read.
      assert.equal(h.selection.reasoningEffort, mode === 'persistent' ? 'xhigh' : 'high')
      assert.equal(h.view.active, mode === 'persistent')
      assert.equal(Boolean(h.policy()), mode === 'persistent')
      if (!['absent', 'complete'].includes(setup)) {
        assert.equal(h.goal.id, before.goal.id)
        assert.equal(h.goal.objective, 'original objective')
        assert.equal(h.goal.createdAt, before.goal.createdAt)
        assert.equal(h.goal.activation, 'armed')
      } else if (mode === 'persistent') assert.equal(h.goal.objective, 'new human constraint')
      else assert.equal(h.goal?.phase, before.goal?.phase)
      await settle()
      assert.equal(choice(h), null)
      assert.equal(h.projections.get('persistentNext').state.pending.length, 0)
    })
  }
}

test('repeated choices keep the running task unchanged and only the latest applies once', async () => {
  const h = await host()
  await h.command('on objective')
  const before = snapshot(h)
  for (const value of [normal('high'), persistent(), normal('max'), persistent(), normal('high')]) {
    await stage(h, value)
    assert.deepEqual(snapshot(h), before)
  }
  h.claim('first'); h.claim('second')
  const revision = h.goal.revision
  await settle()
  h.claim('third')
  assert.equal(h.goal.revision, revision)
  assert.equal(h.events.filter(e => e.type === 'command/run' && e.data.args.startsWith('_apply-next')).length, 1)
  assert.equal(h.selection.reasoningEffort, 'high')
})

test('a new stage that settles before the previous apply done remains queued', async () => {
  const h = await host()
  await stage(h, persistent())
  h.claim('objective')
  await stage(h, normal('max'))
  await settle()
  assert.equal(choice(h).mode, 'normal')
  assert.equal(h.view.active, true)
  h.claim('change now')
  assert.equal(h.selection.reasoningEffort, 'max')
  assert.equal(h.view.active, false)
})

test('direct invocation of the internal apply command cannot apply queued preferences', async () => {
  const h = await host()
  await stage(h, persistent())
  const before = snapshot(h)
  assert.equal((await h.command('_apply-next ' + choice(h).id + ' persistent')).kind, 'error')
  assert.deepEqual(snapshot(h), before)
  assert.ok(choice(h))
})

test('slow older metadata lookup cannot replace the newest choice', async () => {
  const h = await host()
  const pending = deferred()
  const resolve = h.ctx.llm.resolveModelInfo
  h.ctx.llm.resolveModelInfo = (_, model) => model === 'slow' ? pending.promise : resolve()
  const old = stage(h, normal('high', 'slow'))
  await stage(h, normal('max'))
  pending.resolve(await resolve())
  assert.equal((await old).kind, 'error')
  assert.equal(choice(h).model.reasoningEffort, 'max')
})

test('failed explicit controls preserve a saved choice and cancel older pending metadata', async () => {
  const h = await host()
  await stage(h, normal('max'))
  const saved = choice(h)
  const pending = deferred()
  h.ctx.llm.resolveModelInfo = () => pending.promise
  const old = stage(h, persistent())
  assert.equal((await h.command('edit')).kind, 'error')
  assert.deepEqual(choice(h), saved)
  pending.resolve({ reasoning: { efforts: [{ id: 'xhigh' }] } })
  assert.equal((await old).kind, 'error')
  assert.deepEqual(choice(h), saved)
})

test('successful immediate controls clear staged choices', async () => {
  const h = await host()
  await h.command('objective')
  await stage(h, normal())
  await h.command('off')
  assert.equal(choice(h), null)
})

test('unsupported normal effort is rejected without erasing the saved choice', async () => {
  const h = await host()
  await stage(h, normal())
  const saved = choice(h)
  assert.equal((await stage(h, normal('invented'))).kind, 'error')
  assert.deepEqual(choice(h), saved)
})

test('unsupported persistent effort uses a supported fallback and drops invalid fallbacks', async () => {
  const h = await host({ modelInfo: { reasoning: { efforts: [{ id: 'high' }] } } })
  await stage(h, persistent())
  assert.equal(choice(h).model.reasoningEffort, 'high')
  await stage(h, { ...persistent(), model: { ...persistent().model, reasoningEffort: 'invalid' } })
  assert.equal(choice(h).model.reasoningEffort, undefined)
  h.claim('objective')
  assert.equal(h.selection.reasoningEffort, undefined)
  assert.equal(h.view.active, true)
})

test('models without reasoning support stage and apply without a reasoning override', async () => {
  const h = await host({ modelInfo: {} })
  await stage(h, { mode: 'persistent', model: { provider: 'test', model: 'simple' } })
  assert.equal(h.selection.model, 'reasoner')
  h.claim('objective')
  assert.deepEqual(h.selection, { provider: 'test', model: 'simple' })
  assert.equal(h.view.active, true)
})

test('malformed requests fail without changing task or preference', async () => {
  const h = await host()
  await stage(h, normal())
  const before = snapshot(h), saved = choice(h)
  for (const raw of ['{', 'null', '{}', '{"mode":"weird","model":{}}', JSON.stringify({ ...normal(), extra: true }), JSON.stringify({ ...normal(), model: { ...normal().model, reasoningEffort: 5 } })]) {
    assert.equal((await h.command('next ' + raw)).kind, 'error')
    assert.deepEqual(choice(h), saved)
    assert.deepEqual(snapshot(h), before)
  }
  assert.throws(() => validateChoice(normal('x'.repeat(513))))
})

test('dispose and replaced agents prevent pending choices from committing', async () => {
  for (const action of ['dispose', 'replace']) {
    const h = await host(), pending = deferred()
    h.ctx.llm.resolveModelInfo = () => pending.promise
    const request = stage(h, persistent())
    if (action === 'dispose') h.dispose()
    else h.ctx.agents.get = () => ({})
    pending.resolve({ reasoning: { efforts: [{ id: 'xhigh' }] } })
    assert.equal((await request).kind, 'error')
    assert.equal(choice(h), null)
  }
})

test('aborted metadata requests cannot commit a preference', async () => {
  const h = await host(), pending = deferred(), controller = new AbortController()
  h.ctx.llm.resolveModelInfo = () => pending.promise
  const request = h.ctx.commands.execute(h.agent, '/persistent next ' + JSON.stringify(persistent()), [], controller.signal)
  controller.abort()
  pending.resolve({ reasoning: { efforts: [{ id: 'xhigh' }] } })
  assert.equal((await request).result.kind, 'error')
  assert.equal(choice(h), null)
})

test('unrelated agents cannot consume this session preference', async () => {
  const h = await host()
  await stage(h, persistent())
  h.claim('unrelated', 'user', { ...h.agent, id: 'other', session: {} })
  assert.equal(h.goal, undefined)
  assert.ok(choice(h))
})

test('attachment-only input keeps persistent selection until a text objective is available', async () => {
  const h = await host()
  await stage(h, persistent())
  const before = snapshot(h)
  h.dispatch('agent/inbox/claimed', { agent: h.agent, message: { source: { kind: 'user' }, content: [{ type: 'image' }] } })
  await settle()
  assert.deepEqual(snapshot(h), before)
  assert.ok(choice(h))
  assert.equal(h.warnings.length, 1)
  h.claim('objective for attachment')
  assert.equal(h.view.active, true)
  await settle()
  assert.equal(choice(h), null)
})

test('goal mutation failures preserve the model and saved preference for retry', async () => {
  const h = await host()
  await h.command('on objective')
  await stage(h, normal('high'))
  const before = snapshot(h), edit = h.ctx.goals.edit
  h.ctx.goals.edit = () => { throw new Error('goal unavailable') }
  h.claim('new constraint')
  await settle()
  assert.deepEqual(snapshot(h), before)
  assert.ok(choice(h))
  h.ctx.goals.edit = edit
  h.claim('retry')
  assert.equal(h.view.active, false)
})

test('wire references remain stable when only command correlation changes', async () => {
  const h = await host()
  const entry = h.projections.get('persistentNext')
  const before = nextProjection.wire.view(entry.state)
  const pending = deferred()
  h.ctx.llm.resolveModelInfo = () => pending.promise
  const command = stage(h, persistent())
  assert.equal(nextProjection.wire.view(entry.state), before)
  pending.resolve({ reasoning: { efforts: [{ id: 'xhigh' }] } })
  await command
  assert.notEqual(nextProjection.wire.view(entry.state), before)
})

test('durable replay preserves unconsumed choices and clears consumed choices', async () => {
  const h = await host()
  await stage(h, persistent())
  const replay = () => h.events.reduce(nextProjection.apply, nextProjection.init())
  assert.deepEqual(replay().choice, choice(h))
  h.claim('objective')
  await settle()
  assert.equal(replay().choice, null)
  assert.equal(replay().pending.length, 0)
})

test('an attachment-only claim cannot prevent text in the same batch from applying the choice', async () => {
  const h = await host()
  await stage(h, persistent())
  h.dispatch('agent/inbox/claimed', { agent: h.agent, message: { source: { kind: 'user' }, content: [{ type: 'image' }] } })
  h.claim('objective from the same batch')
  assert.equal(h.view.active, true)
  assert.equal(h.goal.objective, 'objective from the same batch')
  await settle()
  assert.equal(choice(h), null)
})
