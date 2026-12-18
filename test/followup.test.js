import test from 'node:test'
import assert from 'node:assert/strict'
import { host } from './helpers.js'
import { followupProjection, validateCheckpoint } from '../followup.js'

const now = 1800000000000
const args = h => ({ goal_id: h.goal.id, history_summary: 'Built result. User requires no deployment. Tests running.', pending_checks: [{ target: 'test job 9', last_known_state: 'running', stopping_condition: 'job exits or user cancels', next_check_at: Date.now() + 60000 }], pending_approval: 'Deployment approval still unanswered' })
const read = h => h.projections.get('persistentFollowup').state
const human = (h, text, kind = 'user', id = 'message-' + h.events.length) => h.emit('user/message', { id, source: { kind }, content: [{ type: 'text', text }] })
const save = async (h, input = args(h), nested = false) => {
  const tool = h.tools.get('persistent_checkpoint')
  const value = await tool.execute(input, { agent: h.agent, signal: new AbortController().signal })
  const meta = tool.output.presentationMeta(input, value)
  h.emit(nested ? 'tool/ptc-dispatch' : 'tool/result', nested ? { name: 'persistent_checkpoint', isError: false, meta } : { message: { isError: false }, meta })
  return value
}
const start = async () => { const h = await host({ time: now }); await h.command('watch the tests'); return h }
const wait = (h, extra = {}) => {
  let concluded = false
  const promise = h.tools.get('persistent_wait').execute({ goal_id: h.goal.id, seconds: 60, ...extra.args }, { agent: h.agent, signal: extra.signal ?? new AbortController().signal, concludeTurn: () => { concluded = true } })
  return { promise, get concluded() { return concluded } }
}
const insert = (h, target = 'nextStep', kind = 'user') => {
  const message = { id: 'queued-' + h.events.length, source: { kind }, content: [{ type: 'text', text: 'Do not deploy' }] }
  h.agent.inbox[target].push(message)
  h.dispatch('agent/inbox/inserted', { agent: h.agent, message })
}

test('checkpoint and steering survive log replay and context compaction', async () => {
  const h = await start()
  human(h, 'Do not deploy')
  assert.match(h.policy(), /Do not deploy/)
  await save(h)
  human(h, 'Also verify Windows')
  h.emit('surface/compacted', {})
  assert.match(h.policy(), /Also verify Windows/)
  assert.match(h.policy(), /Deployment approval still unanswered/)
  assert.equal(read(h).steering.length, 1)
  const replay = h.events.reduce(followupProjection.apply, followupProjection.init())
  assert.deepEqual(replay, read(h))
  assert.equal(replay.checkpoint.checkpoint.history_summary, args(h).history_summary)
})

test('only human messages become steering and duplicate deliveries are deduplicated', async () => {
  const h = await start()
  for (const kind of ['goal', 'tool', 'environment', 'tool-jobs']) human(h, 'Not a human instruction', kind)
  assert.equal(read(h).steering.length, 0)
  human(h, 'constraint', 'user', 'same')
  human(h, 'constraint', 'user', 'same')
  assert.equal(read(h).steering.length, 1)
})

test('checkpoint acknowledges only input incorporated before its execution', async () => {
  const h = await start()
  human(h, 'old constraint')
  const tool = h.tools.get('persistent_checkpoint')
  const value = await tool.execute(args(h), { agent: h.agent })
  human(h, 'arrived after checkpoint execution')
  h.emit('tool/result', { message: { isError: false }, meta: value })
  assert.equal(read(h).steering.length, 1)
  assert.match(read(h).steering[0].text, /after/)
})

test('program-dispatched checkpoint metadata also persists', async () => {
  const h = await start()
  await save(h, args(h), true)
  assert.ok(read(h).checkpoint)
})

test('quiet wait uses a timer without creating a goal or model request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  const h = await start(); await save(h)
  const before = h.events.length
  const pending = wait(h)
  let done = false; pending.promise.then(() => { done = true })
  t.mock.timers.tick(59999); await Promise.resolve(); assert.equal(done, false)
  t.mock.timers.tick(1)
  assert.equal((await pending.promise).reason, 'timer')
  assert.equal(h.events.length, before)
  assert.equal(pending.concluded, false)
})

