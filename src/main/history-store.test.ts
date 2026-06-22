// src/main/history-store.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('node:fs', () => ({
  existsSync:   vi.fn(),
  readdirSync:  vi.fn(),
  statSync:     vi.fn(),
  readFileSync: vi.fn(),
  renameSync:   vi.fn(),
  mkdirSync:    vi.fn(),
  openSync:     vi.fn(),
  readSync:     vi.fn(),
  closeSync:    vi.fn(),
}))

vi.mock('./persistence', () => ({
  readJsonOrNull:  vi.fn(),
  atomicWriteJson: vi.fn(),
}))

// Imports AFTER vi.mock — Vitest hoists vi.mock above imports automatically
import {
  existsSync,
  readdirSync,
  statSync,
  readFileSync,
  renameSync,
  mkdirSync,
  openSync,
  readSync,
  closeSync,
} from 'node:fs'
import { readJsonOrNull, atomicWriteJson } from './persistence'
import {
  makeRunId,
  listRuns,
  readStepLog,
  archiveLogs,
  finalizeRun,
} from './history-store'
import type { HistoryMeta } from './history-store'

const mockExistsSync   = vi.mocked(existsSync)
const mockReaddirSync  = vi.mocked(readdirSync)
const mockStatSync     = vi.mocked(statSync)
const mockReadFileSync = vi.mocked(readFileSync)
const mockRenameSync   = vi.mocked(renameSync)
const mockMkdirSync    = vi.mocked(mkdirSync)
const mockOpenSync     = vi.mocked(openSync)
const mockReadSync     = vi.mocked(readSync)
const mockCloseSync    = vi.mocked(closeSync)
const mockReadJsonOrNull  = vi.mocked(readJsonOrNull)
const mockAtomicWriteJson = vi.mocked(atomicWriteJson)

beforeEach(() => {
  vi.clearAllMocks()
})

// ---------------------------------------------------------------------------
// makeRunId
// ---------------------------------------------------------------------------

describe('makeRunId', () => {
  it('T1: replaces colons in ISO timestamp with dashes and appends pid', () => {
    const result = makeRunId('2026-06-22T14:30:00Z', 1234)
    expect(result).toBe('2026-06-22T14-30-00Z_1234')
  })
})

// ---------------------------------------------------------------------------
// listRuns
// ---------------------------------------------------------------------------

