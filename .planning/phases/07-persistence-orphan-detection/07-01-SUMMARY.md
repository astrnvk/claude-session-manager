---
phase: 07-persistence-orphan-detection
plan: "01"
subsystem: main-persistence
status: complete
tags: [persistence, atomic-write, orphan-detection, tasklist, taskkill]
dependency_graph:
  requires: []
  provides: [persistence-module, orphan-detect-module]
  affects: [07-02-main-wiring, 07-03-window-position]
tech_stack:
  added: []
  patterns: [atomic-tmp-rename, vi.mock-node-fs, vi.mock-node-child_process]
key_files:
  created:
    - src/main/persistence.ts
    - src/main/persistence.test.ts
    - src/main/orphan-detect.ts
    - src/main/orphan-detect.test.ts
  modified: []
decisions:
  - "atomicWriteJson uses writeFileSync to .tmp then renameSync — same proven pattern as steps-writer.ts"
  - "isPidAlive checks image name (powershell.exe) to guard against pid reuse"
  - "killTree treats 'not found' and exit 128 as success — process already gone"
  - "All persistence functions are synchronous (fs sync API) — called before window creation"
  - "Both isPidAlive and killTree validate pid via Number.isInteger && > 0 to prevent command injection"
metrics:
  duration: "~4 minutes"
  completed: "2026-06-22"
  tasks_completed: 1
  files_changed: 4
  tests_added: 20
  tests_total: 253
---

# Phase 07 Plan 01: Persistence + Orphan-Detect Modules Summary

## One-liner

Atomic JSON persistence (tmp+rename, typed LastRun/Prefs schemas) and Windows pid-liveness probe with powershell.exe image-name guard and taskkill /T /F tree-killer.

## What Was Built

### `src/main/persistence.ts`

Pure synchronous helpers for safe JSON file I/O:

- `atomicWriteJson(path, value)` — writes to `${path}.tmp`, then renames. JSON.stringify with indent 2.
- `readJsonOrNull<T>(path)` — returns null on missing file; throws SyntaxError on malformed JSON (caller handles).
- `deleteIfExists(path)` — `rmSync` with `{ force: true }`, idempotent.
- `lastRunPath(userDataDir)` / `prefsPath(userDataDir)` — canonical path helpers.
- Exported interfaces: `LastRun { pid, startedAt, startAt, workDir }` and `Prefs { windowBounds? }`.

### `src/main/persistence.test.ts`

8 tests using `vi.mock('node:fs')`:

| Test | Assertion |
|------|-----------|
| T1 | writeFileSync to .tmp called BEFORE renameSync (order enforced via call-order array) |
| T2 | JSON serialized with 2-space indent (human-diffable) |
| T3 | readJsonOrNull returns null on missing (existsSync=false, no readFileSync call) |
| T4 | readJsonOrNull returns parsed object on hit |
| T5 | readJsonOrNull throws SyntaxError on malformed JSON |
| T6 | deleteIfExists calls rmSync with `{ force: true }` |
| T7 | lastRunPath produces path containing 'last-run.json' and 'userData' |
| T8 | prefsPath produces path containing 'prefs.json' and 'userData' |

### `src/main/orphan-detect.ts`

Windows-specific pid liveness and tree-kill:

- `isPidAlive(pid)` — `tasklist /FI "PID eq N" /FO CSV /NH`; resolves `true` only when stdout contains `powershell.exe`. Invalid pids (non-integer, non-positive, NaN) return false without exec.
- `killTree(pid)` — `taskkill /PID N /T /F`; treats "not found" or "128" in error as success (process already gone). Invalid pids return `{ ok: false, error: 'invalid pid' }` without exec.

### `src/main/orphan-detect.test.ts`

12 tests using `vi.mock('node:child_process')`:

| Test | Assertion |
|------|-----------|
| T1 | isPidAlive calls exec with exact tasklist command |
| T2 | resolves true when stdout contains powershell.exe |
| T3 | resolves false on "No tasks are running" |
| T4 | resolves false when stdout shows chrome.exe (pid reuse guard) |
| T5 | resolves false on exec error |
| T6 | isPidAlive(0/-1/1.5/NaN) all false, exec NOT called |
| T7 | killTree calls exec with exact taskkill command |
| T8 | resolves { ok: true } on success |
| T9 | resolves { ok: true } on "not found" error (already gone) |
| T10 | resolves { ok: true } on "128" error (taskkill exit 128) |
| T11 | resolves { ok: false, error } on other failures |
| T12 | killTree(0/-1/1.5/NaN) all { ok:false, error:'invalid pid' }, exec NOT called |

## Gate Results

| Gate | Result |
|------|--------|
| `vitest run src/main src/shared` | PASS — 253 tests (233 prior + 20 new) |
| `tsc --noEmit -p tsconfig.node.json --composite false` | PASS — clean |
| `tsc --noEmit -p tsconfig.web.json` | PASS — clean |

## Key Correctness Facts

1. **Write order guaranteed**: T1 asserts `writeFileSync` before `renameSync` via a `callOrder` array — the test fails if the implementation swaps them.
2. **Pid reuse guard**: T4 passes `chrome.exe` stdout and asserts `false` — a process at the expected pid that isn't `powershell.exe` is treated as dead.
3. **Already-gone = success**: T9 and T10 verify that `killTree` returns `{ ok: true }` for "not found" and "128" errors — calling code doesn't need to distinguish "killed now" from "was already dead".
4. **Command injection prevention**: T6 and T12 verify that invalid pids resolve immediately without calling exec — no shell command is ever constructed from a non-positive or non-integer value.

## Commits

| Hash | Description |
|------|-------------|
| a57125e | feat(07-01): persistence module + orphan-detect — atomic JSON, pid liveness, kill tree |

## Deviations from Plan

None — plan executed exactly as written.

## Known Stubs

None. Both modules are complete pure helpers with no placeholder values.

## Threat Surface Scan

No new network endpoints or auth paths introduced. Both modules operate on local filesystem and local process table only. Threat model items addressed:
- Command injection via pid: mitigated by `Number.isInteger(pid) && pid > 0` pre-validation in both functions.
- Stale .tmp after crash: mitigated by idempotent overwrite on next `atomicWriteJson` call.
- Pid reuse false-positive: mitigated by powershell.exe image-name check in `isPidAlive`.

## Self-Check: PASSED

- [x] src/main/persistence.ts — FOUND
- [x] src/main/persistence.test.ts — FOUND
- [x] src/main/orphan-detect.ts — FOUND
- [x] src/main/orphan-detect.test.ts — FOUND
- [x] Commit a57125e — FOUND
- [x] 253 tests pass (233 + 20 new)
- [x] Both typechecks clean