test('next check bounds wait and overdue checks return immediately', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  const h = await start(); const input = args(h); input.pending_checks[0].next_check_at = now + 1000; await save(h, input)
  const p = wait(h); t.mock.timers.tick(1000); assert.equal((await p.promise).reason, 'timer')
  const q = wait(h); t.mock.timers.tick(1); assert.equal((await q.promise).reason, 'timer')
})

for (const target of ['nextStep', 'nextTurn']) {
  test('new human input wakes ' + target + ' and hands off at the proper boundary', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
    const h = await start(); await save(h)
    const p = wait(h)
    insert(h, target)
    assert.equal((await p.promise).reason, 'user_input')
    assert.equal(p.concluded, target === 'nextTurn')
    assert.equal(h.agent.inbox[target].length, 1)
    t.mock.timers.tick(120000)
    h.agent.inbox[target] = []
    const q = wait(h)
    insert(h, 'nextStep')
    assert.equal((await q.promise).reason, 'user_input')
  })
  test('prequeued human input in ' + target + ' does not lose its wake', async () => {
    const h = await start(); await save(h); insert(h, target)
    const p = wait(h)
    assert.equal((await p.promise).reason, 'user_input')
    assert.equal(p.concluded, target === 'nextTurn')
  })
}

test('job updates wake waiting while automatic goal messages do not', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  const h = await start(); await save(h)
  const p = wait(h)
  insert(h, 'nextStep', 'goal')
  let settled = false; p.promise.then(() => { settled = true }); await Promise.resolve(); assert.equal(settled, false)
  insert(h, 'nextStep', 'tool-jobs')
  assert.equal((await p.promise).reason, 'update')
})

test('unincorporated human steering prevents another idle wait', async () => {
  const h = await start(); await save(h); human(h, 'change the constraints')
  assert.equal((await wait(h).promise).reason, 'user_input')
})

test('abort cleans the wait and allows another call', async () => {
  const h = await start(); await save(h)
  const controller = new AbortController()
  const p = wait(h, { signal: controller.signal })
  controller.abort()
  await assert.rejects(p.promise, { name: 'AbortError' })
  const q = wait(h); insert(h); await q.promise
  await assert.rejects(wait(h, { signal: controller.signal }).promise, { name: 'AbortError' })
})

for (const action of ['pause', 'edit', 'clear', 'focus', 'dispose', 'unload']) {
  test(action + ' settles the wait and cannot be undone by an old timer', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
    const h = await start(); await save(h); const p = wait(h)
    if (action === 'dispose') h.dispatch('agent/disposed', { agent: h.agent })
    else if (action === 'unload') h.dispose()
    else await h.command(action === 'edit' ? 'edit new objective' : action)
    assert.ok(['goal_changed', 'disposed', 'unloaded'].includes((await p.promise).reason))
    assert.equal(p.concluded, true)
    const before = h.events.length
    t.mock.timers.tick(100000)
    assert.equal(h.events.length, before)
    if (action === 'pause') { assert.ok(read(h).checkpoint); await assert.rejects(wait(h).promise, /active persistent/); await h.command('resume'); assert.ok(read(h).checkpoint) }
    if (action === 'edit' || action === 'clear') assert.equal(read(h).checkpoint, null)
  })
}

test('simultaneous duplicate waits are rejected without disturbing the first wait', async () => {
  const h = await start(); await save(h); const p = wait(h)
  await assert.rejects(wait(h).promise, /already has/)
  insert(h); assert.equal((await p.promise).reason, 'user_input')
})

test('another agent cannot wake or read this session wait', async () => {
  const h = await start(); await save(h); const p = wait(h)
  h.dispatch('agent/inbox/inserted', { agent: { id: h.agent.id }, message: { source: { kind: 'user' } } })
  insert(h); assert.equal((await p.promise).reason, 'user_input')
  await assert.rejects(h.tools.get('persistent_checkpoint').execute(args(h), { agent: { ...h.agent } }), /active persistent/)
})

