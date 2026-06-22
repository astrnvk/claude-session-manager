// src/shared/queue-state.test.ts
import { describe, it, expect } from 'vitest'
import type { QueueStep } from './ipc'
import { initialQueueState, seedQueue, reduceQueue } from './queue-state'

function makeStep(execIndex: number, overrides: Partial<QueueStep> = {}): QueueStep {
  return {
    lineNo: execIndex,
    raw: `step ${execIndex}`,
    kind: 'plain',
    execIndex,
    model: null,
    display: `step ${execIndex}`,
    status: 'pending',
    ...overrides,
  }
}

function makeSteps(n: number): QueueStep[] {
  return Array.from({ length: n }, (_, i) => makeStep(i + 1))
}

describe('initialQueueState', () => {
  it('starts with empty steps, null total, null startAt', () => {
    expect(initialQueueState.steps).toEqual([])
    expect(initialQueueState.total).toBeNull()
    expect(initialQueueState.startAt).toBeNull()
  })
})

describe('seedQueue', () => {
  it('counts only executable steps for total', () => {
    const steps: QueueStep[] = [
      makeStep(1),
      { lineNo: 2, raw: '# comment', kind: 'comment', execIndex: null, model: null, display: '# comment', status: 'pending' },
      makeStep(2),
    ]
    const state = seedQueue(steps)
    expect(state.total).toBe(2)
  })

  it('preserves the steps array reference', () => {
    const steps = makeSteps(3)
    const state = seedQueue(steps)
    expect(state.steps).toBe(steps)
  })

  it('sets startAt to null', () => {
    const state = seedQueue(makeSteps(3))
    expect(state.startAt).toBeNull()
  })
})

describe('reduceQueue — step running', () => {
  it('step event marks the given execIndex as running', () => {
    const state = seedQueue(makeSteps(3))
    const next = reduceQueue(state, { kind: 'step', current: 2, total: 3, task: 'foo' })
    expect(next.steps[1].status).toBe('running')
    expect(next.steps[0].status).toBe('pending')
    expect(next.steps[2].status).toBe('pending')
  })

  it('step event returns new state reference', () => {
    const state = seedQueue(makeSteps(3))
    const next = reduceQueue(state, { kind: 'step', current: 1, total: 3, task: 'foo' })
    expect(next).not.toBe(state)
  })
})

describe('reduceQueue — committed and noChanges', () => {
  it('committed event marks the step as done', () => {
    let state = seedQueue(makeSteps(3))
    state = reduceQueue(state, { kind: 'step', current: 2, total: 3, task: 'foo' })
    const next = reduceQueue(state, { kind: 'committed', step: 2 })
    expect(next.steps[1].status).toBe('done')
  })

  it('noChanges event marks the step as done', () => {
    let state = seedQueue(makeSteps(3))
    state = reduceQueue(state, { kind: 'step', current: 1, total: 3, task: 'foo' })
    const next = reduceQueue(state, { kind: 'noChanges', step: 1 })
    expect(next.steps[0].status).toBe('done')
  })

  it('duplicate committed is idempotent (returns same reference)', () => {
    let state = seedQueue(makeSteps(3))
    state = reduceQueue(state, { kind: 'committed', step: 2 })
    const afterFirst = state
    state = reduceQueue(state, { kind: 'committed', step: 2 })
    expect(state).toBe(afterFirst)
  })
})

describe('reduceQueue — loaded with startAt', () => {
  it('loaded updates total and startAt', () => {
    const state = seedQueue(makeSteps(27))
    const next = reduceQueue(state, { kind: 'loaded', total: 27, startAt: 1 })
    expect(next.total).toBe(27)
    expect(next.startAt).toBe(1)
  })

  it('loaded with startAt > 1 marks earlier steps as skipped', () => {
    const state = seedQueue(makeSteps(5))
    const next = reduceQueue(state, { kind: 'loaded', total: 5, startAt: 3 })
    expect(next.steps[0].status).toBe('skipped') // execIndex 1
    expect(next.steps[1].status).toBe('skipped') // execIndex 2
    expect(next.steps[2].status).toBe('pending') // execIndex 3 (startAt)
    expect(next.steps[3].status).toBe('pending')
    expect(next.steps[4].status).toBe('pending')
  })

  it('loaded with startAt 1 does not skip any steps', () => {
    const state = seedQueue(makeSteps(3))
    const next = reduceQueue(state, { kind: 'loaded', total: 3, startAt: 1 })
    expect(next.steps.every((s) => s.status === 'pending')).toBe(true)
  })

  it('loaded does not overwrite already-done steps with skipped', () => {
    let state = seedQueue(makeSteps(5))
    state = reduceQueue(state, { kind: 'committed', step: 1 }) // step 1 is done
    const next = reduceQueue(state, { kind: 'loaded', total: 5, startAt: 3 })
    expect(next.steps[0].status).toBe('done') // was done, stays done
    expect(next.steps[1].status).toBe('skipped') // was pending, becomes skipped
  })
})

