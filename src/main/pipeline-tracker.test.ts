// src/main/pipeline-tracker.test.ts
import { describe, it, expect, vi } from 'vitest'
import { PipelineTracker } from './pipeline-tracker'
import { IpcChannels } from '../shared/ipc'

function makeTracker() {
  const send = vi.fn()
  const tracker = new PipelineTracker(send)
  return { tracker, send }
}

function makeTrackerWithResume() {
  const send = vi.fn()
  const onResume = vi.fn()
  const tracker = new PipelineTracker(send, onResume)
  return { tracker, send, onResume }
}

// Helper strings that drive specific transitions via parseLine
const LINE_LOADED = 'Loaded 27 step(s). Starting at 1.'
const LINE_LIMIT  = 'Usage limit hit at step 3 (attempt 1). Waiting 47 min, resume ~14:32.'
const LINE_STEP   = '=== [4/27] @opus task ==='
const LINE_MODEL  = '[model: opus]'
const LINE_SHELL  = '  [shell] npm test'
const LINE_COMMITTED = 'Committed step 4.'
const LINE_NO_CHANGES = 'Step 4 made no file changes; nothing to commit.'

describe('PipelineTracker', () => {
  it('starts with idle state', () => {
    const { tracker } = makeTracker()
    expect(tracker.get().status).toBe('idle')
  })

  it('transitions to running on loaded line', () => {
    const { tracker } = makeTracker()
    tracker.onLine('Loaded 27 step(s). Starting at 1.')
    expect(tracker.get().status).toBe('running')
    expect(tracker.get().total).toBe(27)
  })

  it('pushes pipelineStateChanged on state change', () => {
    const { tracker, send } = makeTracker()
    tracker.onLine('Loaded 27 step(s). Starting at 1.')
    expect(send).toHaveBeenCalledWith(IpcChannels.pipelineStateChanged, expect.objectContaining({ status: 'running' }))
  })

  it('does NOT push when state is unchanged (same reference)', () => {
    const { tracker, send } = makeTracker()
    tracker.onLine('Loaded 27 step(s). Starting at 1.')
    send.mockClear()
    // committed while running is a no-op
    tracker.onLine('  Committed step 1.')
    expect(send).not.toHaveBeenCalled()
  })

  it('does NOT push for unrecognized lines', () => {
    const { tracker, send } = makeTracker()
    tracker.onLine('some random output that matches nothing')
    expect(send).not.toHaveBeenCalled()
  })

  it('onExit records exit code and transitions to done', () => {
    const { tracker, send } = makeTracker()
    tracker.onLine('Loaded 3 step(s). Starting at 1.')
    send.mockClear()
    tracker.onExit(0)
    expect(tracker.get().status).toBe('done')
    expect(tracker.get().exitCode).toBe(0)
    expect(send).toHaveBeenCalledWith(IpcChannels.pipelineStateChanged, expect.objectContaining({ status: 'done' }))
  })

  it('reset restores idle state', () => {
    const { tracker } = makeTracker()
    tracker.onLine('Loaded 3 step(s). Starting at 1.')
    expect(tracker.get().status).toBe('running')
    tracker.reset()
    expect(tracker.get().status).toBe('idle')
  })

  it('get() returns the current state snapshot', () => {
    const { tracker } = makeTracker()
    tracker.onLine('=== [2/5] @opus task ===')
    expect(tracker.get().current).toBe(2)
    expect(tracker.get().total).toBe(5)
  })
})

