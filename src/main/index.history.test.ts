// src/main/index.history.test.ts
// Tests for the history archive + finalize wiring in index.ts.
//
// Strategy: test the extracted helper functions from index.history-helpers.ts
// (wireHistoryArchive, wireHistoryFinalize, handleListRuns, handleReadStepLog)
// which capture the same logic that index.ts delegates to — without importing
// the Electron bootstrap in index.ts.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('node:fs', () => ({
  writeFileSync: vi.fn(),
  readFileSync:  vi.fn(),
  renameSync:    vi.fn(),
  existsSync:    vi.fn(),
  rmSync:        vi.fn(),
  mkdirSync:     vi.fn(),
  readdirSync:   vi.fn(),
  statSync:      vi.fn(),
  openSync:      vi.fn(),
  readSync:      vi.fn(),
  closeSync:     vi.fn(),
}))

vi.mock('node:child_process', () => ({
  exec:  vi.fn(),
  spawn: vi.fn(),
}))

// Mock history-store so we can control its behavior independently
vi.mock('./history-store', () => ({
  makeRunId:   vi.fn(),
  archiveLogs: vi.fn(),
  listRuns:    vi.fn(),
  readStepLog: vi.fn(),
  finalizeRun: vi.fn(),
}))

// Import helpers AFTER vi.mock
import {
  wireHistoryArchive,
  wireHistoryFinalize,
  handleListRuns,
  handleReadStepLog,
  PRIOR_LOGS_DIR,
  type ArchiveDeps,
  type FinalizeDeps,
  type ListRunsDeps,
  type ReadStepLogDeps,
} from './index.history-helpers'
import {
  makeRunId,
  archiveLogs,
  listRuns,
  readStepLog,
  finalizeRun,
} from './history-store'
import type { HistoryRun, HistoryReadStepLogResult } from '../shared/ipc'

const mockMakeRunId   = vi.mocked(makeRunId)
const mockArchiveLogs = vi.mocked(archiveLogs)
const mockListRuns    = vi.mocked(listRuns)
const mockReadStepLog = vi.mocked(readStepLog)
const mockFinalizeRun = vi.mocked(finalizeRun)

beforeEach(() => {
  vi.clearAllMocks()
})

// ---------------------------------------------------------------------------
// T1: archiveLogs is called with the correct arguments on successful spawn
// ---------------------------------------------------------------------------
describe('T1: wireHistoryArchive — archiveLogs called with correct args', () => {
  it('calls archiveLogs(PRIOR_LOGS, historyDir, runId, ISO, pid, startAt, workDir)', () => {
    const runId = '2026-06-22T14-30-00Z_5432'
    mockMakeRunId.mockReturnValue(runId)
    mockArchiveLogs.mockReturnValue({ ok: true, archived: true })

    const pid = 5432
    const startedAtISO = '2026-06-22T14:30:00Z'
    const startAt = 3
    const workDir = 'C:\\myproject'
    const hDir = '/userData/history'

    const deps: ArchiveDeps = {
      historyDir: () => hDir,
      userDataDir: () => '/userData',
    }

    wireHistoryArchive(pid, startedAtISO, startAt, workDir, deps)

    expect(mockMakeRunId).toHaveBeenCalledWith(startedAtISO, pid)
    expect(mockArchiveLogs).toHaveBeenCalledWith(
      PRIOR_LOGS_DIR,
      hDir,
      runId,
      startedAtISO,
      pid,
      startAt,
      workDir,
    )
  })
})

