import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { clientComponents } from './helpers.js'

test('manifest and client support DSH 0.3 and 0.4 with the shared service keys', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.engines.dsh, '^0.3.0-rc.3 || ^0.4.0-alpha.1')
  const { plugin } = clientComponents(() => {}, {})
  assert.deepEqual(plugin.inject, [
    'slots', 'locale', 'uiConversation', 'remote',
    'remote.commands', 'remote.goals', 'remote.models', 'remote.session',
    'sessions', 'configForms',
  ])
  assert.ok(plugin.inject.every((key) => !/^remote:/.test(key)))
})
