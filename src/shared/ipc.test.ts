// src/shared/ipc.test.ts
import { describe, it, expect, expectTypeOf } from 'vitest'
import { IpcChannels, type Api } from './ipc'

describe('IPC contract', () => {
  it('exposes a stable ping channel name', () => {
    expect(IpcChannels.ping).toBe('ping')
  })

  it('Api declares a ping method returning Promise<string>', () => {
    expectTypeOf<Api['ping']>().toEqualTypeOf<() => Promise<string>>()
  })
})
