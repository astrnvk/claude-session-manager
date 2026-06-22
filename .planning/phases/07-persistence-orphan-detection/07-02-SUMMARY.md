---
phase: 07-persistence-orphan-detection
plan: "02"
subsystem: main-wiring
status: complete
tags: [persistence, orphan-detection, ipc-wiring, process-manager, dialog]
dependency_graph:
  requires: [07-01-persistence-module, 07-01-orphan-detect-module]
  provides: [last-run-write-on-spawn, orphan-detection-on-app-ready, before-quit-cleanup]
  affects: [07-03-window-position]
tech_stack:
  added: []
  patterns: [extracted-pure-helpers-for-testing, injected-deps-pattern, vi.mock-node-fs]
key_files:
  created:
    - src/main/index.persistence-helpers.ts
    - src/main/index.persistence.test.ts
  modified:
    - src/main/index.ts
    - src/main/process-manager.ts
    - src/main/process-manager.test.ts
decisions:
  - "Extracted handleOrphanDetection(deps) and handleExitClear(code, deps) into index.persistence-helpers.ts — avoids importing Electron bootstrap in tests (mirrors pause-control pattern)"
  - "onSpawned callback fires after this.pid set but before attach — guarantees pid is captured even if attach throws"
  - "before-quit uses quitting re-entry guard in closure scope; app.exit(0) after pm.stop() to avoid infinite event loop"
  - "handleExitClear clears on code===0 OR code==null (taskkill on Windows sets null); preserves on non-zero for orphan recovery"
  - "handleOrphanDetection always calls deleteLastRun after the alive/dead check — stale marker removed regardless of kill/ignore choice"
metrics:
  duration: "~6 minutes"
  completed: "2026-06-22"
  tasks_completed: 1
  files_changed: 5
  tests_added: 15
  tests_total: 268
---

# Phase 07 Plan 02: Main Wiring — Last-Run + Orphan Detection Summary

## One-liner

Wired persistence and orphan-detection helpers into main lifecycle: onSpawned callback writes last-run.json on spawn, handleExitClear clears it on code 0/null, handleOrphanDetection probes liveness and shows dialog on app-ready, before-quit cleans up with re-entry guard.

## What Was Built

### `src/main/process-manager.ts` — onSpawned callback

Changed `start(opts)` to `start(opts, onSpawned?)`. The optional callback fires:
- **After** `this.pid = child.pid ?? null` is set (pid is guaranteed valid)
- **Before** `this.attach(...)` calls (so pid is captured even if attach throws)
- Only when `this.pid != null` (never fires on spawn-gives-undefined-pid edge case)
- Never fires if `spawn(...)` throws (the catch block returns `{ok: false}`)

### `src/main/index.persistence-helpers.ts` (new)

Extracted pure orchestration helpers with injected deps for testability:

- `handleOrphanDetection(deps: OrphanDeps): Promise<boolean>` — reads last-run, probes isPidAlive, shows dialog, optionally killTree, always deletes stale marker. Returns true if a live orphan was found.
- `handleExitClear(code: number | null, deps: ExitClearDeps): void` — clears last-run when `code === 0 || code == null`; preserves on non-zero.

### `src/main/index.ts` — orchestration wiring

1. **New imports**: `dialog` from electron; `atomicWriteJson`, `readJsonOrNull`, `deleteIfExists`, `lastRunPath`, `LastRun` from `./persistence`; `isPidAlive`, `killTree` from `./orphan-detect`; `handleOrphanDetection`, `handleExitClear` from `./index.persistence-helpers`
2. **Module-scope**: `let userDataDir: string | null = null` and `function lrp(): string` (throws if called before whenReady sets it)
3. **app.whenReady async callback**: sets `userDataDir = app.getPath('userData')`, then `await handleOrphanDetection(...)` before `createWindow()`
4. **pipelineStart handler**: passes `onSpawned` callback to `pm.start(...)` that writes `last-run.json` with `{pid, startedAt, startAt, workDir}`
5. **send() function**: delegates to `handleExitClear(code, {...})` in the `pipelineExit` branch
6. **before-quit handler**: `let quitting = false` re-entry guard; `await pm.stop()` then `deleteIfExists(lrp())` then `app.exit(0)`

