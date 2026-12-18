// Model the native command definition and its target-scoped exclusive routing.
// The native renderer makes a row even when outcome.text is absent, including
// when only command/done is loaded. This fixture deliberately keeps both cases.
export function commandNodes(events, definitions = []) {
  const native = new Map()
  for (const event of events) {
    if (!['command/run', 'command/done'].includes(event.type)) continue
    const claims = definitions.map(definition => ({ definition, match: definition.match(event) }))
      .filter(({ match }) => match?.exclusive === true)
    if (claims.some(({ definition }) => definition.target === 'chat')) continue
    const data = event.data, previous = native.get(data.commandId)
    native.set(data.commandId, event.type === 'command/run' ? {
      commandId: data.commandId, name: data.name, args: data.args ?? null, outcome: null,
    } : {
      commandId: data.commandId, name: previous?.name ?? null, args: previous?.args ?? null,
      outcome: { kind: data.kind, text: data.text },
    })
  }
  return [...native.values()]
}
