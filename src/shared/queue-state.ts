// src/shared/queue-state.ts
import type { QueueState, QueueStep, QueueStepStatus } from './ipc'
import type { ParseEvent } from './stdout-parser'

export const initialQueueState: QueueState = { steps: [], total: null, startAt: null }

export function seedQueue(steps: QueueStep[]): QueueState {
  const execCount = steps.filter((s) => s.execIndex != null).length
  return { steps, total: execCount, startAt: null }
}

// Precedence: error > done > running > skipped > pending
// A step never regresses to a lower rank, with a special guard for 'running'
// (which must not overwrite 'done' or 'error' from a duplicate step marker).
const RANK: Record<QueueStepStatus, number> = {
  pending: 0,
  skipped: 1,
  running: 2,
  done: 3,
  error: 4,
}

function setStatus(state: QueueState, execIndex: number, next: QueueStepStatus): QueueState {
  const idx = state.steps.findIndex((s) => s.execIndex === execIndex)
  if (idx === -1) return state // unknown step — no-op
  const cur = state.steps[idx].status
  // No regression for non-running statuses (e.g. done stays done on duplicate committed).
  if (next !== 'running' && RANK[next] <= RANK[cur]) return state
  // 'running' may advance pending/skipped but must not overwrite done/error.
  if (next === 'running' && (cur === 'done' || cur === 'error')) return state
  // No-op if already at target status.
  if (cur === next) return state
  const steps = state.steps.slice()
  steps[idx] = { ...steps[idx], status: next }
  return { ...state, steps }
}

// Marks the currently-running step (if any) as error — used for stopping/non-zero-exit.
function markRunningError(state: QueueState): QueueState {
  const idx = state.steps.findIndex((s) => s.status === 'running')
  if (idx === -1) return state
  const steps = state.steps.slice()
  steps[idx] = { ...steps[idx], status: 'error' }
  return { ...state, steps }
}

export function reduceQueue(state: QueueState, event: ParseEvent): QueueState {
  switch (event.kind) {
    case 'loaded': {
      let next: QueueState = { ...state, total: event.total, startAt: event.startAt }
      // Steps with execIndex < startAt haven't run (or were intentionally skipped) — mark them.
      if (event.startAt > 1) {
        const steps = next.steps.map((s) =>
          s.execIndex != null && s.execIndex < event.startAt && s.status === 'pending'
            ? ({ ...s, status: 'skipped' } as QueueStep)
            : s,
        )
        next = { ...next, steps }
      }
      return next
    }
    case 'step':       return setStatus(state, event.current, 'running')
    case 'committed':  return setStatus(state, event.step, 'done')
    case 'noChanges':  return setStatus(state, event.step, 'done')
    case 'stopping':   return markRunningError(state)
    case 'exit':       return event.code === 0 ? state : markRunningError(state)
    // model/shell/limit/complete: no per-step status change.
    // limit keeps the step running (pipeline-level concept owned by Phase 3).
    // exit 0 / complete: unreached stay pending, done stay done.
    default:           return state
  }
}
