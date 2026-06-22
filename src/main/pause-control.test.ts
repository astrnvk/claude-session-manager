// src/main/pause-control.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('node:fs', () => ({
  writeFileSync: vi.fn(),
  rmSync: vi.fn(),
  readFileSync: vi.fn(),
}))

// Import AFTER vi.mock — Vitest hoists vi.mock above imports automatically
import { writeFileSync, rmSync } from 'node:fs'
import { writePauseSentinel, clearPauseSentinel, PAUSE_FILE } from './pause-control'

const mockWriteFileSync = vi.mocked(writeFileSync)
const mockRmSync = vi.mocked(rmSync)

beforeEach(() => {
  vi.clearAllMocks()
})

describe('PAUSE_FILE', () => {
  it('points to the hardcoded autopilot PAUSE sentinel path', () => {
    expect(PAUSE_FILE).toContain('autopilot')
    expect(PAUSE_FILE).toMatch(/PAUSE$/)
  })
})

describe('writePauseSentinel', () => {
  it('calls writeFileSync with PAUSE_FILE as first argument', () => {
    writePauseSentinel()
    expect(mockWriteFileSync).toHaveBeenCalledWith(PAUSE_FILE, '')
  })

  it('does not accept caller-supplied paths (function takes no arguments)', () => {
    // Calling with no args is valid TypeScript (function signature: () => void)
    writePauseSentinel()
    // The first argument to writeFileSync must always be the hardcoded PAUSE_FILE
    expect(mockWriteFileSync).toHaveBeenCalledWith(PAUSE_FILE, expect.anything())
  })

  it('writes an empty string to the sentinel file', () => {
    writePauseSentinel()
    const [, content] = mockWriteFileSync.mock.calls[0] as [unknown, string]
    expect(content).toBe('')
  })
})

describe('clearPauseSentinel', () => {
  it('calls rmSync with PAUSE_FILE and { force: true }', () => {
    clearPauseSentinel()
    expect(mockRmSync).toHaveBeenCalledWith(PAUSE_FILE, { force: true })
  })

  it('is idempotent (force:true means no throw if file absent)', () => {
    // { force: true } is the idempotency guarantee — no throw when file is missing
    clearPauseSentinel()
    expect(mockRmSync).toHaveBeenCalledWith(PAUSE_FILE, { force: true })
  })
})