// ---------------------------------------------------------------------------
// T2: archiveLogs NOT called when userDataDir is null (spawn not yet ready)
// ---------------------------------------------------------------------------
describe('T2: wireHistoryArchive — archiveLogs NOT called if userDataDir is null', () => {
  it('returns null and skips archiveLogs when userDataDir is null', () => {
    const deps: ArchiveDeps = {
      historyDir: () => { throw new Error('should not be called') },
      userDataDir: () => null,
    }

    const result = wireHistoryArchive(1234, '2026-06-22T14:30:00Z', null, null, deps)
    expect(result).toBeNull()
    expect(mockArchiveLogs).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// T3: currentRunId is set to the result of makeRunId after successful spawn
// ---------------------------------------------------------------------------
describe('T3: wireHistoryArchive — returns the runId from makeRunId', () => {
  it('returns the runId that makeRunId generated', () => {
    const runId = '2026-06-22T14-30-00Z_9999'
    mockMakeRunId.mockReturnValue(runId)
    mockArchiveLogs.mockReturnValue({ ok: true, archived: true })

    const deps: ArchiveDeps = {
      historyDir: () => '/userData/history',
      userDataDir: () => '/userData',
    }

    const result = wireHistoryArchive(9999, '2026-06-22T14:30:00Z', null, null, deps)
    expect(result).toBe(runId)
  })
})

// ---------------------------------------------------------------------------
// T4: pipeline:exit code=0 → finalizeRun called with (historyDir, runId, ISO, 0)
// ---------------------------------------------------------------------------
describe('T4: wireHistoryFinalize — finalizeRun called with code=0', () => {
  it('calls finalizeRun with the correct args on clean exit', () => {
    const runId = '2026-06-22T14-30-00Z_5432'
    let storedRunId: string | null = runId

    const deps: FinalizeDeps = {
      historyDir: () => '/userData/history',
      userDataDir: () => '/userData',
      currentRunId: () => storedRunId,
      setCurrentRunId: (id) => { storedRunId = id },
    }

    const endedAt = '2026-06-22T14:45:00Z'
    wireHistoryFinalize(0, endedAt, deps)

    expect(mockFinalizeRun).toHaveBeenCalledWith('/userData/history', runId, endedAt, 0)
  })
})

// ---------------------------------------------------------------------------
// T5: pipeline:exit code=null → finalizeRun called with code=null
// ---------------------------------------------------------------------------
describe('T5: wireHistoryFinalize — finalizeRun called with code=null', () => {
  it('calls finalizeRun with null exitCode (e.g. taskkill/signal)', () => {
    const runId = '2026-06-22T14-30-00Z_5432'
    let storedRunId: string | null = runId

    const deps: FinalizeDeps = {
      historyDir: () => '/userData/history',
      userDataDir: () => '/userData',
      currentRunId: () => storedRunId,
      setCurrentRunId: (id) => { storedRunId = id },
    }

    wireHistoryFinalize(null, '2026-06-22T14:45:00Z', deps)

    expect(mockFinalizeRun).toHaveBeenCalledWith(
      '/userData/history', runId, '2026-06-22T14:45:00Z', null,
    )
  })
})

// ---------------------------------------------------------------------------
// T6: pipeline:exit code=1 → finalizeRun called with code=1 (preserve all runs)
// ---------------------------------------------------------------------------
describe('T6: wireHistoryFinalize — finalizeRun called with code=1 (failed run preserved)', () => {
  it('calls finalizeRun with non-zero exitCode (history preserves all runs, not just clean)', () => {
    const runId = '2026-06-22T14-30-00Z_5432'
    let storedRunId: string | null = runId

    const deps: FinalizeDeps = {
      historyDir: () => '/userData/history',
      userDataDir: () => '/userData',
      currentRunId: () => storedRunId,
      setCurrentRunId: (id) => { storedRunId = id },
    }

    wireHistoryFinalize(1, '2026-06-22T14:45:00Z', deps)

    expect(mockFinalizeRun).toHaveBeenCalledWith(
      '/userData/history', runId, '2026-06-22T14:45:00Z', 1,
    )
  })
})

// ---------------------------------------------------------------------------
// T7: after finalize, currentRunId is reset to null
// ---------------------------------------------------------------------------
describe('T7: wireHistoryFinalize — currentRunId is reset to null after finalize', () => {
  it('calls setCurrentRunId(null) after finalizeRun succeeds', () => {
    const runId = '2026-06-22T14-30-00Z_5432'
    let storedRunId: string | null = runId

    const deps: FinalizeDeps = {
      historyDir: () => '/userData/history',
      userDataDir: () => '/userData',
      currentRunId: () => storedRunId,
      setCurrentRunId: (id) => { storedRunId = id },
    }

    wireHistoryFinalize(0, '2026-06-22T14:45:00Z', deps)
    expect(storedRunId).toBeNull()
  })

  it('sets currentRunId to null even when finalizeRun throws', () => {
    const runId = '2026-06-22T14-30-00Z_5432'
    let storedRunId: string | null = runId
    mockFinalizeRun.mockImplementation(() => { throw new Error('disk full') })

    const deps: FinalizeDeps = {
      historyDir: () => '/userData/history',
      userDataDir: () => '/userData',
      currentRunId: () => storedRunId,
      setCurrentRunId: (id) => { storedRunId = id },
    }

    // should not throw — errors are swallowed
    expect(() => wireHistoryFinalize(0, '2026-06-22T14:45:00Z', deps)).not.toThrow()
    expect(storedRunId).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// T8: history:listRuns handler delegates to listRuns(historyDir)
// ---------------------------------------------------------------------------
describe('T8: handleListRuns — delegates to listRuns(historyDir)', () => {
  it('returns the result from listRuns', () => {
    const mockRuns: HistoryRun[] = [
      { runId: '2026-06-22T14-30-00Z_5432', startedAt: '2026-06-22T14:30:00Z',
        endedAt: '2026-06-22T14:45:00Z', exitCode: 0, stepCount: 5 },
    ]
    mockListRuns.mockReturnValue(mockRuns)

    const deps: ListRunsDeps = {
      historyDir: () => '/userData/history',
      userDataDir: () => '/userData',
    }

    const result = handleListRuns(deps)
    expect(result).toEqual(mockRuns)
    expect(mockListRuns).toHaveBeenCalledWith('/userData/history')
  })

  it('returns [] when userDataDir is null', () => {
    const deps: ListRunsDeps = {
      historyDir: () => { throw new Error('should not be called') },
      userDataDir: () => null,
    }

    const result = handleListRuns(deps)
    expect(result).toEqual([])
    expect(mockListRuns).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// T9: history:readStepLog handler validates payload (rejects bad input)
// ---------------------------------------------------------------------------
describe('T9: handleReadStepLog — validates payload before delegating', () => {
  const deps: ReadStepLogDeps = {
    historyDir: () => '/userData/history',
    userDataDir: () => '/userData',
  }

  it('returns error when payload is null', () => {
    const result = handleReadStepLog(null, deps)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/invalid payload/)
  })

  it('returns error when runId is missing / empty', () => {
    const result = handleReadStepLog({ runId: '', stepNo: 1 }, deps)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/runId required/)
  })

  it('returns error when runId is not a string', () => {
    const result = handleReadStepLog({ runId: 42, stepNo: 1 }, deps)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/runId required/)
  })

  it('returns error when stepNo is 0', () => {
    const result = handleReadStepLog({ runId: '2026-06-22T14-30-00Z_5432', stepNo: 0 }, deps)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/invalid stepNo/)
  })

  it('returns error when stepNo is negative', () => {
    const result = handleReadStepLog({ runId: '2026-06-22T14-30-00Z_5432', stepNo: -1 }, deps)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/invalid stepNo/)
  })

  it('returns error when stepNo is a non-integer number (floors to 0)', () => {
    // 0.5 → Math.floor → 0 → invalid
    const result = handleReadStepLog({ runId: '2026-06-22T14-30-00Z_5432', stepNo: 0.5 }, deps)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/invalid stepNo/)
  })

  it('returns error when userDataDir is null', () => {
    const nullDeps: ReadStepLogDeps = {
      historyDir: () => '/userData/history',
      userDataDir: () => null,
    }
    const result = handleReadStepLog({ runId: '2026-06-22T14-30-00Z_5432', stepNo: 1 }, nullDeps)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/userDataDir not initialized/)
  })
})

// ---------------------------------------------------------------------------
// T10: history:readStepLog handler calls readStepLog with validated args
// ---------------------------------------------------------------------------
describe('T10: handleReadStepLog — passes validated args to readStepLog', () => {
  it('calls readStepLog(historyDir, runId, stepNo) with correct args', () => {
    const expected: HistoryReadStepLogResult = { ok: true, content: 'step log contents' }
    mockReadStepLog.mockReturnValue(expected)

    const deps: ReadStepLogDeps = {
      historyDir: () => '/userData/history',
      userDataDir: () => '/userData',
    }

    const result = handleReadStepLog(
      { runId: '2026-06-22T14-30-00Z_5432', stepNo: 3 },
      deps,
    )

    expect(result).toEqual(expected)
    expect(mockReadStepLog).toHaveBeenCalledWith('/userData/history', '2026-06-22T14-30-00Z_5432', 3)
  })

  it('floors a fractional stepNo >= 1 (e.g. 1.9 → 1)', () => {
    mockReadStepLog.mockReturnValue({ ok: true, content: 'ok' })

    const deps: ReadStepLogDeps = {
      historyDir: () => '/userData/history',
      userDataDir: () => '/userData',
    }

    handleReadStepLog({ runId: '2026-06-22T14-30-00Z_5432', stepNo: 1.9 }, deps)
    expect(mockReadStepLog).toHaveBeenCalledWith('/userData/history', '2026-06-22T14-30-00Z_5432', 1)
  })
})
