/**
 * @local/dsh-persistent-mode — Host half.
 *
 * Codex-style persistent mode for DeepSeek Harness, built on the existing
 * durable goal domain and the existing goal-round driver:
 *
 *   - `/persistent ...` is the human command that starts, resumes, downgrades,
 *     pauses or clears a persistent goal.
 *   - A small session projection (`persistent`) folds the session log into
 *     `{ active, startedAt, budgetSeconds, waiting }` so the policy and the
 *     UI agree after reload, resume and fork, with no extra storage.
 *   - `waiting` is the armed state: persistent mode was switched on while no
 *     open goal exists. The next message the user sends becomes the goal
 *     objective, and the goal is created armed so the existing goal-round
 *     driver continues automatically.
 *   - A dynamic system-prompt section contributes the persistent-mode policy
 *     (proactivity, stopping conditions, anti-duplication, soft budget) only
 *     while a persistent goal is engaged.
 *
 * The goal-round driver remains the single owner of automatic continuation;
 * this plugin never schedules rounds itself and never fabricates completion.
 */

import z from '@deepseek-ai/schemastery'
import { installFollowup } from './followup.js'
import { installNextSelection, internalOutcome } from './next-selection.js'

export const name = 'persistent-mode'
export const inject = ['commands', 'goals', 'sessionProjections', 'systemPrompt', 'agents', 'llm', 'tools']

// Volatile fields are editable on DSH's automatically generated plugin page.
// Read the live value when engaging, so edits apply on the next activation.
export const Config = z.object({
  reasoningEffort: z.string().default('xhigh').volatile().i18n({
    zh: '持续模式思考强度，从 high 开始，初始为 xhigh。开启或恢复时应用，模型不支持所选档位时保留当前强度。修改设置不会打断正在运行的任务。',
    en: 'Persistent reasoning effort, high and above, initially xhigh. Applied on activation or resume. Unsupported levels keep the current effort. Settings edits leave running tasks unchanged.',
  }),
})

/** Projection key owned by this plugin. */
const KEY = 'persistent'
/** Codex's local persistent_turn_budget default: a 24 hour planning envelope. */
const BUDGET_SECONDS = 86400
const DEFAULT_BUDGET = BUDGET_SECONDS

const USAGE =
  'Usage: /persistent [<objective> | on [<objective>] | resume | focus | off | pause | edit <objective> | clear | status]'

/* -------------------------------------------------------------------------- */
/* Command grammar                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Parse the human grammar. Anything that is not a reserved control word is an
 * objective, so `/persistent 完成迁移并跑通全部测试` works without ceremony.
 */
function parseArgs(rawInput) {
  const input = String(rawInput ?? '').trim()
  if (input === '') return { kind: 'status' }
  const lower = input.toLowerCase()
  if (lower === 'status' || lower === 'help' || lower === '?') return { kind: 'status' }
  if (lower === 'off' || lower === 'pause') return { kind: 'off' }
  if (lower === 'clear' || lower === 'stop') return { kind: 'clear' }
  if (lower === 'resume') return { kind: 'resume' }
  // `on` alone arms persistent mode without a goal: the next message the user
  // sends becomes the objective. `on <objective>` still starts immediately.
  if (lower === 'on') return { kind: 'arm' }
  if (lower === 'focus') return { kind: 'focus' }
  if (/^next\s+/i.test(input)) return { kind: 'next', raw: input.replace(/^next\s+/i, '') }
  const applying = /^_apply-next\s+(\S+)\s+(persistent|normal)$/i.exec(input)
  if (applying) return { kind: applying[2].toLowerCase() === 'persistent' ? 'arm' : 'focus', applyId: applying[1], mode: applying[2].toLowerCase() }
  if (lower === 'edit') return { kind: 'edit', objective: '' }
  if (/^edit\s+/i.test(input)) return { kind: 'edit', objective: input.replace(/^edit\s+/i, '').trim() }
  if (/^on\s+/i.test(input)) return { kind: 'start', objective: input.replace(/^on\s+/i, '').trim() }
  return { kind: 'start', objective: input }
}

/** Compare-and-set ref from a live goal view. */
function goalRef(goal) {
  return { id: goal.id, revision: goal.revision }
}

