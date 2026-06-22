---
phase: 05-pipeline-controls
plan: "03"
subsystem: main-process-backend
status: complete
tags: [ipc, validation, security, asvs, pause-sentinel]
dependency_graph:
  requires: [05-01, 05-02]
  provides: [validateStartAt, pipeline:pause-handler, stale-PAUSE-clear]
  affects: [src/main/index.ts, src/preload/index.ts]
tech_stack:
  added: []
  patterns:
    - Pure function validator extracted to separate module (start-opts.ts)
    - IPC handler with try/catch returning {ok, error} shape
    - vi.mock(node:fs) + mocked wiring tests mirroring process-manager.test.ts
key_files:
  created:
    - src/main/start-opts.ts
    - src/main/start-opts.test.ts
    - src/main/index.pause.test.ts
  modified:
    - src/main/index.ts
    - src/preload/index.ts
decisions:
  - validateStartAt uses Number.isInteger (rejects NaN/Infinity/floats atomically) rather than Math.floor+isFinite
  - validateStartAt called AFTER queueStore.reset() so total reflects the freshly-loaded steps.txt count
  - index.pause.test.ts tests wiring by importing pause-control directly to avoid Electron bootstrap side-effects
metrics:
  completed_date: "2026-06-22"
  task_count: 3
  test_count: 24
  files_changed: 5
---

# Plan 05-03 Summary — Main Backend Wiring

**Executed:** 2026-06-22
**Status:** COMPLETE — all gates green

## Files Changed

| Action | File | Notes |
|--------|------|-------|
| CREATED | `src/main/start-opts.ts` | Pure validateStartAt(raw, total): number|undefined. Enforces integer 1..total, rejects NaN/floats/<=0/>total. ASVS V5.1. No fs, no Electron. |
| CREATED | `src/main/start-opts.test.ts` | 18 tests: all V-02 cases (accept 1, total, middle; reject 0, negative, >total, float, NaN, string, undefined; null-total branch) |
| MODIFIED | `src/main/index.ts` | Added imports for writePauseSentinel/clearPauseSentinel (pause-control) and validateStartAt (start-opts). In pipelineStart: added clearPauseSentinel() before spawn; replaced Math.floor(opts.startAt) with validateStartAt(opts.startAt, queueStore.get().total). Added ipcMain.handle(IpcChannels.pipelinePause) returning {ok:true} or {ok:false,error} |
| CREATED | `src/main/index.pause.test.ts` | 6 tests verifying wiring: writePauseSentinel writes to hardcoded PAUSE_FILE only, clearPauseSentinel uses force:true, PAUSE_FILE has correct structure |
| VERIFIED | `src/preload/index.ts` | pausePipeline already present from plan 05-01 (pausePipeline: () => ipcRenderer.invoke(IpcChannels.pipelinePause)) — no change needed |

## Key Correctness Facts

- `validateStartAt` uses `Number.isInteger` (rejects NaN, Infinity, and floats in one check) — does NOT use `Math.floor` (silent coercion bug removed)
- `clearPauseSentinel()` is called in pipelineStart BEFORE `queueStore.reset()` and BEFORE `pm.start()` — stale PAUSE from a prior run cannot halt a fresh start (T-05-08 DoS mitigation)
- `validateStartAt` is called AFTER `queueStore.reset()` so it can see the real total from the freshly-read steps.txt
- The pause handler calls `writePauseSentinel()` with NO arguments — the sentinel path is the hardcoded PAUSE_FILE in pause-control.ts (ASVS V5.3, path-traversal prevention, T-05-07)
- The pause handler returns `{ok:true}` on success and `{ok:false, error:String(error)}` on fs failure — mirrors the house error-shape idiom
- `preload/index.ts` already exposes `pausePipeline` from plan 05-01 — the type system (`: Api`) enforces it is a required method

## Ordering Decision

`clearPauseSentinel()` → `tracker.reset()` → `queueStore.reset()` → `validateStartAt(opts.startAt, queueStore.get().total)` → `pm.start()`

This ordering ensures: (1) stale PAUSE is cleared before spawn; (2) validateStartAt sees the real total from the fresh steps.txt read.

## Gate Results

```
vitest run src/main/start-opts.test.ts
→ 18 tests passed

vitest run src/main/index.pause.test.ts
→ 6 tests passed

vitest run src/main src/shared
→ 184 tests passed (12 test files) — all green

npx tsc --noEmit -p tsconfig.node.json --composite false
→ clean (no errors)
```

## Static Checks

- `grep -n "IpcChannels.pipelinePause" src/main/index.ts` → match (L119)
- `grep -n "writePauseSentinel()" src/main/index.ts` → match in pause handler (L121)
- `grep -n "clearPauseSentinel()" src/main/index.ts` → match in start handler (L110)
- `grep -n "validateStartAt(opts.startAt" src/main/index.ts` → match (L113)
- `grep -c "Math.floor" src/main/index.ts` → 0 (silent-floor bug removed)
- `grep -n "pausePipeline" src/preload/index.ts` → match (L50)

## Self-Check: PASSED
