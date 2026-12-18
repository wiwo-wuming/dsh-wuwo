import { readFileSync } from 'node:fs'
import { apply } from '../index.js'

// Exercise the public registration boundary, with the same synchronous goal
// events and asynchronous command settlement as the DSH services.
export async function host(options = {}) {
  let definition, state, handler, section, goal, commandId = 0, time = options.time ?? 1000
  const events = [], listeners = new Map(), warnings = [], projections = new Map(), tools = new Map()
  const dispatch = (name, ...args) => { for (const callback of [...(listeners.get(name) ?? [])]) callback(...args) }
  let selection = options.selection ?? { provider: 'test', model: 'reasoner', reasoningEffort: 'medium' }
  const agent = { id: 'session-test', session: {}, inbox: { nextTurn: [], nextStep: [] }, model: {
    current: () => ({ ...selection }),
    select: (next) => { selection = { ...next }; emit('model/selection', next) },
  } }
  const emit = (type, data) => {
    const event = { type, data, time: time++, seq: events.length }
    events.push(event)
    for (const entry of projections.values()) { entry.state = entry.definition.apply(entry.state, event); entry.definition.stateSchema.parse(entry.state) }
    state = projections.get('persistent').state
    dispatch('session/event', agent.session, event)
    return event
  }
  const mutate = (operation, changes = {}) => {
    goal = { ...goal, ...changes, revision: (goal?.revision ?? 0) + 1 }
    emit('goal/change', { operation, goal, updatedAt: time })
    dispatch('goal/changed', { agent, change: { operation, goal } })
    return goal
  }
  const ctx = {
    sessionProjections: { register: async (def) => {
      const entry = { definition: def, state: def.init() }
      projections.set(def.key, entry)
      if (def.key === 'persistent') { definition = def; state = entry.state }
      return { stateOf: () => entry.state }
    } },
    systemPrompt: { getSectionOrder: () => 0, section: (value) => { section = value } },
    commands: {
      register: (command) => { handler = command.handler },
      execute: async (receiver, line, attachments, signal) => {
        const rawInput = line.replace(/^\/persistent\s*/, '')
        const id = 'command-' + (++commandId)
        emit('command/run', { name: 'persistent', args: rawInput, commandId: id })
        const result = await handler({ agent: receiver, rawInput, commandId: id, signal, attachments })
        emit('command/done', { commandId: id, kind: result.kind, text: result.text })
        return { result, commandId: id }
      },
    },
    agents: { get: () => agent },
    logger: { warn: (message) => warnings.push(message) },
    on: (name, callback) => {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(callback)
      return () => listeners.get(name)?.delete(callback)
    },
    tools: { register: (definition) => tools.set(definition.name, definition) },
    llm: { resolveModelInfo: async () => options.modelInfo ?? {
      reasoning: { efforts: ['low', 'medium', 'high', 'xhigh', 'max'].map((id) => ({ id })), defaultEffort: 'high' },
    } },
    goals: {
      get: () => goal,
      create: (_, { objective }) => {
        if (goal && goal.phase !== 'complete') throw new Error('goal already exists')
        goal = undefined
        return mutate('create', { id: `goal-${time}`, objective, phase: 'active', activation: 'armed', roundsStarted: 0, maxGoalRounds: 10, createdAt: time })
      },
      edit: (_, ref, changes) => {
        if (ref.revision !== goal.revision) throw new Error('stale revision')
        return mutate('edit', changes)
      },
      resume: () => {
        if (goal.phase === 'active' && goal.activation === 'armed') throw new Error('already armed')
        return mutate('resume', { phase: 'active', activation: 'armed' })
      },
      pause: () => mutate('pause', { phase: 'paused', activation: 'disarmed' }),
      clear: () => { goal = undefined; emit('goal/change', { operation: 'clear', clearedAt: time }); dispatch('goal/changed', { agent, change: { operation: 'clear' } }) },
    },
  }
  await apply(ctx, options.config)
  return {
    ctx, agent, emit, mutate, warnings, events, dispatch, projections, tools,
    dispose: () => dispatch('dispose'),
    get definition() { return definition },
    get state() { return state },
    get goal() { return goal },
    get selection() { return selection },
    get view() { return definition.wire.view(state) },
    policy: () => section.text({ agent }),
    command: async (rawInput) => {
      const id = `command-${++commandId}`
      emit('command/run', { name: 'persistent', args: rawInput, commandId: id })
      const result = await handler({ agent, rawInput, commandId: id })
      emit('command/done', { commandId: id, kind: result.kind, text: result.text })
      return result
    },
    claim: (text, kind = 'user', receiver = agent) => dispatch('agent/inbox/claimed', {
      agent: receiver, message: { source: { kind }, content: [{ type: 'text', text }] },
    }),
  }
}

// Expose closure-local components only in tests. The shipping browser module
// remains a single file and keeps the existing DSH loader contract.
export function clientComponents(React, window) {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    .replace("    return {\n      inject:", `    window.__test = { createParticleField, particleProgress, sampleParticle, sliderLayout, liquidPath, lockPose, ReasoningSlider, ModelSeat, PersistentDock, PersistentSettings, useGoalActivation, ZH, EN }
    return {
      inject:`)
  let plugin
  window.__ModuleLoader__ = { load: ({ factory }) => { plugin = factory(() => React) } }
  new Function('window', source)(window)
  if (!window.__test) throw new Error('Client test seam did not match')
  return { ...window.__test, plugin }
}