describe('onResume callback', () => {
  // T1 — Without callback: no throw on any transition
  it('T1: no callback — existing behavior unchanged (no throw on any transition)', () => {
    const { tracker } = makeTracker()
    expect(() => {
      tracker.onLine(LINE_LOADED)
      tracker.onLine(LINE_LIMIT)
      tracker.onLine(LINE_STEP)
    }).not.toThrow()
  })

  // T2 — idle→running (loaded event) does NOT fire callback
  it('T2: idle → running (loaded event) does NOT fire onResume', () => {
    const { tracker, onResume } = makeTrackerWithResume()
    tracker.onLine(LINE_LOADED)
    expect(tracker.get().status).toBe('running')
    expect(onResume).not.toHaveBeenCalled()
  })

  // T3 — running→waiting→running fires callback ONCE
  it('T3: running → waiting (limit) → running (step) fires onResume exactly once', () => {
    const { tracker, onResume } = makeTrackerWithResume()
    tracker.onLine(LINE_LOADED)  // idle → running
    tracker.onLine(LINE_LIMIT)   // running → waiting
    tracker.onLine(LINE_STEP)    // waiting → running  ← fires here
    expect(onResume).toHaveBeenCalledTimes(1)
  })

  // T4 — callback receives post-transition state with status:'running' and resumeAt:null
  it('T4: callback receives state with status running and resumeAt null', () => {
    const { tracker, onResume } = makeTrackerWithResume()
    tracker.onLine(LINE_LOADED)
    tracker.onLine(LINE_LIMIT)
    tracker.onLine(LINE_STEP)
    const receivedState = onResume.mock.calls[0][0]
    expect(receivedState.status).toBe('running')
    expect(receivedState.resumeAt).toBeNull()
  })

  // T5 — waiting→waiting (limit while already waiting) does NOT fire callback
  it('T5: waiting → waiting (limit while already waiting) does NOT fire onResume', () => {
    const { tracker, onResume } = makeTrackerWithResume()
    tracker.onLine(LINE_LOADED)
    tracker.onLine(LINE_LIMIT)   // running → waiting
    tracker.onLine(LINE_LIMIT)   // waiting → waiting (no-op or re-enters waiting)
    expect(onResume).not.toHaveBeenCalled()
  })

  // T6 — waiting→running on model event fires callback
  it('T6: waiting → running on model event fires onResume', () => {
    const { tracker, onResume } = makeTrackerWithResume()
    tracker.onLine(LINE_LOADED)
    tracker.onLine(LINE_LIMIT)
    tracker.onLine(LINE_MODEL)
    expect(onResume).toHaveBeenCalledTimes(1)
    expect(onResume.mock.calls[0][0].status).toBe('running')
  })

  // T7 — waiting→running on shell event fires callback
  it('T7: waiting → running on shell event fires onResume', () => {
    const { tracker, onResume } = makeTrackerWithResume()
    tracker.onLine(LINE_LOADED)
    tracker.onLine(LINE_LIMIT)
    tracker.onLine(LINE_SHELL)
    expect(onResume).toHaveBeenCalledTimes(1)
    expect(onResume.mock.calls[0][0].status).toBe('running')
  })

  // T8 — waiting→running on committed event fires callback
  it('T8: waiting → running on committed event fires onResume', () => {
    const { tracker, onResume } = makeTrackerWithResume()
    tracker.onLine(LINE_LOADED)
    tracker.onLine(LINE_LIMIT)
    tracker.onLine(LINE_COMMITTED)
    expect(onResume).toHaveBeenCalledTimes(1)
    expect(onResume.mock.calls[0][0].status).toBe('running')
  })

  // T9 — waiting→running on noChanges event fires callback
  it('T9: waiting → running on noChanges event fires onResume', () => {
    const { tracker, onResume } = makeTrackerWithResume()
    tracker.onLine(LINE_LOADED)
    tracker.onLine(LINE_LIMIT)
    tracker.onLine(LINE_NO_CHANGES)
    expect(onResume).toHaveBeenCalledTimes(1)
    expect(onResume.mock.calls[0][0].status).toBe('running')
  })

  // T10 — exit from waiting does NOT fire callback (transitions to done/error, not running)
  it('T10: exit from waiting does NOT fire onResume (transition to done/error, not running)', () => {
    const { tracker, onResume } = makeTrackerWithResume()
    tracker.onLine(LINE_LOADED)
    tracker.onLine(LINE_LIMIT)
    tracker.onExit(1)
    expect(onResume).not.toHaveBeenCalled()
    // Confirm we did transition (to done or error)
    expect(['done', 'error']).toContain(tracker.get().status)
  })
})
