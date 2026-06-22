import { vi, describe, it, expect, beforeEach } from 'vitest'

const { showMock, isSupportedMock, NotificationMock } = vi.hoisted(() => {
  const showMock = vi.fn()
  const isSupportedMock = vi.fn()
  const NotificationMock = vi.fn().mockImplementation(() => ({ show: showMock }))
  return { showMock, isSupportedMock, NotificationMock }
})

vi.mock('electron', () => ({
  Notification: Object.assign(NotificationMock, { isSupported: isSupportedMock }),
}))

import { makeResumeToast } from './resume-toast'
import type { PipelineState } from '../shared/ipc'

const stateAt = (s: Partial<PipelineState>): PipelineState => ({
  status: 'running', current: 3, total: 27, task: null, model: null,
  resumeAt: null, attempt: null, exitCode: null, ...s,
})

beforeEach(() => { vi.clearAllMocks(); isSupportedMock.mockReturnValue(true) })

describe('makeResumeToast', () => {
  it('T1: isSupported() false → no Notification constructed, no show() called', () => {
    isSupportedMock.mockReturnValue(false)
    const showResumeToast = makeResumeToast({ iconPath: 'path' })
    showResumeToast(stateAt({}))
    expect(NotificationMock).not.toHaveBeenCalled()
    expect(showMock).not.toHaveBeenCalled()
  })

  it('T2: isSupported() true → Notification constructed with correct args', () => {
    const showResumeToast = makeResumeToast({ iconPath: 'path' })
    showResumeToast(stateAt({ current: 3, total: 27 }))
    expect(NotificationMock).toHaveBeenCalledWith({
      title: 'Claude resumed',
      body: 'Step 3 of 27 is running again.',
      icon: 'path',
    })
  })

  it('T3: n.show() is called exactly once', () => {
    const showResumeToast = makeResumeToast({ iconPath: 'path' })
    showResumeToast(stateAt({ current: 3, total: 27 }))
    expect(showMock).toHaveBeenCalledTimes(1)
  })

  it('T4: state.current null → body shows "Step ? of ?"', () => {
    const showResumeToast = makeResumeToast({})
    showResumeToast(stateAt({ current: null, total: null }))
    expect(NotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({ body: 'Step ? of ? is running again.' }),
    )
  })

  it('T5: Notification constructor throws → caught, does NOT propagate', () => {
    NotificationMock.mockImplementationOnce(() => { throw new Error('boom') })
    const showResumeToast = makeResumeToast({})
    expect(() => showResumeToast(stateAt({}))).not.toThrow()
  })

  it('T6: makeResumeToast returns a function (factory pattern verified)', () => {
    const result = makeResumeToast({})
    expect(typeof result).toBe('function')
  })
})
