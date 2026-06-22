// src/shared/pipeline-state.test.ts
import { describe, it, expect } from 'vitest'
import { reducePipeline, initialState } from './pipeline-state'
import type { PipelineState } from './ipc'

const t = 1_000_000

const idle = initialState
const running: PipelineState = {
  ...idle,
  status: 'running',
  total: 27,
  current: 3,
  task: '@opus /gsd-plan-phase 3',
}
const waiting: PipelineState = {
  ...running,
  status: 'waiting',
  resumeAt: t + 47 * 60_000,
  attempt: 1,
}

describe('reducePipeline', () => {
  it('loaded → running, seeds total and current from startAt', () => {
    const s = reducePipeline(idle, { kind: 'loaded', total: 27, startAt: 1 }, t)
    expect(s.status).toBe('running')
    expect(s.total).toBe(27)
    expect(s.current).toBe(1)
  })

  it('step → updates current, total, task, clears model', () => {
    const s = reducePipeline(
      { ...running, model: 'opus' },
      { kind: 'step', current: 4, total: 27, task: '@opus foo' },
      t,
    )
    expect(s.current).toBe(4)
    expect(s.total).toBe(27)
    expect(s.task).toBe('@opus foo')
    expect(s.model).toBeNull()
    expect(s.status).toBe('running')
  })

  it('model → updates model field, status unchanged', () => {
    const s = reducePipeline(running, { kind: 'model', model: 'opus' }, t)
    expect(s.model).toBe('opus')
    expect(s.status).toBe('running')
  })

  it('shell → updates task, clears model', () => {
    const s = reducePipeline({ ...running, model: 'opus' }, { kind: 'shell', task: 'npm run test' }, t)
    expect(s.task).toBe('npm run test')
    expect(s.model).toBeNull()
    expect(s.status).toBe('running')
  })

  it('committed is a no-op when running (same reference)', () => {
    const s = reducePipeline(running, { kind: 'committed', step: 3 }, t)
    expect(s).toBe(running)
  })

  it('noChanges is a no-op when running (same reference)', () => {
    const s = reducePipeline(running, { kind: 'noChanges', step: 3 }, t)
    expect(s).toBe(running)
  })

  it('limit → waiting with computed resumeAt and attempt', () => {
    const s = reducePipeline(running, { kind: 'limit', step: 3, attempt: 1, waitMin: 47, resumeHHMM: '14:32' }, t)
    expect(s.status).toBe('waiting')
    expect(s.resumeAt).toBe(t + 47 * 60_000)
    expect(s.attempt).toBe(1)
  })

  it('complete → done, clears resumeAt', () => {
    const s = reducePipeline(running, { kind: 'complete' }, t)
    expect(s.status).toBe('done')
    expect(s.resumeAt).toBeNull()
  })

  it('stopping → error, clears resumeAt', () => {
    const s = reducePipeline(running, { kind: 'stopping' }, t)
    expect(s.status).toBe('error')
    expect(s.resumeAt).toBeNull()
  })

  it('exit 0 from running → done with exitCode', () => {
    const s = reducePipeline(running, { kind: 'exit', code: 0 }, t)
    expect(s.status).toBe('done')
    expect(s.exitCode).toBe(0)
  })

  it('exit non-zero from running → error with exitCode', () => {
    const s = reducePipeline(running, { kind: 'exit', code: 1 }, t)
    expect(s.status).toBe('error')
    expect(s.exitCode).toBe(1)
  })

  it('exit from already-done only records exitCode, keeps done status', () => {
    const done: PipelineState = { ...running, status: 'done', resumeAt: null }
    const s = reducePipeline(done, { kind: 'exit', code: 0 }, t)
    expect(s.status).toBe('done')
    expect(s.exitCode).toBe(0)
  })

  it('paused event sets status:paused and records step (V-09)', () => {
    const s = reducePipeline(running, { kind: 'paused', step: 5 }, t)
    expect(s.status).toBe('paused')
    expect(s.current).toBe(5)
    expect(s.resumeAt).toBeNull()
  })

  it('exit 0 from paused stays paused — does not flip to idle/done (V-10)', () => {
    const paused: PipelineState = { ...running, status: 'paused', resumeAt: null }
    const s = reducePipeline(paused, { kind: 'exit', code: 0 }, t)
    expect(s.status).toBe('paused')
  })

  it('exit non-zero from stopping resolves to idle — stop intent is not an error (V-06)', () => {
    const stopping: PipelineState = { ...running, status: 'stopping' }
    const s = reducePipeline(stopping, { kind: 'exit', code: 1 }, t)
    expect(s.status).toBe('idle')
    expect(s.exitCode).toBe(1)
  })

  describe('Pitfall 2 — waiting clears on any non-limit event', () => {
    it('step from waiting clears waiting', () => {
      const s = reducePipeline(waiting, { kind: 'step', current: 4, total: 27, task: '@opus foo' }, t)
      expect(s.status).toBe('running')
      expect(s.resumeAt).toBeNull()
      expect(s.current).toBe(4)
    })

    it('model from waiting clears waiting', () => {
      const s = reducePipeline(waiting, { kind: 'model', model: 'sonnet' }, t)
      expect(s.status).toBe('running')
      expect(s.resumeAt).toBeNull()
      expect(s.model).toBe('sonnet')
    })

    it('shell from waiting clears waiting', () => {
      const s = reducePipeline(waiting, { kind: 'shell', task: 'npm test' }, t)
      expect(s.status).toBe('running')
      expect(s.resumeAt).toBeNull()
    })

    it('committed from waiting clears waiting', () => {
      const s = reducePipeline(waiting, { kind: 'committed', step: 3 }, t)
      expect(s.status).toBe('running')
      expect(s.resumeAt).toBeNull()
    })

    it('noChanges from waiting clears waiting', () => {
      const s = reducePipeline(waiting, { kind: 'noChanges', step: 3 }, t)
      expect(s.status).toBe('running')
      expect(s.resumeAt).toBeNull()
    })
  })
})