describe('listRuns', () => {
  it('T2: returns [] when historyDir does not exist', () => {
    mockExistsSync.mockReturnValue(false)
    const result = listRuns('/history')
    expect(result).toEqual([])
  })

  it('T3: returns 2 runs sorted by startedAt DESC', () => {
    const olderMeta: HistoryMeta = {
      runId: 'run-A', startedAt: '2026-06-20T10-00-00Z', endedAt: '2026-06-20T10-01-00Z',
      exitCode: 0, pid: 100, startAt: null, workDir: null,
    }
    const newerMeta: HistoryMeta = {
      runId: 'run-B', startedAt: '2026-06-22T14-00-00Z', endedAt: null,
      exitCode: null, pid: 200, startAt: null, workDir: null,
    }
    // historyDir exists; two sub-entries
    mockExistsSync.mockImplementation((p: unknown) => {
      const path = p as string
      if (path === '/history') return true
      if (path.endsWith('logs')) return false
      return false
    })
    mockReaddirSync.mockImplementation((p: unknown) => {
      if (p === '/history') return ['run-A', 'run-B'] as unknown as ReturnType<typeof readdirSync>
      return [] as unknown as ReturnType<typeof readdirSync>
    })
    mockStatSync.mockReturnValue({ isDirectory: () => true } as ReturnType<typeof statSync>)
    mockReadJsonOrNull.mockImplementation((path: string) => {
      if (path.includes('run-A')) return olderMeta as unknown
      if (path.includes('run-B')) return newerMeta as unknown
      return null
    })

    const result = listRuns('/history')

    expect(result).toHaveLength(2)
    // Most recent first
    expect(result[0].runId).toBe('run-B')
    expect(result[1].runId).toBe('run-A')
  })

  it('T4: skips dirs without valid meta.json', () => {
    mockExistsSync.mockImplementation((p: unknown) => {
      return p === '/history'
    })
    mockReaddirSync.mockReturnValue(['bad-run'] as unknown as ReturnType<typeof readdirSync>)
    mockStatSync.mockReturnValue({ isDirectory: () => true } as ReturnType<typeof statSync>)
    mockReadJsonOrNull.mockReturnValue(null)

    const result = listRuns('/history')
    expect(result).toEqual([])
  })

  it('T5: counts stepNN.log files in logs/ to populate stepCount', () => {
    const meta: HistoryMeta = {
      runId: 'run-C', startedAt: '2026-06-21T10-00-00Z', endedAt: null,
      exitCode: null, pid: 300, startAt: null, workDir: null,
    }
    // All existsSync calls return true: historyDir exists, logs dir exists
    mockExistsSync.mockReturnValue(true)
    mockReaddirSync.mockImplementation((p: unknown) => {
      const path = p as string
      if (path === '/history') return ['run-C'] as unknown as ReturnType<typeof readdirSync>
      // logs dir: 3 step log files + 1 unrelated file
      return ['step01.log', 'step02.log', 'step03.log', 'other.txt'] as unknown as ReturnType<typeof readdirSync>
    })
    mockStatSync.mockReturnValue({ isDirectory: () => true } as ReturnType<typeof statSync>)
    mockReadJsonOrNull.mockReturnValue(meta as unknown)

    const result = listRuns('/history')
    expect(result).toHaveLength(1)
    expect(result[0].stepCount).toBe(3)
  })
})

// ---------------------------------------------------------------------------
// readStepLog
// ---------------------------------------------------------------------------

describe('readStepLog', () => {
  it('T6: rejects invalid runId (path traversal attempt) — returns ok:false with "invalid runId"', () => {
    const result = readStepLog('/history', '../../etc/passwd', 1)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('invalid runId')
  })

  it('T7: rejects stepNo <= 0 or non-integer', () => {
    const zeroResult = readStepLog('/history', 'valid-run-id', 0)
    expect(zeroResult.ok).toBe(false)
    expect(zeroResult.error).toContain('invalid stepNo')

    const floatResult = readStepLog('/history', 'valid-run-id', 1.5)
    expect(floatResult.ok).toBe(false)
    expect(floatResult.error).toContain('invalid stepNo')
  })

  it('T8: returns ok:false when log file missing', () => {
    mockExistsSync.mockReturnValue(false)
    const result = readStepLog('/history', 'valid-run-id', 1)
    expect(result.ok).toBe(false)
    expect(result.error).toBe('log file not found')
  })

  it('T9: small file — returns ok:true with content, no truncated flag', () => {
    mockExistsSync.mockReturnValue(true)
    mockStatSync.mockReturnValue({ size: 100 } as ReturnType<typeof statSync>)
    mockReadFileSync.mockReturnValue('hello log content')

    const result = readStepLog('/history', 'valid-run-id', 1)
    expect(result.ok).toBe(true)
    expect(result.content).toBe('hello log content')
    expect(result.truncated).toBeUndefined()
  })

  it('T10: file > 5MB — returns ok:true with content (tail) and truncated:true', () => {
    const FIVE_MB = 5 * 1024 * 1024
    mockExistsSync.mockReturnValue(true)
    mockStatSync.mockReturnValue({ size: FIVE_MB + 1000 } as ReturnType<typeof statSync>)
    mockOpenSync.mockReturnValue(42 as unknown as ReturnType<typeof openSync>)
    // readSync fills the buffer; mock does nothing (buffer stays zeroed)
    mockReadSync.mockReturnValue(FIVE_MB)

    const result = readStepLog('/history', 'valid-run-id', 2)
    expect(result.ok).toBe(true)
    expect(result.truncated).toBe(true)
    // openSync called with file path and 'r'
    expect(mockOpenSync).toHaveBeenCalled()
    // closeSync always called (finally block)
    expect(mockCloseSync).toHaveBeenCalledWith(42)
  })
})