### `src/main/process-manager.test.ts` — 4 new tests

| Test | Behavior |
|------|----------|
| T1 | onSpawned invoked exactly once on successful spawn |
| T2 | onSpawned NOT invoked when spawn throws |
| T3 | start without callback still returns `{ok:true, pid}` (backward-compat) |
| T4 | onSpawned receives same pid as result.pid |

### `src/main/index.persistence.test.ts` (new) — 11 tests

| Test | Behavior |
|------|----------|
| T1 | No last-run.json: isPidAlive/dialog/killTree all not called |
| T2 | Dead-pid stale: clears last-run.json, no dialog |
| T3 | Alive-pid: showDialog called with correct args |
| T4 | Kill tree choice (0): killTree called, last-run cleared |
| T5 | Ignore choice (1): killTree NOT called, last-run cleared |
| T6 | pipelineStart onSpawned closure writes correct LastRun shape |
| T7 | pm.start fails: onSpawned not invoked, no write |
| T8 | pipeline:exit code=0: deleteLastRun called |
| T9 | pipeline:exit code=null: deleteLastRun called |
| T10 | pipeline:exit code=1: deleteLastRun NOT called |
| T10b | pipeline:exit code=2,127: deleteLastRun NOT called |

## Gate Results

| Gate | Result |
|------|--------|
| `vitest run src/main src/shared` | PASS — 268 tests (253 prior + 15 new) |
| `tsc --noEmit -p tsconfig.node.json --composite false` | PASS — clean |
| `tsc --noEmit -p tsconfig.web.json` | PASS — clean |

## Key Correctness Facts

1. **onSpawned fires after pid is set, before attach**: the callback is placed between `this.pid = child.pid ?? null` and `this.attach(...)` — if attach throws, the pid was already captured by the callback.
2. **Clean exit defined as code 0 OR null**: `code == null` (loose equality) catches both `null` and `undefined`; on Windows after `taskkill`, `child.on('close')` fires with `null`. Non-zero codes preserve `last-run.json`.
3. **before-quit re-entry guard**: `let quitting = false` is closure-scoped, not module-scoped — this matches the `app.on('before-quit', ...)` registration inside `whenReady` and correctly prevents double-stop on second event.
4. **lrp() guard**: throws `Error('userDataDir not yet set')` if called before `app.whenReady` sets `userDataDir` — makes miscall timing explicit rather than silently failing.
5. **deleteLastRun always called** after alive/dead check in handleOrphanDetection — stale marker is removed whether the orphan was killed, ignored, or already-dead.

## Commits

| Hash | Description |
|------|-------------|
| 5638633 | feat(07-02): main wiring — last-run.json + orphan detection on app-ready |

## Deviations from Plan

### Added `index.persistence-helpers.ts` (minor structural addition)

- **Reason**: The plan suggested either extracting a `wireOrphanDetection(deps)` helper OR using `vi.mock('electron', ...)`. The helper extraction was chosen because it avoids mocking the full Electron module (which would require typing all electron exports) and produces cleaner, more focused tests.
- **Impact**: One extra file (`index.persistence-helpers.ts`); `index.ts` delegates to it instead of inlining. Behavior is identical.

## Known Stubs

None. All persistence logic is fully wired — `last-run.json` is written, read, and deleted at the correct lifecycle points.

## Threat Surface Scan

No new network endpoints introduced. New surfaces:
- `dialog.showMessageBoxSync` exposes a native dialog on app-ready if an orphan is detected — this is intentional UX. The dialog message includes `last.pid` (a number), `last.startedAt` (an ISO string from our own write), and `last.workDir` (a path we wrote). No user-supplied input flows into `exec` commands — all exec calls are in `orphan-detect.ts` which validates pids via `Number.isInteger && > 0`.

## Self-Check: PASSED

- [x] src/main/index.ts — FOUND (modified)
- [x] src/main/process-manager.ts — FOUND (modified)
- [x] src/main/process-manager.test.ts — FOUND (modified)
- [x] src/main/index.persistence-helpers.ts — FOUND (created)
- [x] src/main/index.persistence.test.ts — FOUND (created)
- [x] Commit 5638633 — FOUND
- [x] 268 tests pass (253 + 15 new)
- [x] Both typechecks clean
