---
phase: 07-persistence-orphan-detection
plan: "03"
subsystem: window-position-persistence
status: complete
tags: [persistence, window-bounds, debounce, electron-screen, bounds-validation]
dependency_graph:
  requires: [07-01-persistence-module]
  provides: [window-bounds-persist, debounced-save, bounds-validation]
  affects: []
tech_stack:
  added: []
  patterns: [debounced-save, display-fit-check, vi-fake-timers-debounce, atomic-write]
key_files:
  created:
    - src/main/window-prefs.ts
    - src/main/window-prefs.test.ts
  modified:
    - src/main/index.ts
decisions:
  - "isBoundsValid rejects non-finite numbers (Infinity/NaN) — guards against poisoned prefs.json written by a crash or external tool"
  - "Display-fit check uses ANY overlap with workArea — a window partially on a secondary monitor is valid; only fully off-screen positions fall back to defaults"
  - "close handler bypasses debounce and calls atomicWriteJson directly — captures exact close-time position even if the debounce timer hasn't fired"
  - "readJsonOrNull is synchronous so prefs load in whenReady requires no await — stays on the existing synchronous path"
metrics:
  duration: "~8 minutes"
  completed: "2026-06-22"
  tasks_completed: 1
  files_changed: 3
  tests_added: 11
  tests_total: 279
---

# Phase 07 Plan 03: Window Position Persistence Summary

## One-liner

Debounced BrowserWindow position save (500ms coalescing via atomicWriteJson) with display-fit validation on restore — windows that moved to an unplugged monitor fall back to default centered position.

## What Was Built

### `src/main/window-prefs.ts` (new)

Three exports used by index.ts:

- `interface Bounds { x, y, width, height }` — reusable type; avoids casting `win.getBounds()` as `any`
- `MIN_WIDTH = 360`, `MIN_HEIGHT = 480` — match `BrowserWindow` `minWidth`/`minHeight` in index.ts
- `isBoundsValid(b: unknown): b is Bounds` — type guard; rejects: null/undefined, missing fields, non-number fields, non-finite values (Infinity, NaN), width < 360, height < 480
- `makeDebouncedSave(userDataDir, delayMs=500)` — returns a `save(bounds)` function; rapid calls coalesce to one disk write per 500ms window; uses `atomicWriteJson(prefsPath(userDataDir), { windowBounds })` internally

### `src/main/window-prefs.test.ts` (new) — 11 tests

| Test | Assertion |
|------|-----------|
| T1 | isBoundsValid happy path → true |
| T2 | width < MIN_WIDTH → false |
| T3 | height < MIN_HEIGHT → false |
| T4 | null → false |
| T5 | empty object (missing fields) → false |
| T6 | x is string → false |
| T7 | x is Infinity (non-finite) → false |
| T8 | first call within delay does NOT write to disk |
| T9 | LAST bounds value saved after delay elapses |
| T10 | 3 rapid calls coalesce to one writeFileSync + one renameSync |
| T11 | uses atomicWriteJson + prefsPath (verifies .tmp path and final path) |

Uses `vi.useFakeTimers()` / `vi.advanceTimersByTime()` — no real timeouts.

### `src/main/index.ts` (modified — additive on top of 07-02)

1. Added `screen` to electron import
2. Added `prefsPath`, `type Prefs` to persistence imports
3. Added `import { isBoundsValid, makeDebouncedSave, type Bounds } from './window-prefs'`
4. `createWindow(savedBounds?: Bounds)` — validates savedBounds against `screen.getAllDisplays()` workAreas; sets `usable` if any overlap found; passes `usable?.width ?? 420` etc. to BrowserWindow constructor
5. After window creation: wires `win.on('move', persist)`, `win.on('resize', persist)` to debounced save; `win.on('close')` calls `atomicWriteJson(prefsPath(userDataDir!), ...)` directly
6. In `whenReady` after orphan detection: `readJsonOrNull<Prefs>(prefsPath(userDataDir))` → `savedBounds = prefs?.windowBounds`; passes to `createWindow(savedBounds)`

## Gate Results

| Gate | Result |
|------|--------|
| `vitest run src/main src/shared` | PASS — 279 tests (268 prior + 11 new) |
| `tsc --noEmit -p tsconfig.node.json --composite false` | PASS — clean |
| `tsc --noEmit -p tsconfig.web.json` | PASS — clean |

## Key Correctness Facts

1. **Non-finite guard**: `isBoundsValid` explicitly checks `Number.isFinite` for all four fields — a prefs.json written with `{x: Infinity}` (e.g. from a Node.js bug or manual edit) is rejected and falls back to defaults.
2. **Partial overlap accepted**: `displays.some(d => overlap)` accepts a window partially straddling two monitors — only fully off-screen bounds (on a monitor that's been disconnected) are rejected.
3. **Close-time bypass**: `win.on('close')` calls `atomicWriteJson` directly, not via the debounced save — this ensures the final resting position is always captured even if the user closes the window within 500ms of the last move.
4. **Additive index.ts edit**: the 07-02 orphan-detection block is untouched; the savedBounds load is inserted between the `handleOrphanDetection(...)` call and `mainWindow = createWindow(...)` — no line-range conflicts.
5. **userDataDir null-check**: the entire debounce wiring block is wrapped in `if (userDataDir != null)` — no save occurs if somehow called before app-ready (defensive; in practice userDataDir is always set by this point).

## Commits

| Hash | Description |
|------|-------------|
| 8a7f98c | feat(07-03): window-position persistence — debounced save + bounds validation |

## Deviations from Plan

None — plan executed exactly as written.

## Known Stubs

None. The prefs.json round-trip is fully wired: bounds are written on move/resize/close, read on app-ready, and validated against connected displays before restore.

## Threat Surface Scan

No new network endpoints or auth paths introduced. The `screen.getAllDisplays()` call reads local display geometry only. The `win.getBounds()` value flows only to `atomicWriteJson` on the local filesystem — no user-controlled input reaches exec or network calls.

Threat model items addressed (from plan):
- Restoring off-screen window: mitigated by display-fit check
- Restoring tiny window: mitigated by MIN_WIDTH/MIN_HEIGHT in isBoundsValid
- Crash mid-write corrupting prefs.json: mitigated by atomicWriteJson (.tmp + rename)
- Disk spam from rapid resize: mitigated by 500ms debounce

## Self-Check: PASSED

- [x] src/main/window-prefs.ts — FOUND
- [x] src/main/window-prefs.test.ts — FOUND
- [x] src/main/index.ts — FOUND (modified)
- [x] Commit 8a7f98c — FOUND
- [x] 279 tests pass (268 + 11 new)
- [x] Both typechecks clean
