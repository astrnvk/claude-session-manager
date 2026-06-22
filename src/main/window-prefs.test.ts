// src/main/window-prefs.test.ts
// Unit tests for isBoundsValid and makeDebouncedSave.
//
// Uses vi.useFakeTimers() to control debounce timing without real waits.
// Mocks node:fs so atomicWriteJson does not touch the filesystem.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('node:fs', () => ({
  writeFileSync: vi.fn(),
  readFileSync: vi.fn(),
  renameSync: vi.fn(),
  existsSync: vi.fn(),
  rmSync: vi.fn(),
}))

// Import AFTER vi.mock — Vitest hoists vi.mock above imports automatically
import { writeFileSync, renameSync } from 'node:fs'
import { isBoundsValid, makeDebouncedSave, MIN_WIDTH, MIN_HEIGHT } from './window-prefs'
import { prefsPath } from './persistence'

const mockWriteFileSync = vi.mocked(writeFileSync)
const mockRenameSync    = vi.mocked(renameSync)

const USER_DATA_DIR = '/test/userData'

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------
// isBoundsValid
// ---------------------------------------------------------------------------

describe('isBoundsValid', () => {
  it('T1: returns true for a valid bounds object', () => {
    expect(isBoundsValid({ x: 100, y: 100, width: 500, height: 600 })).toBe(true)
  })

  it('T2: returns false when width is below MIN_WIDTH', () => {
    expect(isBoundsValid({ x: 100, y: 100, width: MIN_WIDTH - 1, height: 600 })).toBe(false)
  })

  it('T3: returns false when height is below MIN_HEIGHT', () => {
    expect(isBoundsValid({ x: 100, y: 100, width: 500, height: MIN_HEIGHT - 1 })).toBe(false)
  })

  it('T4: returns false for null', () => {
    expect(isBoundsValid(null)).toBe(false)
  })

  it('T5: returns false for empty object (missing fields)', () => {
    expect(isBoundsValid({})).toBe(false)
  })

  it('T6: returns false when x is not a number (string)', () => {
    expect(isBoundsValid({ x: '1', y: 0, width: 500, height: 600 })).toBe(false)
  })

  it('T7: returns false for non-finite x (Infinity)', () => {
    expect(isBoundsValid({ x: Infinity, y: 0, width: 500, height: 600 })).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// makeDebouncedSave
// ---------------------------------------------------------------------------

describe('makeDebouncedSave', () => {
  it('T8: calling save within delay does NOT write to disk', () => {
    const save = makeDebouncedSave(USER_DATA_DIR, 500)
    save({ x: 10, y: 20, width: 400, height: 500 })

    // Timer has not elapsed yet — no write should have happened
    expect(mockWriteFileSync).not.toHaveBeenCalled()
    expect(mockRenameSync).not.toHaveBeenCalled()

    vi.clearAllTimers()
  })

  it('T9: save persists the LAST bounds after delay elapses', () => {
    const save = makeDebouncedSave(USER_DATA_DIR, 500)
    const firstBounds  = { x: 10, y: 20, width: 400, height: 500 }
    const secondBounds = { x: 50, y: 60, width: 600, height: 700 }

    save(firstBounds)
    save(secondBounds)

    vi.advanceTimersByTime(500)

    // Should have written exactly once (coalesced)
    expect(mockWriteFileSync).toHaveBeenCalledTimes(1)

    // The written JSON should contain the LAST bounds (secondBounds)
    const [, writtenContent] = mockWriteFileSync.mock.calls[0] as [unknown, string, unknown]
    const parsed = JSON.parse(writtenContent) as { windowBounds: typeof secondBounds }
    expect(parsed.windowBounds).toEqual(secondBounds)
  })

  it('T10: rapid calls (3× within debounce window) coalesce into ONE disk write', () => {
    const save = makeDebouncedSave(USER_DATA_DIR, 500)

    save({ x: 0,  y: 0,  width: 400, height: 500 })
    vi.advanceTimersByTime(100)
    save({ x: 10, y: 10, width: 420, height: 520 })
    vi.advanceTimersByTime(100)
    save({ x: 20, y: 20, width: 440, height: 540 })
    vi.advanceTimersByTime(100)

    // Still within original 500ms window (100+100+100 = 300ms since last call)
    // — no write yet
    expect(mockWriteFileSync).not.toHaveBeenCalled()

    // Advance past the debounce delay from the last call
    vi.advanceTimersByTime(400)

    // Exactly ONE write should have fired
    expect(mockWriteFileSync).toHaveBeenCalledTimes(1)
    expect(mockRenameSync).toHaveBeenCalledTimes(1)
  })

  it('T11: debounced save uses atomicWriteJson + prefsPath under the hood', () => {
    const save = makeDebouncedSave(USER_DATA_DIR, 500)
    const bounds = { x: 100, y: 200, width: 360, height: 480 }
    save(bounds)

    vi.advanceTimersByTime(500)

    // atomicWriteJson writes to `${path}.tmp` then renames — both must use prefsPath
    const expectedPath = prefsPath(USER_DATA_DIR)
    expect(mockWriteFileSync).toHaveBeenCalledWith(
      `${expectedPath}.tmp`,
      expect.any(String),
      'utf8',
    )
    expect(mockRenameSync).toHaveBeenCalledWith(
      `${expectedPath}.tmp`,
      expectedPath,
    )
  })
})