/** Human-readable thrown value. */
function renderThrown(error) {
  return error instanceof Error ? error.message : String(error)
}

/** Trim a duration for display. */
function formatDuration(ms) {
  const totalMinutes = Math.max(0, Math.ceil(ms / 60000))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`
  if (hours > 0) return `${hours}h`
  return `${minutes}m`
}

/* -------------------------------------------------------------------------- */
/* Projection schemas (minimal .parse() contracts consumed by the registry)    */
/* -------------------------------------------------------------------------- */

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validatePending(pending) {
  if (pending === null) return null
  if (!isRecord(pending)) throw new TypeError('persistent projection pending must be an object or null')
  if (typeof pending.commandId !== 'string' || pending.commandId.length === 0) {
    throw new TypeError('persistent projection pending.commandId must be a non-empty string')
  }
  if (typeof pending.kind !== 'string' || pending.kind.length === 0) {
    throw new TypeError('persistent projection pending.kind must be a non-empty string')
  }
  if (pending.previous !== undefined) validatePending(pending.previous)
  return pending
}

const stateSchema = {
  parse(value) {
    if (!isRecord(value)) throw new TypeError('persistent projection state must be an object')
    if (typeof value.active !== 'boolean') throw new TypeError('persistent projection state.active must be boolean')
    if (value.startedAt !== null && !(typeof value.startedAt === 'number' && Number.isFinite(value.startedAt) && value.startedAt >= 0)) {
      throw new TypeError('persistent projection state.startedAt must be null or a non-negative number')
    }
    if (typeof value.budgetSeconds !== 'number' || !Number.isFinite(value.budgetSeconds) || value.budgetSeconds <= 0) {
      throw new TypeError('persistent projection state.budgetSeconds must be a positive number')
    }
    if (value.waiting !== undefined && typeof value.waiting !== 'boolean') {
      throw new TypeError('persistent projection state.waiting must be boolean')
    }
    validatePending(value.pending)
    return value
  },
}

const viewSchema = {
  parse(value) {
    if (!isRecord(value)) throw new TypeError('persistent wire view must be an object')
    if (typeof value.active !== 'boolean') throw new TypeError('persistent wire view.active must be boolean')
    if (value.startedAt !== null && !(typeof value.startedAt === 'number' && Number.isFinite(value.startedAt) && value.startedAt >= 0)) {
      throw new TypeError('persistent wire view.startedAt must be null or a non-negative number')
    }
    if (typeof value.budgetSeconds !== 'number' || !Number.isFinite(value.budgetSeconds) || value.budgetSeconds <= 0) {
      throw new TypeError('persistent wire view.budgetSeconds must be a positive number')
    }
    if (typeof value.waiting !== 'boolean') {
      throw new TypeError('persistent wire view.waiting must be boolean')
    }
    return value
  },
}

/* -------------------------------------------------------------------------- */
/* Pure projection fold                                                        */
/* -------------------------------------------------------------------------- */

function emptyState() {
  return { active: false, startedAt: null, budgetSeconds: DEFAULT_BUDGET, pending: null, waiting: false }
}

function engaged(state, at, pending) {
  return {
    active: true,
    startedAt: at,
    budgetSeconds: pending && typeof pending.budgetSeconds === 'number' && pending.budgetSeconds > 0
      ? pending.budgetSeconds
      : state.budgetSeconds,
    pending: state.pending,
    waiting: false,
  }
}

function reset(state) {
  return { active: false, startedAt: null, budgetSeconds: DEFAULT_BUDGET, pending: state.pending, waiting: false }
}

// Command correlation is host-only bookkeeping. Keep the existing wire object
// so it cannot cause redundant client publishes or renders.
function withPending(state, pending) {
  const next = { ...state, pending }
  viewCache.set(next, viewOf(state))
  return next
}

// DSH settles commands asynchronously even when their handlers are synchronous.
// Retain older invocations until their own done events arrive.
function removePending(pending, commandId) {
  if (!pending) return null
  if (pending.commandId === commandId) return pending.previous ?? null
  const previous = removePending(pending.previous, commandId)
  return previous === (pending.previous ?? null) ? pending : { ...pending, previous }
}

/**
 * Fold one session event. `goal/change` is the durable authority for goal
 * lifecycle; `command/run` + `command/done` only tell us which human command
 * caused a transition (persistent start/resume/focus), so the fold stays pure
 * and replayable from the session log alone.
 */
function applyEvent(state, event) {
  if (event.type === 'command/run' && event.data && event.data.name === 'persistent') {
    const command = parseArgs(event.data.args ?? '')
    // A read-only command may settle while another invocation is pending.
    // It must never take ownership of that invocation's lifecycle.
    if (command.kind === 'status' || command.kind === 'next') return state
    return withPending(state, {
      commandId: event.data.commandId,
      kind: command.kind,
      ...(state.pending === null ? {} : { previous: state.pending }),
      ...(typeof command.budgetSeconds === 'number' ? { budgetSeconds: command.budgetSeconds } : {}),
    })
  }
  if (event.type === 'command/done') {
    let command = state.pending
    while (command && command.commandId !== event.data?.commandId) command = command.previous
    if (command) {
      const pending = removePending(state.pending, command.commandId)
      const ok = event.data.kind === 'success'
      const kind = command.kind
      if (ok && kind === 'arm' && state.active !== true) {
        // Armed with no open goal: the next user message becomes the objective.
        return state.waiting ? withPending(state, pending) : { ...state, pending, waiting: true }
      }
      if (ok && (kind === 'off' || kind === 'clear' || kind === 'focus')) {
        // Switching a normal reasoning level off ∞ (or clearing) disarms.
        return state.waiting ? { ...state, pending, waiting: false } : withPending(state, pending)
      }
      return withPending(state, pending)
    }
    return state
  }
  if (event.type !== 'goal/change' || !event.data || typeof event.data.operation !== 'string') return state
  const pending = state.pending
  const pendingKind = pending === null ? null : pending.kind
  const operation = event.data.operation
  const time = Number.isFinite(event.time) ? event.time
    : Number.isFinite(event.data.updatedAt) ? event.data.updatedAt : state.startedAt ?? 0

  switch (operation) {
    case 'create': {
      if (pendingKind === 'start' || pendingKind === 'arm' || state.waiting === true) {
        const next = engaged(state, time, pending)
        return { ...next, startedAt: time, waiting: false }
      }
      // A goal created by /goal or by create_goal is a standard goal, not a
      // persistent one. Its UI shows the same dock at the "focus" level.
      return reset(state)
    }
    case 'resume': {
      if (pendingKind === 'focus') {
        // Resuming as a standard goal: downgrade a persistent goal for good.
        return { active: false, startedAt: null, budgetSeconds: DEFAULT_BUDGET, pending: state.pending, waiting: false }
      }
      if (pendingKind === 'resume' || pendingKind === 'start' || pendingKind === 'arm' || state.startedAt !== null) {
        // A persistent-origin goal re-engages whenever it is resumed; a fresh
        // window starts at resume time so the budget is measured from work.
        const next = engaged(state, time, pending)
        return { ...next, startedAt: time }
      }
      return { ...state, active: false, waiting: false }
    }
    case 'edit': {
      if (pendingKind === 'focus') {
        return { active: false, startedAt: null, budgetSeconds: DEFAULT_BUDGET, pending: state.pending, waiting: false }
      }
      if ((pendingKind === 'resume' || pendingKind === 'start' || pendingKind === 'arm')
        && event.data.goal && event.data.goal.phase === 'active') {
        // Engage persistent mode on a goal that is already active and armed:
        // a no-op objective edit gives the fold a durable event to attach to.
        const next = engaged(state, time, pending)
        return { ...next, startedAt: time }
      }
      return state
    }
    case 'pause':
      return { ...state, active: false, waiting: false }
    case 'block':
      return { ...state, active: false, waiting: false }
    case 'clear':
      return reset(state)
    case 'complete':
      return reset(state)
    default:
      return state
  }
}

/** Stable wire view object per immutable state object (no spurious publishes). */
const viewCache = new WeakMap()
function viewOf(state) {
  let view = viewCache.get(state)
  if (view === undefined) {
    view = Object.freeze({
      active: state.active === true,
      startedAt: typeof state.startedAt === 'number' ? state.startedAt : null,
      budgetSeconds: state.budgetSeconds,
      waiting: state.waiting === true,
    })
    viewCache.set(state, view)
  }
  return view
}

const projectionDefinition = {
  key: KEY,
  stateVersion: 3,
  stateSchema,
  init: () => emptyState(),
  apply: applyEvent,
  wire: { viewSchema, view: viewOf },
}

/* -------------------------------------------------------------------------- */
/* Persistent-mode model policy (Codex persistent_mode.md adapted for DSH)     */
/* Portions Copyright 2025 OpenAI, Apache-2.0. See THIRD_PARTY_NOTICES.md.       */
/* -------------------------------------------------------------------------- */

function policyText(state, goal) {
  if (!state || state.active !== true || !goal || goal.phase !== 'active' || goal.activation !== 'armed') return ''
  const startedAt = typeof state.startedAt === 'number' ? state.startedAt : goal.createdAt
  const deadline = startedAt + state.budgetSeconds * 1000
  const expired = Date.now() >= deadline
  const startIso = new Date(startedAt).toISOString()
  const deadlineIso = new Date(deadline).toISOString()
  const hours = Math.round(state.budgetSeconds / 3600)
  const budgetLine = expired
    ? `The planned budget has elapsed (deadline ${deadlineIso}). Do not start new expansive work. Finish the current verification or useful step, report concrete progress and what remains, and pause the goal with update_goal (action pause) unless it is genuinely complete.`
    : `The task deadline is ${deadlineIso}. The budget started at ${startIso} and is a ${hours}-hour soft planning envelope, not a runtime guarantee or a promise that this process will run uninterrupted. Use the available budget deliberately; do not stop early while useful authorized work remains.`

  return [
    '## Persistent mode (active)',
    '',
    `The user explicitly engaged persistent mode for this session through /persistent. Objective: ${JSON.stringify(goal.objective)}. This is an ongoing, user-authorized objective; keep pursuing it across automatic rounds until it is genuinely achieved, the user cancels or replaces it, or progress truly requires the user. Persistence never broadens authorization, scope, or permissions: actions that need new approval or expand scope still need it.`,
    '',
    '### Proactivity',
    '',
    "After completing a piece of the task and delivering a useful update, if you are sampled again without a new user request, look for the next useful step that directly supports this objective. Favor closing a known open loop, establishing an awaited result, or verifying that a change actually took effect over inventing unrelated work. Use the user's instructions, this objective, and the durable session state to prioritize; being sampled again is not a new request and does not by itself warrant a new message.",
    '',
    'Before each follow-up, identify its scope, the outcome you want to establish, the evidence you need, and a stopping condition justified by the objective or the external process you are watching. Once started, treat it as active work until the outcome is established, the user cancels or replaces it, it is no longer relevant, the observation window ends, or progress genuinely requires user input or additional authorization. Bound a follow-up by purpose, scope, and outcome, not by an arbitrary number of checks. A pending, running, inconclusive, or unchanged result is not by itself completion, and never invent an early stopping point for monitoring the user explicitly asked to continue.',
    '',
    'Prefer an existing completion notification, job result, or product-provided wait mechanism over repeated polling. Otherwise choose the next check according to the expected rate of progress; back off when slower progress justifies it. Do not switch to a long idle wait while a useful earlier check is due. Use persistent_checkpoint to save the target, last known state, stopping condition, next check, progress and user constraints in the durable session log so the work survives context compaction and restarts.',
    '',
    'Avoid duplicate user-visible messages within a turn or across turns. Keep substantive updates self-contained, lead with the useful finding, and stay quiet between meaningful changes; surface the outcome, a genuine blocker, or anything that needs the user\'s attention. Being sampled again or receiving environment-only context is not a new user request and does not itself warrant a message. Keep unanswered questions pending and continue useful authorized work that does not depend on the answer, or wait quietly.',
    '',
    '### Evidence and stopping',
    '',
    'Before claiming completion, gather concrete evidence that the whole objective is achieved (tests, files, live behavior, outputs). Only then mark the goal complete with update_goal and give a final report that states what was verified and what was not. Never report a task as done or a test as passing without evidence. If the same blocking condition persists for several rounds (default 3) and genuinely needs the user, explain the concrete condition and mark the goal blocked; difficulty, uncertainty, or useful remaining work is not a blocker.',
    '',
    '### Budget',
    '',
    budgetLine,
    '',
    "Before ending a round, ask yourself what you would do next if the user replied 'keep going'. If there is a clear, authorized next step, do it now rather than stopping. Leave the goal active while work remains so the next round can continue.",
  ].join('\n')
}

/* -------------------------------------------------------------------------- */
/* Plugin body                                                                 */
/* -------------------------------------------------------------------------- */

export async function apply(ctx, config = {}) {
  /** Durable, log-derived persistent state for one live session. */
  const stateOf = (session) => {
    try {
      return projectionHandle.stateOf(session)
    } catch {
      return undefined
    }
  }
  /** Durable goal view for a live agent. */
  const goalOf = (agent) => {
    try {
      return ctx.goals.get(agent)
    } catch {
      return undefined
    }
  }

  const projectionHandle = await ctx.sessionProjections.register(projectionDefinition)
  const followup = await installFollowup(ctx, { stateOf, goalOf, policyText })
  const nextSelection = await installNextSelection(ctx, {
    configuredEffort,
    applyChoice(invocation, choice, message) {
      const { agent } = invocation
      const current = ctx.goals.get(agent)
      const objective = (message.content ?? []).filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n').trim()
      if (choice.mode === 'persistent' && (!current || current.phase === 'complete') && !objective) return failure('A text objective is required to start persistent mode')
      const previous = agent.model.current()
      const changed = !sameSelection(previous, choice.model)
      try {
        if (changed) agent.model.select(choice.model)
        if (choice.mode === 'normal' && (!current || current.phase === 'complete')) return { kind: 'success', text: 'Normal mode selected for this message.' }
        if (choice.mode === 'persistent' && (!current || current.phase === 'complete')) {
          ctx.goals.create(agent, { objective })
          return success('Persistent mode started with the new message.', agent)
        }
        const result = handleCommand(invocation)
        if (result.kind !== 'success' && changed) agent.model.select(previous)
        return result
      } catch (error) {
        if (changed) agent.model.select(previous)
        throw error
      }
    },
  })

  ctx.systemPrompt.section({
    name: 'persistent:policy',
    order: ctx.systemPrompt.getSectionOrder('PLAN_POLICY') + 2,
    retirement: 'Persistent mode is no longer active. Its persistent-mode instructions no longer apply.',
    replacement: '',
    interpolate: false,
    text: (context) => {
      const session = context.session ?? (context.agent && context.agent.session)
      if (!session) return ''
      const state = stateOf(session)
      if (!state || state.active !== true) return ''
      const goal = context.agent ? goalOf(context.agent) : undefined
      return [policyText(state, goal), context.agent ? followup.policy(context.agent) : ''].filter(Boolean).join('\n\n')
    },
  })

  function statusText(agent) {
    const goal = goalOf(agent)
    const state = stateOf(agent.session)
    const persistentActive = !!(state && state.active === true)
    if (state?.waiting === true && (!goal || goal.phase === 'complete')) {
      return [
        'Persistent mode: armed (waiting for your next message)',
        'Send a message and it becomes the objective; persistent mode starts with it.',
        '',
        USAGE,
      ].join('\n')
    }
    if (!goal) {
      return [
        'Persistent mode: off (no goal)',
        'A standard goal is not set either.',
        '',
        USAGE,
        'Tip: /persistent <objective> starts a persistent goal; the purple slider in the model menu controls the same states.',
      ].join('\n')
    }
    const lines = []
    if (persistentActive) lines.push('Persistent mode: active')
    else if (goal.phase === 'active') lines.push('Persistent mode: off (standard goal is running)')
    else lines.push('Persistent mode: inactive')
    lines.push(`Objective: ${goal.objective}`)
    lines.push(`Goal phase: ${goal.phase}${goal.phase === 'active' ? ` (${goal.activation})` : ''}`)
    if (goal.phase === 'blocked' && goal.blockedReason) lines.push(`Blocker: ${goal.blockedReason.code}: ${goal.blockedReason.message}`)
    lines.push(`Rounds: ${goal.roundsStarted}/${goal.maxGoalRounds}`)
    const startedAt = state && typeof state.startedAt === 'number' ? state.startedAt : null
    if (startedAt !== null && persistentActive) {
      const budgetMs = (state.budgetSeconds ?? DEFAULT_BUDGET) * 1000
      const elapsed = Math.max(0, Date.now() - startedAt)
      const remaining = budgetMs - elapsed
      lines.push(`Soft budget: ${formatDuration(budgetMs)} from ${new Date(startedAt).toISOString()}`)
      lines.push(remaining > 0 ? `Remaining: about ${formatDuration(remaining)}` : 'Remaining: budget elapsed — wrap up and report')
    } else if (persistentActive) {
      lines.push(`Soft budget: ${formatDuration((state.budgetSeconds ?? DEFAULT_BUDGET) * 1000)}`)
    }
    lines.push('')
    lines.push(USAGE)
    return lines.join('\n')
  }

  function success(title, agent) {
    const goal = goalOf(agent)
    const state = stateOf(agent.session)
    const lines = [title]
    if (goal) lines.push(`Objective: ${goal.objective}`)
    if (goal) lines.push(`Rounds: ${goal.roundsStarted}/${goal.maxGoalRounds}`)
    if (state && state.active === true) {
      lines.push(`Soft budget: ${formatDuration(state.budgetSeconds * 1000)} (planning envelope, not a runtime guarantee)`)
    }
    return { kind: 'success', text: lines.join('\n') }
  }

  function failure(text) {
    return { kind: 'error', text }
  }

  function handleCommand(invocation) {
    const agent = invocation.agent
    const command = parseArgs(invocation.rawInput)
    try {
      // A failed authoritative read is an operation failure. Treating it as
      // "no goal" could falsely confirm that a running goal was paused.
      const current = ctx.goals.get(agent)
      switch (command.kind) {
        case 'status':
          return { kind: 'success', text: statusText(agent) }

        case 'arm': {
          // `/persistent on` with no objective: engage an existing open goal
          // (same as resume), otherwise arm and wait for the next user message
          // to become the objective. No goal is created here.
          if (current !== undefined && current.phase !== 'complete') {
            return resumeGoal(agent, current)
          }
          return { kind: 'success', text: 'Persistent mode armed. Send your next message to set the objective.' }
        }

        case 'start': {
          const objective = command.objective
          if (typeof objective !== 'string' || objective.trim() === '') {
            return failure(`Persistent mode needs a concrete objective.\n${USAGE}`)
          }
          if (current !== undefined && current.phase !== 'complete') {
            // Reuse the existing goal: replace the objective when one is given,
            // then resume/arm it so the persistent fold engages on the edit or
            // resume event. The pending `start` command is what marks it as
            // persistent rather than a standard goal.
            let view = current
            if (view.objective !== objective) {
              view = ctx.goals.edit(agent, goalRef(view), { objective })
            } else if (view.phase === 'active' && view.activation === 'armed') {
              view = ctx.goals.edit(agent, goalRef(view), { objective })
            }
            if (view.phase !== 'active' || view.activation !== 'armed') {
              view = ctx.goals.resume(agent, goalRef(view))
            }
            return success('Persistent mode engaged.', agent)
          }
          const created = ctx.goals.create(agent, { objective })
          return success(`Persistent mode started — round ${created.roundsStarted + 1} will begin automatically when the agent is idle.`, agent)
        }

        case 'resume': {
          if (current === undefined) return failure(`No goal to resume. Start one with /persistent <objective>.\n${USAGE}`)
          if (current.phase === 'complete') return failure('The current goal is complete. Start a new one with /persistent <objective>.')
          return resumeGoal(agent, current)
        }

        case 'focus': {
          if (current === undefined) return failure(`No goal to focus. Start one with /persistent <objective>.\n${USAGE}`)
          if (current.phase === 'complete') return failure('The current goal is complete. Start a new one with /persistent <objective>.')
          const state = stateOf(agent.session)
          if (current.phase === 'active') {
            if (current.activation !== 'armed') {
              // Re-arm an active goal that this process has not armed yet
              // (for example right after a session resume) as a standard goal.
              ctx.goals.resume(agent, goalRef(current))
              return { kind: 'success', text: 'Standard goal resumed — persistent policy is off.' }
            }
            if (state && state.active !== true) {
              return { kind: 'success', text: 'Already in standard goal mode — persistent policy is off.' }
            }
            // Keep the active goal armed; drop only the persistent policy and
            // its budget. The fold sees the pending `focus` edit and downgrades.
            ctx.goals.edit(agent, goalRef(current), { objective: current.objective })
            return { kind: 'success', text: 'Persistent policy off. The standard goal stays active and armed.' }
          }
          // Paused or blocked: resume as a standard goal.
          ctx.goals.resume(agent, goalRef(current))
          return { kind: 'success', text: 'Standard goal resumed — persistent policy is off.' }
        }

        case 'off': {
          if (current === undefined) {
            const state = stateOf(agent.session)
            if (state && state.waiting === true) {
              return { kind: 'success', text: 'Persistent mode disarmed. Your next message will be a normal message.' }
            }
            return { kind: 'success', text: 'No goal is set; persistent mode is already off.' }
          }
          if (current.phase === 'active') {
            ctx.goals.pause(agent, goalRef(current))
            return { kind: 'success', text: 'Persistent mode paused. The objective and progress are kept; resume from the slider, /persistent resume, or /goal resume.' }
          }
          return { kind: 'success', text: `Persistent mode is already inactive (goal phase: ${current.phase}).` }
        }

        case 'edit': {
          if (current === undefined) return failure(`No goal to edit. Start one with /persistent <objective>.\n${USAGE}`)
          if (typeof command.objective !== 'string' || command.objective.trim() === '') {
            return failure('Goal editing requires a replacement objective: /persistent edit <objective>')
          }
          ctx.goals.edit(agent, goalRef(current), { objective: command.objective })
          return success('Goal objective updated.', agent)
        }

        case 'clear': {
          if (current === undefined) return { kind: 'success', text: 'No goal to clear.' }
          ctx.goals.clear(agent, goalRef(current))
          return { kind: 'success', text: 'Goal cleared. Persistent mode is off.' }
        }

        default:
          return failure(USAGE)
      }
    } catch (error) {
      return failure(`Persistent command could not be applied: ${renderThrown(error)}`)
    }
  }

  const activations = new WeakMap()
  const sameSelection = (a, b) => a?.provider === b?.provider && a?.model === b?.model
    && a?.reasoningEffort === b?.reasoningEffort

  function configuredEffort() {
    const value = typeof config.reasoningEffort?.get === 'function'
      ? config.reasoningEffort.get() : config.reasoningEffort
    // Older preferences may contain control values or efforts below high.
    // Keep them loadable and use xhigh on the next activation or resume.
    const effort = typeof value === 'string' ? value.trim() : ''
    return effort && !['keep', 'default', 'on', 'off', 'none', 'minimal', 'low', 'medium', 'light'].includes(effort.toLowerCase()) ? effort : 'xhigh'
  }

  async function applyReasoning(invocation, token, requested) {
    const { agent, signal } = invocation
    const selected = agent.model.current()
    if (!selected) throw new Error('Select a model before enabling persistent mode.')
    const info = await ctx.llm.resolveModelInfo(selected.provider, selected.model, signal)
    assertActivation(invocation, token)
    if (!sameSelection(selected, agent.model.current())) {
      throw new Error('The model selection changed while enabling persistent mode. Please try again.')
    }
    const reasoning = info.reasoning
    if (!reasoning?.efforts.some((effort) => effort.id === requested)) {
      return `Reasoning effort "${requested}" is not supported by this model. The current effort is kept.`
    }
    const effort = requested
    if (selected.reasoningEffort !== effort) {
      // Persist the selection before creating/resuming a goal. The existing
      // driver can start its first round as soon as the goal event is emitted.
      agent.model.select({ provider: selected.provider, model: selected.model, reasoningEffort: effort })
    }
    return ''
  }

  function assertActivation(invocation, token) {
    if (activations.get(invocation.agent) !== token || invocation.signal?.aborted
      || ctx.agents.get(invocation.agent.id) !== invocation.agent) {
      throw new Error('Persistent activation was cancelled or superseded by a newer command.')
    }
    const current = ctx.goals.get(invocation.agent)
    if (current?.id !== token.goal?.id || current?.revision !== token.goal?.revision) {
      throw new Error('The goal changed while enabling persistent mode. Please try again.')
    }
  }

  function prepareCommand(invocation) {
    const command = parseArgs(invocation.rawInput)
    if (command.kind === 'next') return nextSelection.stage(invocation, command.raw)
    if (command.applyId) {
      activations.delete(invocation.agent)
      try { return internalOutcome(nextSelection.apply(invocation, command.applyId, command.mode)) }
      catch (error) { return internalOutcome(failure(`Next-message selection could not be applied: ${renderThrown(error)}`)) }
    }
    if (command.kind !== 'status') nextSelection.cancel(invocation.agent)
    if (!['arm', 'start', 'resume'].includes(command.kind)) {
      const result = handleCommand(invocation)
      if (result.kind === 'success' && command.kind !== 'status') activations.delete(invocation.agent)
      return result
    }
    // Reject invalid commands before touching the model or pending activation.
    let original
    try { original = ctx.goals.get(invocation.agent) } catch (error) {
      return failure(`Persistent command could not be applied: ${renderThrown(error)}`)
    }
    if (command.kind === 'resume' && (!original || original.phase === 'complete')) return handleCommand(invocation)
    const requested = configuredEffort()
    const token = { goal: original ? goalRef(original) : undefined }
    activations.set(invocation.agent, token)
    return (async () => {
      try {
        const note = await applyReasoning(invocation, token, requested)
        assertActivation(invocation, token)
        const result = handleCommand(invocation)
        return result.kind === 'success' && note ? { ...result, text: result.text + '\n' + note } : result
      } catch (error) {
        return failure(`Persistent command could not be applied: ${renderThrown(error)}`)
      } finally {
        if (activations.get(invocation.agent) === token) activations.delete(invocation.agent)
      }
    })()
  }

  ctx.commands.register({
    name: 'persistent',
    description: 'Start or control Codex-style persistent mode for a long-running objective',
    input: {
      hint: '[<objective> | on [<objective>] | resume | focus | off | pause | edit <objective> | clear | status]',
    },
    handler: prepareCommand,
  })

  /**
   * Engage persistent mode on an existing open goal. Shared by `resume` and
   * `arm` (which is `on` without an objective).
   */
  function resumeGoal(agent, current) {
    const state = stateOf(agent.session)
    if (current.phase === 'active' && current.activation === 'armed') {
      if (state && state.active === true) {
        return { kind: 'success', text: statusText(agent) }
      }
      // Already active and armed as a standard goal: engage persistent
      // mode through a no-op objective edit (the fold attaches to edit).
      ctx.goals.edit(agent, goalRef(current), { objective: current.objective })
      return success('Persistent mode engaged on the running goal.', agent)
    }
    ctx.goals.resume(agent, goalRef(current))
    return success('Persistent mode resumed.', agent)
  }

  /**
   * Armed persistent mode turns the next human message into the goal.
   *
   * The inbox announces a claimed message after its `agent/inbox/spliced`
   * append has finished publishing, and just before the step's system prompt
   * is assembled. Creating the goal here therefore does not re-enter an open
   * session append, and the very same turn already receives the persistent
   * policy section. Goal-round messages (source.kind === 'goal'), injected
   * context and other non-user sources are never objectives.
   */
  ctx.on('agent/inbox/claimed', ({ agent, message }) => {
    if (agent === undefined || message === undefined) return
    if (!message.source || message.source.kind !== 'user') return
    if (ctx.agents.get(agent.id) !== agent) return
    if (nextSelection.claim(agent, message)) return
    const session = agent.session
    const state = stateOf(session)
    if (!state || state.waiting !== true || state.active === true) return
    const text = Array.isArray(message.content)
      ? message.content.filter((block) => block && block.type === 'text' && typeof block.text === 'string')
          .map((block) => block.text)
          .join('\n')
          .trim()
      : ''
    if (text === '') return
    const goal = goalOf(agent)
    if (goal !== undefined && goal.phase !== 'complete') return
    try {
      ctx.goals.create(agent, { objective: text })
    } catch (error) {
      ctx.logger.warn(`persistent-mode: could not create the goal from the next message: ${renderThrown(error)}`)
    }
  })
}
