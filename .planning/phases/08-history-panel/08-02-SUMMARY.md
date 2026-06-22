---
phase: 08-history-panel
plan: "02"
subsystem: history-wiring
tags: [history, ipc-wiring, archive, finalize, vitest]
status: complete

dependency_graph:
  requires: [history-store, history-ipc-contract]
  provides: [history-main-wiring]
  affects: [src/main/index.ts, src/main/index.history-helpers.ts, src/main/index.history.test.ts]

tech_stack:
  added: []
  patterns:
    - Extracted wireHistoryArchive/wireHistoryFinalize helpers into index.history-helpers.ts (mirrors 07-02 index.persistence-helpers.ts pattern)
    - Lazy historyDir() thunk — not called until userDataDir is set in whenReady
    - module-scope currentRunId mutated via setCurrentRunId dep injection for testability
    - vi.mock('./history-store') + vi.mock('node:fs') dual-mock pattern for pure helper tests

key_files:
  created:
    - src/main/index.history-helpers.ts
    - src/main/index.history.test.ts
  modified:
    - src/main/index.ts

decisions:
  - Extracted wireHistoryArchive, wireHistoryFinalize, handleListRuns, handleReadStepLog into index.history-helpers.ts for testability without Electron bootstrap
  - archive called INSIDE onSpawned callback only (spawn success path) — not before pm.start
  - finalize runs for ANY exit code (0, null, non-zero) — history preserves all runs
  - archive failure is non-blocking (console.warn only); spawn continues regardless
  - currentRunId mutation exposed via setCurrentRunId dep so tests can assert reset-to-null without module state side effects
  - startedAtISO captured BEFORE pm.start so archive + last-run.json share the same timestamp

metrics:
  duration: "~10 minutes"
  completed: "2026-06-22"
  tasks_completed: 4
  files_changed: 3
---

# Phase 8 Plan 02: Main Wiring — Archive on Start + Finalize on Exit + IPC Handlers Summary

Wired history-store into the main process: archive prior C:/tmp/autopilot/logs/ on each pipelineStart spawn, finalize meta.json on pipeline:exit for any exit code, and registered two new IPC handlers (historyListRuns, historyReadStepLog) with payload validation.

## Files Changed

| File | Change | Key additions |
|------|--------|---------------|
| `src/main/index.history-helpers.ts` | Created | 4 exported helpers: wireHistoryArchive, wireHistoryFinalize, handleListRuns, handleReadStepLog + PRIOR_LOGS_DIR constant |
| `src/main/index.history.test.ts` | Created | 19 tests T1-T10 covering archive args, skip on null userDataDir, currentRunId set/reset, finalize for all 3 exit codes, listRuns delegation, readStepLog payload validation |
| `src/main/index.ts` | Modified | Added history helpers import, historyDir() lazy thunk, currentRunId state, archive call in onSpawned, finalize call in pipeline:exit, 2 new ipcMain.handle registrations |

## Gate Results

| Gate | Result |
|------|--------|
| `vitest run src/main src/shared` | 316/316 passed (297 prior + 19 new) |
| `tsc --noEmit -p tsconfig.node.json --composite false` | Clean |
| `tsc --noEmit -p tsconfig.web.json` | Clean |

## Key Correctness Facts

- `wireHistoryArchive` runs inside `onSpawned` callback only (never before `pm.start`)
- `currentRunId` is set to the SAME `runId` that `makeRunId(startedAtISO, pid)` produced
- `wireHistoryFinalize` fires for ALL exit codes (0, null, non-zero) — history preserves failed runs too
- Archive failure returns early with `console.warn` but does NOT reject the spawn promise
- `handleReadStepLog` validates payload before delegating — renderer cannot cause a crash
- `historyDir()` is a lazy thunk, not called at module scope — safe before `app.whenReady()`

## Deviations from Plan

None — plan executed exactly as written. The PLAN.md suggested the alternative of inlining logic directly in index.ts, but also recommended the helper-extraction approach as best for testability. Used the helper-extraction approach consistently.

## Known Stubs

None.

## Threat Flags

None — path traversal mitigations are in history-store.ts (RUN_ID_RE) which was implemented in 08-01. The readStepLog handler validates runId format and stepNo range before delegating.

## Self-Check: PASSED

- `src/main/index.history-helpers.ts` exists
- `src/main/index.history.test.ts` exists
- Commit 41b5a24 confirmed in git log
