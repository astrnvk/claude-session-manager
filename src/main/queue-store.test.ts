// src/main/queue-store.test.ts
import { describe, it, expect } from 'vitest'
import { QueueStore } from './queue-store'

function makeFakeSend(): { calls: Array<{ channel: string; payload: unknown }>; fn: (ch: string, p: unknown) => void } {
  const calls: Array<{ channel: string; payload: unknown }> = []
  return { calls, fn: (channel, payload) => calls.push({ channel, payload }) }
}

describe('QueueStore — get and reset', () => {
  it('get() returns initialQueueState before reset', () => {
    const { fn } = makeFakeSend()
    const store = new QueueStore(fn)
    const state = store.get()
    expect(state.steps).toEqual([])
    expect(state.total).toBeNull()
  })

  it('reset() reads steps.txt and seeds the queue, then pushes queue:changed', () => {
    const { fn, calls } = makeFakeSend()
    const store = new QueueStore(fn)
    store.reset()
    const state = store.get()
    // Real steps.txt has 27 executable steps
    expect(state.total).toBe(27)
    expect(state.steps.length).toBeGreaterThan(0)
    // reset() pushes the seeded state via queue:changed
    expect(calls.length).toBe(1)
    expect(calls[0].channel).toBe('queue:changed')
  })

  it('reset() degrades gracefully when steps.txt is missing (no throw)', () => {
    const { fn, calls } = makeFakeSend()
    const store = new QueueStore(fn, 'C:\\nonexistent\\path\\steps.txt')
    expect(() => store.reset()).not.toThrow()
    const state = store.get()
    expect(state.steps).toEqual([])
    expect(state.total).toBeNull()
    // Still pushes queue:changed (with empty state)
    expect(calls.length).toBe(1)
    expect(calls[0].channel).toBe('queue:changed')
  })

  it('reset() clears previous state on re-run', () => {
    const { fn } = makeFakeSend()
    const store = new QueueStore(fn)
    store.reset()
    // Advance some steps
    store.onLine('=== [1/27] @sonnet /gsd-execute-phase 1 ===')
    store.onLine('  Committed step 1.')
    expect(store.get().steps.find((s) => s.execIndex === 1)?.status).toBe('done')
    // Reset should restore all pending
    store.reset()
    const afterReset = store.get()
    expect(afterReset.steps.every((s) => s.execIndex == null || s.status === 'pending')).toBe(true)
  })
})

describe('QueueStore — onLine', () => {
  it('step marker sets step running and pushes queue:changed', () => {
    const { fn, calls } = makeFakeSend()
    const store = new QueueStore(fn)
    store.reset()
    calls.length = 0 // clear the reset push

    store.onLine('=== [1/27] @sonnet /gsd-execute-phase 1 ===')
    expect(calls.length).toBe(1)
    expect(calls[0].channel).toBe('queue:changed')
    const state = calls[0].payload as { steps: Array<{ execIndex: number | null; status: string }> }
    expect(state.steps.find((s) => s.execIndex === 1)?.status).toBe('running')
  })

  it('committed marker sets step done', () => {
    const { fn, calls } = makeFakeSend()
    const store = new QueueStore(fn)
    store.reset()
    store.onLine('=== [2/27] @opus /gsd-plan-phase 2 ===')
    calls.length = 0

    store.onLine('  Committed step 2.')
    expect(calls.length).toBe(1)
    const state = calls[0].payload as { steps: Array<{ execIndex: number | null; status: string }> }
    expect(state.steps.find((s) => s.execIndex === 2)?.status).toBe('done')
  })

  it('unrecognised line produces no push (same-ref dedupe)', () => {
    const { fn, calls } = makeFakeSend()
    const store = new QueueStore(fn)
    store.reset()
    calls.length = 0

    store.onLine('some random output')
    expect(calls.length).toBe(0)
  })
})

describe('QueueStore — onExit', () => {
  it('non-zero exit marks currently-running step as error', () => {
    const { fn, calls } = makeFakeSend()
    const store = new QueueStore(fn)
    store.reset()
    store.onLine('=== [1/27] @sonnet /gsd-execute-phase 1 ===')
    calls.length = 0

    store.onExit(1)
    expect(calls.length).toBe(1)
    const state = calls[0].payload as { steps: Array<{ execIndex: number | null; status: string }> }
    expect(state.steps.find((s) => s.execIndex === 1)?.status).toBe('error')
  })

  it('exit 0 with no running step produces no push', () => {
    const { fn, calls } = makeFakeSend()
    const store = new QueueStore(fn)
    store.reset()
    calls.length = 0

    store.onExit(0)
    expect(calls.length).toBe(0)
  })
})