describe('reduceQueue — stopping and exit', () => {
  it('stopping marks the currently-running step as error', () => {
    let state = seedQueue(makeSteps(3))
    state = reduceQueue(state, { kind: 'step', current: 2, total: 3, task: 'foo' })
    const next = reduceQueue(state, { kind: 'stopping' })
    expect(next.steps[1].status).toBe('error')
  })

  it('stopping is a no-op when no step is running', () => {
    const state = seedQueue(makeSteps(3))
    const next = reduceQueue(state, { kind: 'stopping' })
    expect(next).toBe(state)
  })

  it('non-zero exit marks the currently-running step as error', () => {
    let state = seedQueue(makeSteps(3))
    state = reduceQueue(state, { kind: 'step', current: 1, total: 3, task: 'foo' })
    const next = reduceQueue(state, { kind: 'exit', code: 1 })
    expect(next.steps[0].status).toBe('error')
  })

  it('exit code 0 is a no-op (unreached steps stay pending)', () => {
    const state = seedQueue(makeSteps(3))
    const next = reduceQueue(state, { kind: 'exit', code: 0 })
    expect(next).toBe(state)
  })

  it('exit null is a no-op when no step running', () => {
    const state = seedQueue(makeSteps(3))
    const next = reduceQueue(state, { kind: 'exit', code: null })
    expect(next).toBe(state)
  })
})

describe('reduceQueue — no-op events', () => {
  it('complete event is a no-op', () => {
    const state = seedQueue(makeSteps(3))
    const next = reduceQueue(state, { kind: 'complete' })
    expect(next).toBe(state)
  })

  it('model event is a no-op', () => {
    const state = seedQueue(makeSteps(3))
    const next = reduceQueue(state, { kind: 'model', model: 'sonnet' })
    expect(next).toBe(state)
  })

  it('shell event is a no-op', () => {
    const state = seedQueue(makeSteps(3))
    const next = reduceQueue(state, { kind: 'shell', task: 'cd foo' })
    expect(next).toBe(state)
  })

  it('limit event is a no-op (step stays running; pipeline-level concern)', () => {
    let state = seedQueue(makeSteps(3))
    state = reduceQueue(state, { kind: 'step', current: 1, total: 3, task: 'foo' })
    const next = reduceQueue(state, { kind: 'limit', step: 1, attempt: 1, waitMin: 5, resumeHHMM: '12:00' })
    expect(next).toBe(state)
  })
})

describe('reduceQueue — status precedence', () => {
  it('done does not regress to running (duplicate step marker ignored)', () => {
    let state = seedQueue(makeSteps(3))
    state = reduceQueue(state, { kind: 'committed', step: 2 }) // step 2 done
    const next = reduceQueue(state, { kind: 'step', current: 2, total: 3, task: 'foo' }) // late duplicate
    expect(next.steps[1].status).toBe('done')
    expect(next).toBe(state) // same reference — no change
  })

  it('error does not regress to running', () => {
    let state = seedQueue(makeSteps(3))
    state = reduceQueue(state, { kind: 'step', current: 2, total: 3, task: 'foo' })
    state = reduceQueue(state, { kind: 'stopping' }) // step 2 is now error
    const next = reduceQueue(state, { kind: 'step', current: 2, total: 3, task: 'foo' })
    expect(next.steps[1].status).toBe('error')
    expect(next).toBe(state)
  })

  it('pending does not change to pending (same-ref no-op)', () => {
    const state = seedQueue(makeSteps(3))
    // step event for an unknown execIndex (e.g. step 99) returns same ref
    const next = reduceQueue(state, { kind: 'step', current: 99, total: 3, task: 'foo' })
    expect(next).toBe(state)
  })
})

describe('reduceQueue — reference equality (same-ref when unchanged)', () => {
  it('complete returns same reference as input', () => {
    const state = seedQueue(makeSteps(3))
    expect(reduceQueue(state, { kind: 'complete' })).toBe(state)
  })

  it('exit 0 returns same reference as input', () => {
    const state = seedQueue(makeSteps(3))
    expect(reduceQueue(state, { kind: 'exit', code: 0 })).toBe(state)
  })

  it('unknown execIndex in committed returns same reference', () => {
    const state = seedQueue(makeSteps(3))
    expect(reduceQueue(state, { kind: 'committed', step: 99 })).toBe(state)
  })
})
