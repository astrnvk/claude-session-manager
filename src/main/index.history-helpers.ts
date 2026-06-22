// src/main/index.history-helpers.ts
// Extracted orchestration helpers for history archive + finalize wiring.
// Kept in a separate module so tests can exercise the logic without
// bootstrapping the full Electron app (no side-effectful imports here).

import {
  makeRunId,
  archiveLogs,
  listRuns,
  readStepLog,
  finalizeRun,
} from './history-store'
import type { HistoryRun, HistoryReadStepLogResult } from '../shared/ipc'

/** The fixed source-logs directory that run.ps1 writes step logs into. */
export const PRIOR_LOGS_DIR = 'C:\\tmp\\autopilot\\logs'

// ---------------------------------------------------------------------------
// Archive deps
// ---------------------------------------------------------------------------

export interface ArchiveDeps {
  historyDir: () => string
  userDataDir: () => string | null
}

/**
 * Wires the history archive step inside the pipelineStart onSpawned callback.
 * Returns the runId that was generated (so the caller can store it as currentRunId),
 * or null if userDataDir is not yet set (should not happen in normal flow).
 *
 * Errors from archiveLogs are logged as warnings and do NOT block the spawn.
 */
export function wireHistoryArchive(
  pid: number,
  startedAtISO: string,
  startAt: number | null,
  workDir: string | null,
  deps: ArchiveDeps,
): string | null {
  if (deps.userDataDir() == null) return null
  const runId = makeRunId(startedAtISO, pid)
  const result = archiveLogs(
    PRIOR_LOGS_DIR,
    deps.historyDir(),
    runId,
    startedAtISO,
    pid,
    startAt,
    workDir,
  )
  if (!result.ok) {
    console.warn(`[history] archive failed: ${result.error}`)
    // Non-blocking — the spawn continues without history archive
  }
  return runId
}

// ---------------------------------------------------------------------------
// Finalize deps
// ---------------------------------------------------------------------------

export interface FinalizeDeps {
  historyDir: () => string
  userDataDir: () => string | null
  currentRunId: () => string | null
  setCurrentRunId: (id: string | null) => void
}

/**
 * Wires the history finalize step inside the pipeline:exit handler.
 * Updates the run's meta.json with endedAt + exitCode for ANY exit code.
 * History preserves all runs (success, failure, null) for inspection.
 * Errors are logged as warnings and do NOT propagate.
 */
export function wireHistoryFinalize(
  exitCode: number | null,
  endedAtISO: string,
  deps: FinalizeDeps,
): void {
  const runId = deps.currentRunId()
  if (runId == null || deps.userDataDir() == null) return
  try {
    finalizeRun(deps.historyDir(), runId, endedAtISO, exitCode)
  } catch (e) {
    console.warn('[history] finalize failed:', e)
  }
  deps.setCurrentRunId(null)
}

// ---------------------------------------------------------------------------
// IPC handler logic
// ---------------------------------------------------------------------------

export interface ListRunsDeps {
  historyDir: () => string
  userDataDir: () => string | null
}

/**
 * Handler logic for history:listRuns.
 * Returns an empty array if userDataDir is not ready or if listing fails.
 */
export function handleListRuns(deps: ListRunsDeps): HistoryRun[] {
  if (deps.userDataDir() == null) return []
  try {
    return listRuns(deps.historyDir())
  } catch (e) {
    console.warn('[history] listRuns failed:', e)
    return []
  }
}

export interface ReadStepLogDeps {
  historyDir: () => string
  userDataDir: () => string | null
}

/**
 * Handler logic for history:readStepLog.
 * Validates the raw IPC payload before delegating to history-store.readStepLog.
 * Renderer cannot make this crash — all invalid input returns {ok:false, error:...}.
 */
export function handleReadStepLog(
  raw: unknown,
  deps: ReadStepLogDeps,
): HistoryReadStepLogResult {
  if (deps.userDataDir() == null) {
    return { ok: false, error: 'userDataDir not initialized' }
  }
  const p = raw as Record<string, unknown> | null
  if (p == null || typeof p !== 'object') {
    return { ok: false, error: 'invalid payload' }
  }
  const runId  = typeof p.runId === 'string' ? p.runId : ''
  const stepNo = typeof p.stepNo === 'number' ? Math.floor(p.stepNo) : 0
  if (!runId)    return { ok: false, error: 'runId required' }
  if (stepNo < 1) return { ok: false, error: 'invalid stepNo' }
  return readStepLog(deps.historyDir(), runId, stepNo)
}
