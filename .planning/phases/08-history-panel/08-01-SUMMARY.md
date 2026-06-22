---
phase: 08-history-panel
plan: "01"
subsystem: history-store
tags: [history, ipc-contract, fs-mock, vitest]
status: complete

dependency_graph:
  requires: []
  provides: [history-store, history-ipc-contract]
  affects: [src/shared/ipc.ts, src/preload/index.ts, src/main/history-store.ts]

tech_stack:
  added: []
  patterns:
    - vi.mock('node:fs') + vi.mock('./persistence') dual-mock pattern for pure fs-module tests
    - openSync/readSync/closeSync tail-read with try/finally for 5MB cap
    - RUN_ID_RE whitelist validation before any path join (path traversal prevention)

key_files:
  created:
    - src/main/history-store.ts
    - src/main/history-store.test.ts
  modified:
    - src/shared/ipc.ts
    - src/shared/ipc.test.ts
    - src/preload/index.ts

decisions:
  - Mocked both node:fs AND ./persistence in history-store.test.ts so tests control readJsonOrNull/atomicWriteJson directly without wiring real fs through persistence
  - Used top-level openSync/readSync/closeSync imports (not require() inside function) per implementation note
  - archiveLogs returns ok:true/archived:false when srcLogsDir missing — run dir + meta.json still written so subsequent finalizeRun has a target

metrics:
  duration: "~12 minutes"
  completed: "2026-06-22"
  tasks_completed: 5
  files_changed: 5
---

# Phase 8 Plan 01: IPC Contract + history-store Module Summary

Established the typed IPC contract for history reads and implemented the pure history-store module (makeRunId, listRuns, readStepLog, archiveLogs, finalizeRun) with full path-traversal protection and 5MB tail-read cap.

## Files Changed

| File | Change | Key additions |
|------|--------|---------------|
| `src/shared/ipc.ts` | Modified | 2 channels, 3 types (HistoryRun, HistoryReadStepLogRequest, HistoryReadStepLogResult), 2 Api methods |
| `src/shared/ipc.test.ts` | Modified | `describe('history channels')` block — 3 tests for channel names + Api type check |
| `src/preload/index.ts` | Modified | 2 invoke wrappers: listHistoryRuns, readHistoryStepLog |
| `src/main/history-store.ts` | Created | 5 exports: makeRunId, listRuns, readStepLog, archiveLogs, finalizeRun |
| `src/main/history-store.test.ts` | Created | 15 tests T1–T15, vi.mock('node:fs') + vi.mock('./persistence') |

## Gate Results

| Gate | Result |
|------|--------|
| `vitest run src/main src/shared` | 297/297 passed (279 prior + 18 new) |
| `tsc --noEmit -p tsconfig.node.json --composite false` | Clean |
| `tsc --noEmit -p tsconfig.web.json` | Clean |

## Key Correctness Facts

- `IpcChannels.historyListRuns === 'history:listRuns'`, `IpcChannels.historyReadStepLog === 'history:readStepLog'`
- `RUN_ID_RE = /^[A-Za-z0-9\-_T:]+$/` — validated in readStepLog, archiveLogs, finalizeRun before any path join
- `makeRunId('2026-06-22T14:30:00Z', 1234)` → `'2026-06-22T14-30-00Z_1234'` (colons to dashes)
- 5MB tail: `openSync` + `readSync(fd, buf, 0, MAX, size - MAX)` + `closeSync` in try/finally; returns `{ok:true, content, truncated:true}`
- `listRuns` silently skips dirs where `readJsonOrNull` returns null (no valid meta.json)
- `archiveLogs` with missing srcLogsDir: still creates runDir + writes meta.json → returns `{ok:true, archived:false}`
- `finalizeRun` is a no-op when meta.json missing (readJsonOrNull returns null)
- Module has zero Electron imports — safe for unit testing without Electron context

## Deviations from Plan

None — plan executed exactly as written. One minor deviation (Rule 1 auto-fix): the test for T5 originally used `(p: unknown) => true` as a mockImplementation with an unused parameter which triggered a tsc TS6133 error; replaced with `mockReturnValue(true)`.

## Known Stubs

None.

## Threat Flags

None — path traversal mitigations (RUN_ID_RE, stepNo integer check) implemented as specified in the plan's threat model.

## Self-Check: PASSED

- `src/main/history-store.ts` exists
- `src/main/history-store.test.ts` exists
- Commit 788232d confirmed in git log
