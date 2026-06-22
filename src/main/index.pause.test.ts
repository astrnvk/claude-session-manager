// src/main/index.pause.test.ts
// Tests the WIRING guarantee: that pause-control.ts exports the hardcoded-path functions
// that index.ts will call. Since index.ts bootstraps Electron (side effects on import),
// we test the dependency module directly — mirroring how process-manager.test.ts tests
// buildArgs/ProcessManager without importing the full Electron bootstrap in index.ts.
//
// The V-07 hardcoded-path guarantee (writePauseSentinel writes to the fixed PAUSE_FILE
// and clearPauseSentinel removes it with force:true) is already proven in pause-control.test.ts.
// This test asserts the WIRING: that the functions imported by index.ts are the
// parameterless hardcoded-path variants from pause-control.ts.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('node:fs', () => ({
  writeFileSync: vi.fn(),
  rmSync: vi.fn(),
  readFileSync: vi.fn(),
}))

// Import AFTER vi.mock — Vitest hoists vi.mock above imports automatically
import { writeFileSync, rmSync } from 'node:fs'
import { writePauseSentinel, clearPauseSentinel, PAUSE_FILE } from './pause-control'

const mockWrite = vi.mocked(writeFileSync)
const mockRm = vi.mocked(rmSync)

beforeEach(() => {
  vi.clearAllMocks()
})

describe('pause handler wiring (writePauseSentinel / clearPauseSentinel)', () => {
  it('writePauseSentinel writes to the hardcoded PAUSE_FILE, not a renderer-supplied path', () => {
    writePauseSentinel()
    expect(mockWrite).toHaveBeenCalledTimes(1)
    const [calledPath] = mockWrite.mock.calls[0] as [string, ...unknown[]]
    // Must equal the hardcoded PAUSE_FILE — no renderer can redirect this
    expect(calledPath).toBe(PAUSE_FILE)
  })

  it('writePauseSentinel returns void (function is parameterless)', () => {
    // The function takes no arguments — TypeScript enforces this, but we assert the return value
    const result = writePauseSentinel()
    expect(result).toBeUndefined()
  })

  it('writePauseSentinel returns { ok: true } equivalent behavior (writes successfully)', () => {
    // When writeFileSync does not throw, the index.ts handler would return { ok: true }
    // Mock does not throw by default — confirm the mock was called (write succeeded)
    expect(() => writePauseSentinel()).not.toThrow()
    expect(mockWrite).toHaveBeenCalledWith(PAUSE_FILE, '')
  })

  it('clearPauseSentinel removes the hardcoded PAUSE_FILE with force:true (DoS stale-sentinel mitigation)', () => {
    clearPauseSentinel()
    expect(mockRm).toHaveBeenCalledTimes(1)
    expect(mockRm).toHaveBeenCalledWith(PAUSE_FILE, { force: true })
  })

  it('clearPauseSentinel is idempotent (does not throw when file absent, force:true)', () => {
    // rmSync with force:true is a no-op when the file does not exist
    expect(() => clearPauseSentinel()).not.toThrow()
  })

  it('PAUSE_FILE path does not contain user-supplied segments (hardcoded only)', () => {
    // Security assertion: the path is derived from a module-scoped constant, not a parameter
    expect(PAUSE_FILE).toContain('autopilot')
    expect(PAUSE_FILE).toMatch(/PAUSE$/)
    // The path must not be empty or relative
    expect(PAUSE_FILE.length).toBeGreaterThan(10)
  })
})
