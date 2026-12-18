/** Composer choices are durable preferences, applied only when human input is claimed. */
const MARKER = 'persistent-next/v1'
// Self-identifying receipts let the Chat contribution recognize completion
// events independently, including truncated history without command/run.
export function internalOutcome(result, marker = 'persistent-next-apply/v1') {
  return { ...result, text: JSON.stringify({ kind: marker, message: result.text ?? '' }) }
}
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const string = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 512
export function validateChoice(value) {
  if (!record(value) || !['persistent', 'normal'].includes(value.mode) || Object.keys(value).some(key => !['mode', 'model'].includes(key))) throw new TypeError('Invalid next-message mode')
  const model = value.model
  if (!record(model) || !string(model.provider) || !string(model.model) || (model.reasoningEffort !== undefined && !string(model.reasoningEffort)) || Object.keys(model).some(key => !['provider', 'model', 'reasoningEffort'].includes(key))) throw new TypeError('Invalid next-message model selection')
  return value
}
const init = () => ({ choice: null, pending: [], latest: -1 })
const views = new WeakMap()
const emptyView = Object.freeze({ choice: null })
function viewOf(state) {
  if (!state.choice) return emptyView
  let view = views.get(state.choice)
  if (!view) { view = Object.freeze({ choice: state.choice }); views.set(state.choice, view) }
  return view
}
export const nextProjection = {
  key: 'persistentNext', stateVersion: 1,
  stateSchema: { parse(value) { if (!record(value) || !Array.isArray(value.pending)) throw new TypeError('Invalid next-message state'); return value } },
  init,
  apply(state, event) {
    const data = event.data
    if (event.type === 'command/run' && data?.name === 'persistent') {
      const input = String(data.args ?? '').trim()
      if (/^next\s+/i.test(input)) return { ...state, latest: event.seq, pending: [...state.pending, { id: data.commandId, seq: event.seq, kind: 'next' }] }
      const applied = /^_apply-next\s+(\S+)\s+(persistent|normal)$/i.exec(input)
      if (applied) return { ...state, pending: [...state.pending, { id: data.commandId, kind: 'apply', choiceId: applied[1] }] }
      // Explicit lifecycle controls supersede a queued composer choice.
      if (!['', 'status', 'help', '?'].includes(input.toLowerCase())) return { ...state, latest: event.seq, pending: [...state.pending, { id: data.commandId, seq: event.seq, kind: 'control' }] }
    }
    if (event.type !== 'command/done') return state
    const pending = state.pending.find(entry => entry.id === data?.commandId)
    if (!pending) return state
    const next = { ...state, pending: state.pending.filter(entry => entry !== pending) }
    if (data.kind !== 'success') return next
    if (pending.kind === 'apply') return state.choice?.id === pending.choiceId ? { ...next, choice: null } : next
    if (pending.kind === 'control') return state.choice && state.choice.seq <= pending.seq ? { ...next, choice: null } : next
    if (pending.seq !== state.latest) return next
    try {
      const result = JSON.parse(data.text)
      if (result.kind !== MARKER) return next
      const choice = validateChoice(result.choice)
      return { ...next, choice: { ...choice, id: pending.id, seq: pending.seq } }
    } catch { return next }
  },
  wire: {
    viewSchema: { parse(value) { if (!record(value)) throw new TypeError('Invalid next-message view'); return value } },
    view: viewOf,
  },
}

export async function installNextSelection(ctx, { configuredEffort, applyChoice }) {
  const projection = await ctx.sessionProjections.register(nextProjection)
  const requests = new WeakMap(), claimed = new WeakMap()
  let disposed = false
  ctx.on('dispose', () => { disposed = true })
  const read = agent => projection.stateOf(agent.session)
  return {
    cancel(agent) { requests.delete(agent) },
    async stage(invocation, raw) {
      const { agent, signal } = invocation
      const token = {}
      requests.set(agent, token)
      try {
        const choice = validateChoice(JSON.parse(raw))
        const model = { ...choice.model }
        const requested = choice.mode === 'persistent' ? configuredEffort() : model.reasoningEffort
        const info = await ctx.llm.resolveModelInfo(model.provider, model.model, signal)
        if (disposed || signal?.aborted || requests.get(agent) !== token || ctx.agents.get(agent.id) !== agent) throw new Error('Next-message selection was cancelled or superseded')
        let note = ''
        const supports = effort => info.reasoning?.efforts.some(item => item.id === effort)
        if (requested !== undefined && supports(requested)) model.reasoningEffort = requested
        else if (requested !== undefined) {
          if (choice.mode === 'normal') throw new Error('The selected reasoning effort is not supported by this model')
          if (model.reasoningEffort !== undefined && !supports(model.reasoningEffort)) delete model.reasoningEffort
          note = 'The requested persistent effort is unavailable. The selected model effort is kept.'
        }
        return { kind: 'success', text: JSON.stringify({ kind: MARKER, choice: { mode: choice.mode, model }, note }) }
      } catch (error) { return internalOutcome({ kind: 'error', text: error instanceof Error ? error.message : String(error) }, 'persistent-next-error/v1') }
      finally { if (requests.get(agent) === token) requests.delete(agent) }
    },
    apply(invocation, choiceId, mode) {
      const claim = claimed.get(invocation.agent)
      if (disposed || !claim || claim.choice.id !== choiceId || claim.choice.mode !== mode || claim.applied) return { kind: 'error', text: 'Next-message selections can only be applied by newly claimed human input' }
      claim.applied = true
      let result
      try {
        result = applyChoice(invocation, claim.choice, claim.message)
        return result
      } finally {
        // A failed claim must not suppress another human message in the same
        // synchronous inbox batch, such as text following an attachment.
        if (result?.kind !== 'success' && claimed.get(invocation.agent) === claim) claimed.delete(invocation.agent)
      }
    },
    claim(agent, message) {
      if (disposed || message?.source?.kind !== 'user' || ctx.agents.get(agent.id) !== agent) return false
      const choice = read(agent).choice
      if (!choice) return false
      const previous = claimed.get(agent)
      if (previous?.choice.id === choice.id) return true
      const claim = { choice, message, applied: false }
      claimed.set(agent, claim)
      // DSH enters a command handler synchronously, before its first await.
      // Inbox claims occur before the loop captures model selection or policy.
      const execution = ctx.commands.execute(agent, '/persistent _apply-next ' + choice.id + ' ' + choice.mode, [], new AbortController().signal)
      Promise.resolve(execution).then(result => {
        if (result?.result?.kind !== 'success') {
          if (claimed.get(agent) === claim) claimed.delete(agent)
          ctx.logger.warn('persistent-mode: next-message selection could not be applied')
        }
      }, error => {
        if (claimed.get(agent) === claim) claimed.delete(agent)
        ctx.logger.warn('persistent-mode: next-message selection failed: ' + String(error))
      })
      return true
    },
  }
}
