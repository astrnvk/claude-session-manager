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
})
