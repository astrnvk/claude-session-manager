// src/main/pipeline-tracker.test.ts
import { describe, it, expect, vi } from 'vitest'
import { PipelineTracker } from './pipeline-tracker'
import { IpcChannels } from '../shared/ipc'

function makeTracker() {
  const send = vi.fn()
  const tracker = new PipelineTracker(send)
  return { tracker, send }
}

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