// ---------------------------------------------------------------------------
// archiveLogs
// ---------------------------------------------------------------------------

describe('archiveLogs', () => {
  it('T11: creates historyDir if missing, creates run dir, moves logs, writes meta.json', () => {
    // historyDir missing initially; src exists
    mockExistsSync.mockImplementation((p: unknown) => {
      const path = p as string
      if (path === '/history') return false      // historyDir missing → mkdirSync
      if (path === '/tmp/logs') return true       // srcLogsDir exists
      return false
    })

    const result = archiveLogs('/tmp/logs', '/history', 'run-123', '2026-06-22T14-00-00Z', 999, null, null)

    expect(result.ok).toBe(true)
    expect(result.archived).toBe(true)
    expect(mockMkdirSync).toHaveBeenCalled()
    expect(mockRenameSync).toHaveBeenCalled()
    expect(mockAtomicWriteJson).toHaveBeenCalled()
    // meta.json written with endedAt:null
    const [, meta] = mockAtomicWriteJson.mock.calls[0] as [string, HistoryMeta]
    expect(meta.endedAt).toBeNull()
    expect(meta.exitCode).toBeNull()
    expect(meta.runId).toBe('run-123')
  })

  it('T12: srcLogsDir missing — still writes meta.json, returns archived:false, ok:true', () => {
    mockExistsSync.mockImplementation((p: unknown) => {
      const path = p as string
      if (path === '/history') return true
      if (path === '/tmp/missing-logs') return false  // srcLogsDir missing
      return false
    })

    const result = archiveLogs('/tmp/missing-logs', '/history', 'run-456', '2026-06-22T15-00-00Z', 888, null, null)

    expect(result.ok).toBe(true)
    expect(result.archived).toBe(false)
    // rename was NOT called (no src to move)
    expect(mockRenameSync).not.toHaveBeenCalled()
    // meta.json still written
    expect(mockAtomicWriteJson).toHaveBeenCalled()
  })

  it('T13: rejects invalid runId', () => {
    const result = archiveLogs('/tmp/logs', '/history', '../evil', '2026-06-22T14-00-00Z', 1, null, null)
    expect(result.ok).toBe(false)
    expect(result.archived).toBe(false)
    expect(result.error).toContain('invalid runId')
  })
})

// ---------------------------------------------------------------------------
// finalizeRun
// ---------------------------------------------------------------------------

describe('finalizeRun', () => {
  it('T14: updates endedAt + exitCode in meta.json', () => {
    const existingMeta: HistoryMeta = {
      runId: 'run-789', startedAt: '2026-06-22T14-00-00Z', endedAt: null,
      exitCode: null, pid: 777, startAt: null, workDir: null,
    }
    mockReadJsonOrNull.mockReturnValue(existingMeta as unknown)

    finalizeRun('/history', 'run-789', '2026-06-22T14-05-00Z', 0)

    expect(mockAtomicWriteJson).toHaveBeenCalledOnce()
    const [, written] = mockAtomicWriteJson.mock.calls[0] as [string, HistoryMeta]
    expect(written.endedAt).toBe('2026-06-22T14-05-00Z')
    expect(written.exitCode).toBe(0)
  })

  it('T15: no-op when meta.json missing (readJsonOrNull returns null)', () => {
    mockReadJsonOrNull.mockReturnValue(null)

    finalizeRun('/history', 'run-missing', '2026-06-22T14-05-00Z', 1)

    expect(mockAtomicWriteJson).not.toHaveBeenCalled()
  })
})
