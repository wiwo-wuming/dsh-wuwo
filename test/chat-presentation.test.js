import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { clientComponents, host } from './helpers.js'
import { commandNodes } from './chat-fixture.js'

const { plugin } = clientComponents(React, {})
function filter() {
  const definitions = []
  plugin.apply({ effect() {}, slots: { inject() {} }, uiConversation: { events: { register: value => definitions.push(value) } } })
  assert.equal(definitions.length, 1, 'plugin registers a chat-only internal command contribution')
  assert.equal(definitions[0].target, 'chat')
  assert.equal(definitions[0].buildViewNode({}), null)
  return definitions[0]
}
const next = (mode = 'persistent', reasoningEffort = 'high') => 'next ' + JSON.stringify({ mode, model: { provider: 'test', model: 'reasoner', reasoningEffort } })
const settle = () => new Promise(resolve => setImmediate(resolve))

test('native command presentation reproduces the slider receipt defect', async () => {
  const h = await host()
  await h.command(next())
  const rows = commandNodes(h.events)
  assert.equal(rows.length, 1)
  assert.match(rows[0].outcome.text, /persistent-next\/v1/)
  assert.equal(commandNodes([{ type: 'command/done', data: { commandId: 'blank', kind: 'success' } }]).length, 1)
})

test('saving and applying repeated choices adds no chat nodes and keeps durable state', async () => {
  const definition = filter(), h = await host()
  for (let i = 0; i < 5; i++) {
    await h.command(next('normal', 'max'))
    await h.command(next())
  }
  assert.equal(h.projections.get('persistentNext').state.choice.mode, 'persistent')
  assert.deepEqual(commandNodes(h.events, [definition]), [])
  h.claim('objective')
  await settle()
  assert.equal(h.view.active, true)
  assert.equal(h.projections.get('persistentNext').state.choice, null)
  assert.deepEqual(commandNodes(h.events, [definition]), [])
})

test('internal running, failed saves and failed applications stay out of chat', async () => {
  const definition = filter(), h = await host()
  const slow = h.ctx.llm.resolveModelInfo
  let resolve
  h.ctx.llm.resolveModelInfo = () => new Promise(done => { resolve = done })
  const writing = h.command(next())
  assert.deepEqual(commandNodes(h.events, [definition]), [])
  resolve(await slow())
  await writing
  assert.equal((await h.command('next {')).kind, 'error')
  assert.equal((await h.command('_apply-next unauthorized persistent')).kind, 'error')
  h.dispatch('agent/inbox/claimed', { agent: h.agent, message: { source: { kind: 'user' }, content: [{ type: 'image' }] } })
  await settle()
  assert.deepEqual(commandNodes(h.events, [definition]), [])
  assert.ok(h.projections.get('persistentNext').state.choice)
})

test('historical successful slider receipts disappear even in done-only history', () => {
  const definition = filter()
  const event = { type: 'command/done', data: { commandId: 'old', kind: 'success', text: JSON.stringify({ kind: 'persistent-next/v1', choice: { mode: 'persistent', model: { provider: 'test', model: 'reasoner' } }, note: '' }) } }
  assert.deepEqual(commandNodes([event], [definition]), [])
  assert.equal(definition.match(event).exclusive, true)
})

test('human controls and unrelated commands retain their normal success and error rows', async () => {
  const definition = filter(), h = await host()
  for (const command of ['on objective', 'status', 'edit', 'off', 'resume', 'clear']) await h.command(command)
  assert.deepEqual(commandNodes(h.events, [definition]), commandNodes(h.events))
  assert.equal(commandNodes(h.events, [definition]).length, 6)
  const events = [
    { type: 'command/run', data: { commandId: 'other', name: 'other', args: 'next {}' } },
    { type: 'command/done', data: { commandId: 'other', kind: 'error', text: 'other error' } },
    { type: 'command/done', data: { commandId: 'unknown', kind: 'success' } },
    { type: 'command/done', data: { commandId: 'json', kind: 'success', text: '{"kind":"unrelated"}' } },
  ]
  assert.deepEqual(commandNodes(events, [definition]), commandNodes(events))
})

test('filter matching is history-independent and cannot claim model or user events', () => {
  const definition = filter()
  for (const type of ['user/message', 'model/selection', 'goal/change', 'tool/result']) {
    assert.equal(definition.match({ type, data: { name: 'persistent', args: 'next {}' } }), null)
  }
  for (const args of ['nextstep', '_apply-next', 'next', 'on next step', 'edit next task']) {
    assert.equal(definition.match({ type: 'command/run', data: { name: 'persistent', args } }), null)
  }
})
