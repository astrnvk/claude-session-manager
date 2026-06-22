// src/main/persistence.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('node:fs', () => ({
  writeFileSync: vi.fn(),
  readFileSync: vi.fn(),
  renameSync: vi.fn(),
  existsSync: vi.fn(),
  rmSync: vi.fn(),
}))

// Import AFTER vi.mock — Vitest hoists vi.mock above imports automatically
import { writeFileSync, readFileSync, renameSync, existsSync, rmSync } from 'node:fs'
import {
  atomicWriteJson,
  readJsonOrNull,
  deleteIfExists,
  lastRunPath,
  prefsPath,
} from './persistence'

const mockWriteFileSync = vi.mocked(writeFileSync)
const mockReadFileSync  = vi.mocked(readFileSync)
const mockRenameSync    = vi.mocked(renameSync)
const mockExistsSync    = vi.mocked(existsSync)
const mockRmSync        = vi.mocked(rmSync)

beforeEach(() => {
  vi.clearAllMocks()
})

// ---------------------------------------------------------------------------
// atomicWriteJson
// ---------------------------------------------------------------------------

describe('atomicWriteJson', () => {
  it('T1: writes to ${path}.tmp THEN renames to path — order matters', () => {
    const callOrder: string[] = []
    mockWriteFileSync.mockImplementation(() => { callOrder.push('write') })
    mockRenameSync.mockImplementation(() => { callOrder.push('rename') })

    atomicWriteJson('/some/file.json', { a: 1 })

    expect(callOrder).toEqual(['write', 'rename'])
    expect(mockWriteFileSync).toHaveBeenCalledWith(
      '/some/file.json.tmp',
      expect.any(String),
      'utf8',
    )
    expect(mockRenameSync).toHaveBeenCalledWith(
      '/some/file.json.tmp',
      '/some/file.json',
    )
  })

  it('T2: serializes value with 2-space pretty-print so files are human-diffable', () => {
    atomicWriteJson('/some/file.json', { x: 42 })

    const [, content] = mockWriteFileSync.mock.calls[0] as [unknown, string, unknown]
    expect(content).toBe(JSON.stringify({ x: 42 }, null, 2))
    // Confirm indentation is present (not minified)
    expect(content).toContain('\n')
    expect(content).toContain('  ')
  })
})

// ---------------------------------------------------------------------------
// readJsonOrNull
// ---------------------------------------------------------------------------

describe('readJsonOrNull', () => {
  it('T3: returns null when existsSync returns false (no readFileSync call)', () => {
    mockExistsSync.mockReturnValue(false)

    const result = readJsonOrNull('/missing.json')

    expect(result).toBeNull()
    expect(mockReadFileSync).not.toHaveBeenCalled()
  })

  it('T4: returns parsed JSON when file exists', () => {
    mockExistsSync.mockReturnValue(true)
    mockReadFileSync.mockReturnValue('{"pid":1234,"startedAt":"2025-01-01T00:00:00Z","startAt":null,"workDir":null}')

    const result = readJsonOrNull<{ pid: number }>('/last-run.json')

    expect(result).toEqual({
      pid: 1234,
      startedAt: '2025-01-01T00:00:00Z',
      startAt: null,
      workDir: null,
    })
  })

  it('T5: throws SyntaxError when file exists but JSON is malformed', () => {
    mockExistsSync.mockReturnValue(true)
    mockReadFileSync.mockReturnValue('{ not valid json }')

    expect(() => readJsonOrNull('/corrupt.json')).toThrow(SyntaxError)
  })
})

// ---------------------------------------------------------------------------
// deleteIfExists
// ---------------------------------------------------------------------------

describe('deleteIfExists', () => {
  it('T6: calls rmSync with { force: true } (idempotent — no throw on missing file)', () => {
    deleteIfExists('/some/file.json')

    expect(mockRmSync).toHaveBeenCalledWith('/some/file.json', { force: true })
  })
})

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------

describe('lastRunPath', () => {
  it('T7: returns join(userDataDir, "last-run.json")', () => {
    const result = lastRunPath('/app/userData')
    // On all platforms join produces the right segment separator
    expect(result).toContain('last-run.json')
    expect(result).toContain('userData')
  })
})

describe('prefsPath', () => {
  it('T8: returns join(userDataDir, "prefs.json")', () => {
    const result = prefsPath('/app/userData')
    expect(result).toContain('prefs.json')
    expect(result).toContain('userData')
  })
})
