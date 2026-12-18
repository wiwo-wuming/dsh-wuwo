import React from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { commandNodes } from './chat-fixture.js'

const listeners = new Set(), activations = new Set(), registrations = new Map(), definitions = []
const efforts = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((id) => ({ id, name: id }))
const catalog = { default: { provider: 'demo', model: 'reasoner', reasoningEffort: 'high' }, groups: [
  { id: 'demo', name: 'Models', models: [
    { id: 'reasoner', name: 'DeepSeek Reasoner', reasoning: { efforts, defaultEffort: 'high' } },
    { id: 'simple', name: 'Model without reasoning levels' },
    { id: 'custom', name: 'Provider-specific reasoner', reasoning: { efforts: [{ id: 'ultra' }, { id: 'off' }] } },
    ...Array.from({ length: 12 }, (_, i) => ({ id: `model-${i}`, name: `Additional model ${i + 1}`, reasoning: { efforts, defaultEffort: 'medium' } })),
  ] },
] }
let state = {
  goal: null, events: [], persistentNext: { choice: null }, running: false, persistent: { active: false, waiting: false, startedAt: null, budgetSeconds: 86400 },
  modelSelection: { next: catalog.default },
}
let activation = 'armed', locale, sessionId = 'session-a', failNext = false
const calls = []
const notify = () => listeners.forEach((fn) => fn())
const mutate = (changes) => { state = { ...state, ...changes }; notify() }
const activationChanged = () => activations.forEach((fn) => fn({ sessionId, goal: state.goal ? { ...state.goal.goal, activation } : undefined }))
const callHost = async (input) => {
  const response = await fetch('/host', { method: 'POST', body: JSON.stringify({ ...input, selection: state.modelSelection.next, activation }) })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  mutate(data.state)
  if (state.goal) activation = state.goal.goal.activation
  activationChanged()
  return data.result
}
let settingsState = { status: 'loading', writable: false, value: undefined }
const settingsListeners = new Set()
const settingsForm = {
  getSnapshot: () => settingsState,
  subscribe: (listener) => { settingsListeners.add(listener); return () => settingsListeners.delete(listener) },
  async load() {
    settingsState = await (await fetch('/settings')).json()
    settingsListeners.forEach((listener) => listener())
  },
  async mutate(ops, revision) {
    const response = await fetch('/settings', { method: 'POST', body: JSON.stringify({ ops, revision }) })
    if (!response.ok) { await settingsForm.load(); return false }
    settingsState = await response.json()
    settingsListeners.forEach((listener) => listener())
    return true
  },
}
const remote = {
  $on: (_, fn) => { activations.add(fn); return () => activations.delete(fn) },
  goals: { get: async () => ({ ok: true, value: state.goal ? { ...state.goal.goal, activation } : undefined }) },
  models: { catalog: async () => ({ ok: true, value: catalog }) },
  session: { selectModel: async (selection) => {
    calls.push({ type: 'model', selection })
    if (failNext) { failNext = false; return { ok: false, error: { message: 'Simulated network failure' } } }
    mutate({ modelSelection: { next: selection } })
    return { ok: true }
  } },
  commands: { execute: async (_, line) => {
    calls.push({ type: 'command', line })
    if (failNext) { failNext = false; return { ok: false, error: { message: 'Simulated network failure' } } }
    return { ok: true, value: { result: await callHost({ line }) } }
  } },
}
window.__ModuleLoader__ = { load: ({ factory }) => {
  const plugin = factory(() => React)
  plugin.apply({
    on: () => () => {},
    uiConversation: { events: { register: definition => definitions.push(definition) } },
    locale: { register: (_, dictionaries) => { locale = dictionaries } }, remote,
    configForms: { get: (namespace) => {
      if (namespace !== 'persistent-mode') throw new Error('Wrong settings namespace')
      if (settingsState.status === 'loading') void settingsForm.load()
      return settingsForm
    } },
    effect: (fn) => fn(),
    slots: { inject: (_, register) => register(), register: (options, Component) => registrations.set(options.name, { options, Component }) },
  })
} }
await import('/client.js')

const t = (key, values = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), locale.zh[key] ?? key)
function useProjection(key) {
  return React.useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn) }, () => state[key])
}
const useSession = (selector) => selector({ running: state.running })
const Portal = ({ children }) => createPortal(children, document.body)
const useDocumentPortal = () => Portal
function Seat({ name }) {
  const { Component, options } = registrations.get(name)
  return <Component sessionId={sessionId} useProjection={useProjection} useSession={useSession} useDocumentPortal={useDocumentPortal} t={t} {...options.inject(sessionId)} />
}
function App() {
  const [text, setText] = React.useState('')
  const [settings, setSettings] = React.useState(false)
  const events = useProjection('events')
  const rows = commandNodes(events, definitions)
  if (settings) return <main>
    <button type="button" onClick={() => setSettings(false)}>返回对话</button>
    <h1>持续模式</h1>
    <p className="hint">独立测试环境 · 插件详情页设置组件</p>
    <section><Seat name="plugins.bundle.config" /></section>
    <h2>包含的组件</h2><p>持续模式 · 运行中</p>
  </main>
  return <main>
    <h1>持续模式交互验证</h1>
    <p className="hint">独立测试环境 · 使用真实插件组件 · 不连接模型服务</p>
    <button type="button" onClick={() => setSettings(true)}>插件详情</button>
    <section aria-label="对话记录">{rows.map(row => <div className="native-command-row" key={row.commandId}>
      {row.name ?? 'command'} · {row.outcome?.text ?? (row.outcome ? 'Command done' : 'Command running')}
    </div>)}</section>
    <div className="composer-wrap">
      <Seat name="conversation.input.dock" />
      <form className="composer" onSubmit={async (event) => {
        event.preventDefault()
        if (text.trim()) {
          await callHost({ text: text.trim() })
        }
        setText('')
      }}>
        <textarea aria-label="消息" placeholder="输入目标…" value={text} onChange={(event) => setText(event.target.value)} />
        <footer><Seat name="conversation.input.model" /><button className="send" type="submit">发送</button></footer>
      </form>
    </div>
  </main>
}
const root = createRoot(document.getElementById('app'))
root.render(<App />)
window.fixture = {
  get calls() { return calls }, get state() { return state },
  ageGoal: (age) => callHost({ age }),
  setRunning: running => mutate({ running }),
  failNext: () => { failNext = true },
  setSelection: (model, reasoningEffort) => mutate({ persistentNext: { choice: null }, modelSelection: { next: { provider: 'demo', model, reasoningEffort } } }),
  setActivation: (next) => { activation = next; activationChanged() },
  setPersistent: (next) => mutate({ persistent: { ...state.persistent, ...next } }),
}