test('invalid or stale inputs never save a checkpoint or start a timer', async () => {
  const h = await start()
  for (const input of [null, {}, { ...args(h), extra: true }, { ...args(h), history_summary: '' }, { ...args(h), pending_checks: [{}] }, { ...args(h), pending_approval: 123 }]) assert.throws(() => validateCheckpoint(input))
  await assert.rejects(wait(h).promise, /Save pending/)
  for (const seconds of [0, -1, 1.5, Infinity, NaN, 43201, '2']) await assert.rejects(wait(h, { args: { seconds } }).promise, /seconds/)
  await save(h)
  await assert.rejects(wait(h, { args: { goal_id: 'other' } }).promise, /goal changed/)
  await assert.rejects(h.tools.get('persistent_checkpoint').execute({ ...args(h), goal_id: 'other' }, { agent: h.agent }), /goal changed/)
})

test('stale, failed and malformed checkpoint records cannot replace durable state', async () => {
  const h = await start(); const saved = await save(h)
  for (const meta of [{ ...saved, goalId: 'old' }, { ...saved, objective: 'old' }, { ...saved, userSeq: 9999 }, { ...saved, checkpoint: {} }]) h.emit('tool/result', { message: { isError: false }, meta })
  h.emit('tool/result', { message: { isError: true }, meta: { ...saved, savedAt: 123 } })
  assert.deepEqual(read(h).checkpoint, saved)
})

test('fresh goal and completed goal do not inherit stale monitoring data', async () => {
  const h = await start(); await save(h)
  h.mutate('complete', { phase: 'complete', activation: 'disarmed' })
  assert.equal(read(h).checkpoint, null)
  await h.command('new task')
  assert.equal(read(h).checkpoint, null)
  assert.equal(read(h).steering.length, 0)
})

test('failed program-dispatched results cannot update checkpoints', async () => {
  const h = await start(); const saved = await save(h)
  h.emit('tool/ptc-dispatch', { name: 'persistent_checkpoint', isError: true, meta: { ...saved, savedAt: 123 } })
  assert.deepEqual(read(h).checkpoint, saved)
})

test('unincorporated steering still hands queued next-turn input to the host', async () => {
  const h = await start(); await save(h); human(h, 'unincorporated constraint'); insert(h, 'nextTurn')
  const pending = wait(h)
  assert.equal((await pending.promise).reason, 'user_input')
  assert.equal(pending.concluded, true)
})
test('disarmed restart preserves checkpoint data and injects no active policy', async () => {
  const h = await start(); await save(h); const checkpoint = read(h).checkpoint
  h.goal.activation = 'disarmed'
  assert.equal(h.policy(), '')
  await assert.rejects(wait(h).promise, /active persistent/)
  await h.command('resume')
  assert.deepEqual(read(h).checkpoint, checkpoint)
  assert.match(h.policy(), /job 9/)
})

test('staging a choice leaves an existing quiet wait and checkpoint unchanged', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  const h = await start(); await save(h)
  const checkpoint = structuredClone(read(h))
  const before = structuredClone({ goal: h.goal, selection: h.selection, view: h.view })
  const p = wait(h)
  let done = false; p.promise.then(() => { done = true })
  for (const mode of ['normal', 'persistent', 'normal']) {
    assert.equal((await h.command('next ' + JSON.stringify({ mode, model: { provider: 'test', model: 'reasoner', reasoningEffort: 'high' } }))).kind, 'success')
    assert.deepEqual({ goal: h.goal, selection: h.selection, view: h.view }, before)
    assert.deepEqual(read(h), checkpoint)
    await Promise.resolve()
    assert.equal(done, false)
  }
  t.mock.timers.tick(60000)
  assert.equal((await p.promise).reason, 'timer')
  assert.equal(h.projections.get('persistentNext').state.choice.mode, 'normal')
})
