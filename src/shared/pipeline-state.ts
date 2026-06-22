// src/shared/pipeline-state.ts
import type { PipelineState, PipelineStatus } from './ipc'
import type { ParseEvent } from './stdout-parser'

export const initialState: PipelineState = {
  status: 'idle',
  current: null,
  total: null,
  task: null,
  model: null,
  resumeAt: null,
  attempt: null,
  exitCode: null,
}

export function reducePipeline(s: PipelineState, e: ParseEvent, now: number): PipelineState {
  switch (e.kind) {
    case 'loaded':
      return { ...s, status: 'running', total: e.total, current: e.startAt }

    case 'step': {
      const base =
        s.status === 'waiting'
          ? { ...s, status: 'running' as PipelineStatus, resumeAt: null }
          : s
      return { ...base, current: e.current, total: e.total, task: e.task, model: null }
    }

    case 'model': {
      const base =
        s.status === 'waiting'
          ? { ...s, status: 'running' as PipelineStatus, resumeAt: null }
          : s
      return { ...base, model: e.model }
    }

    case 'shell': {
      const base =
        s.status === 'waiting'
          ? { ...s, status: 'running' as PipelineStatus, resumeAt: null }
          : s
      return { ...base, task: e.task, model: null }
    }

    case 'committed':
    case 'noChanges':
      if (s.status === 'waiting')
        return { ...s, status: 'running' as PipelineStatus, resumeAt: null }
      return s

    case 'limit':
      return { ...s, status: 'waiting', resumeAt: now + e.waitMin * 60_000, attempt: e.attempt }

    case 'complete':
      return { ...s, status: 'done', resumeAt: null }

    case 'stopping':
      return { ...s, status: 'error', resumeAt: null }

    case 'paused':
      return { ...s, status: 'paused', current: e.step, resumeAt: null }

    case 'exit':
      if (s.status === 'done' || s.status === 'error' || s.status === 'paused')
        return { ...s, exitCode: e.code }
      if (s.status === 'stopping')
        return { ...s, status: 'idle', exitCode: e.code, resumeAt: null }
      return e.code === 0
        ? { ...s, status: 'done', exitCode: e.code, resumeAt: null }
        : { ...s, status: 'error', exitCode: e.code, resumeAt: null }

    default:
      return s
  }
}
