// src/shared/ipc.test.ts
import { describe, it, expect, expectTypeOf } from 'vitest'
import {
  IpcChannels,
  type Api,
  type PipelineStartOpts,
  type PipelineStartResult,
  type PipelineStopResult,
  type PipelineStdoutPayload,
  type PipelineLinePayload,
  type PipelineExitPayload,
  type PipelineState,
  type QueueState,
  type QueueMutationResult,
  type HistoryRun,
  type HistoryReadStepLogRequest,
  type HistoryReadStepLogResult,
} from './ipc'

describe('IPC contract — channel names', () => {
  it('exposes stable ping channel', () => {
    expect(IpcChannels.ping).toBe('ping')
  })

  it('exposes stable pipeline:start channel', () => {
    expect(IpcChannels.pipelineStart).toBe('pipeline:start')
  })

  it('exposes stable pipeline:stop channel', () => {
    expect(IpcChannels.pipelineStop).toBe('pipeline:stop')
  })

  it('exposes stable pipeline:stdout channel', () => {
    expect(IpcChannels.pipelineStdout).toBe('pipeline:stdout')
  })

  it('exposes stable pipeline:line channel', () => {
    expect(IpcChannels.pipelineLine).toBe('pipeline:line')
  })

  it('exposes stable pipeline:exit channel', () => {
    expect(IpcChannels.pipelineExit).toBe('pipeline:exit')
  })

  it('exposes stable pipeline:state:get channel', () => {
    expect(IpcChannels.pipelineStateGet).toBe('pipeline:state:get')
  })

  it('exposes stable pipeline:state:changed channel', () => {
    expect(IpcChannels.pipelineStateChanged).toBe('pipeline:state:changed')
  })

  it('exposes stable queue:get channel', () => {
    expect(IpcChannels.queueGet).toBe('queue:get')
  })

  it('exposes stable queue:changed channel', () => {
    expect(IpcChannels.queueChanged).toBe('queue:changed')
  })

  it('exposes stable pipeline:pause channel', () => {
    expect(IpcChannels.pipelinePause).toBe('pipeline:pause')
  })
})

describe('IPC contract — Api type signatures', () => {
  it('ping returns Promise<string>', () => {
    expectTypeOf<Api['ping']>().toEqualTypeOf<() => Promise<string>>()
  })

  it('startPipeline accepts opts and returns Promise<PipelineStartResult>', () => {
    expectTypeOf<Api['startPipeline']>().toEqualTypeOf<
      (opts: PipelineStartOpts) => Promise<PipelineStartResult>
    >()
  })

  it('stopPipeline returns Promise<PipelineStopResult>', () => {
    expectTypeOf<Api['stopPipeline']>().toEqualTypeOf<() => Promise<PipelineStopResult>>()
  })

  it('onStdout takes a callback and returns an unsubscribe fn', () => {
    expectTypeOf<Api['onStdout']>().toEqualTypeOf<
      (cb: (payload: PipelineStdoutPayload) => void) => () => void
    >()
  })

  it('onLine takes a callback and returns an unsubscribe fn', () => {
    expectTypeOf<Api['onLine']>().toEqualTypeOf<
      (cb: (payload: PipelineLinePayload) => void) => () => void
    >()
  })

  it('onExit takes a callback and returns an unsubscribe fn', () => {
    expectTypeOf<Api['onExit']>().toEqualTypeOf<
      (cb: (payload: PipelineExitPayload) => void) => () => void
    >()
  })

  it('getPipelineState returns Promise<PipelineState>', () => {
    expectTypeOf<Api['getPipelineState']>().toEqualTypeOf<() => Promise<PipelineState>>()
  })

  it('onPipelineState takes a callback and returns an unsubscribe fn', () => {
    expectTypeOf<Api['onPipelineState']>().toEqualTypeOf<
      (cb: (state: PipelineState) => void) => () => void
    >()
  })

  it('getQueue returns Promise<QueueState>', () => {
    expectTypeOf<Api['getQueue']>().toEqualTypeOf<() => Promise<QueueState>>()
  })

  it('onQueue takes a callback and returns an unsubscribe fn', () => {
    expectTypeOf<Api['onQueue']>().toEqualTypeOf<(cb: (s: QueueState) => void) => () => void>()
  })

  it('pausePipeline returns Promise<PipelineStopResult>', () => {
    expectTypeOf<Api['pausePipeline']>().toEqualTypeOf<() => Promise<PipelineStopResult>>()
  })

  it('stopping and paused are assignable to PipelineStatus', () => {
    expectTypeOf<'stopping'>().toMatchTypeOf<import('./ipc').PipelineStatus>()
    expectTypeOf<'paused'>().toMatchTypeOf<import('./ipc').PipelineStatus>()
  })
})

describe('queue mutation channels', () => {
  it('queueAdd channel name', () => {
    expect(IpcChannels.queueAdd).toBe('queue:add')
  })
  it('queueDelete channel name', () => {
    expect(IpcChannels.queueDelete).toBe('queue:delete')
  })
  it('queueReorder channel name', () => {
    expect(IpcChannels.queueReorder).toBe('queue:reorder')
  })
  it('Api has queueAdd, queueDelete, queueReorder methods', () => {
    // Compile-time type check — this test file imports Api; if Api is missing
    // these methods, tsc will fail on the type assertion below.
    type HasMethods = {
      queueAdd:     (payload: import('./ipc').QueueAddPayload)     => Promise<QueueMutationResult>
      queueDelete:  (payload: import('./ipc').QueueDeletePayload)  => Promise<QueueMutationResult>
      queueReorder: (payload: import('./ipc').QueueReorderPayload) => Promise<QueueMutationResult>
    } extends Pick<Api, 'queueAdd' | 'queueDelete' | 'queueReorder'> ? true : false
    const check: HasMethods = true
    expect(check).toBe(true)
  })
})

describe('history channels', () => {
  it('historyListRuns channel name', () => {
    expect(IpcChannels.historyListRuns).toBe('history:listRuns')
  })
  it('historyReadStepLog channel name', () => {
    expect(IpcChannels.historyReadStepLog).toBe('history:readStepLog')
  })
  it('Api has listHistoryRuns and readHistoryStepLog methods', () => {
    // Compile-time type check — if Api is missing these methods, tsc fails here.
    type HasHistoryMethods = {
      listHistoryRuns:    ()                                  => Promise<HistoryRun[]>
      readHistoryStepLog: (req: HistoryReadStepLogRequest)    => Promise<HistoryReadStepLogResult>
    } extends Pick<Api, 'listHistoryRuns' | 'readHistoryStepLog'> ? true : false
    const check: HasHistoryMethods = true
    expect(check).toBe(true)
  })
})
