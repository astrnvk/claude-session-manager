---
phase: 09-resume-toast
plan: "02"
subsystem: resume-toast
tags: [notification, electron, toast, pipeline-tracker, testing]
status: complete

dependency_graph:
  requires: [onResume-callback-DI, waiting-to-running-detection]
  provides: [windows-toast-on-resume, NOTIF-01]
  affects: [src/main/resume-toast.ts, src/main/resume-toast.test.ts, src/main/index.ts]

tech_stack:
  added: []
  patterns: [factory-with-deps-injection, vi.hoisted-mock-pattern, electron-notification-api]

key_files:
  created:
    - src/main/resume-toast.ts
    - src/main/resume-toast.test.ts
  modified:
    - src/main/index.ts

decisions:
  - "Notification import lives in resume-toast.ts not index.ts — factory module owns the dependency, index.ts stays clean (TS unused-import would error otherwise)"
  - "vi.hoisted() required for test mock variables — vi.mock is hoisted by Vitest but const declarations using vi.fn() are not; vi.hoisted() moves initialization to match"
  - "makeResumeToast(deps) factory pattern enables iconPath injection without module-level state and keeps resume-toast.ts testable in isolation"
  - "Manual checkpoint DEFERRED — headless CI cannot trigger a real rate-limit wait to verify toast pop"

metrics:
  duration: "~4 minutes"
  completed: "2026-06-22T11:51:39Z"
  tests_added: 6
  tests_total: 332
  files_changed: 3
---

# Phase 09 Plan 02: Windows Toast on Rate-Limit Resume Summary

## One-liner

`makeResumeToast(deps)` factory module wires Electron `Notification` to the PipelineTracker `onResume` callback, firing a Windows toast ("Claude resumed — Step N of M is running again.") on every waiting→running transition.

## What Was Built

### New: `src/main/resume-toast.ts`

Factory function `makeResumeToast(deps: ResumeToastDeps)` that closes over `deps.iconPath` and returns `showResumeToast(state: PipelineState): void`. Implementation:

1. Gates on `Notification.isSupported()` — no-op if false (rare on Windows 10+)
2. Interpolates `state.current ?? '?'` and `state.total ?? '?'` into body text
3. Constructs `new Notification({ title: 'Claude resumed', body: ..., icon: deps.iconPath })`
4. Calls `.show()`
5. Wraps entire body in `try/catch` — notification failure never breaks state propagation

### New: `src/main/resume-toast.test.ts`

6 tests covering all observable behaviors, using `vi.hoisted()` to correctly hoist mock variable declarations above Vitest's hoisted `vi.mock('electron', ...)` call:

| Test | Verified |
|------|---------|
| T1 | `isSupported()` false → no Notification constructed, no `show()` called |
| T2 | Supported → Notification constructed with `{ title, body, icon }` |
| T3 | `n.show()` called exactly once |
| T4 | `state.current` null → body shows `'Step ? of ?'` |
| T5 | Notification constructor throws → caught, does not propagate |
| T6 | `makeResumeToast` returns a function (factory pattern verified) |

### Modified: `src/main/index.ts`

- Added `import { makeResumeToast } from './resume-toast'`
- Added `const showResumeToast = makeResumeToast({ iconPath: icon })` (uses existing `icon` asset import)
- Changed `new PipelineTracker(send)` to `new PipelineTracker(send, showResumeToast)`

`Notification` is NOT imported directly in `index.ts` — it lives in `resume-toast.ts`. This avoids a TS6133 unused-import error.

AUMID `com.ilya.claude-session-manager` at line 190 is unmodified (verified via grep).

## Verification

- `npx vitest run src/main src/shared`: **332 tests pass** (326 prior + 6 new)
- `tsc --noEmit -p tsconfig.node.json --composite false`: **clean**
- `tsc --noEmit -p tsconfig.web.json`: **clean**

## Commits

| Hash | Message |
|------|---------|
| 1e398f4 | feat(09-02): Windows toast on rate-limit resume — NOTIF-01 |

## Manual Checkpoint: DEFERRED

The visual verification checkpoint (launch app → trigger rate-limit wait → observe Windows toast) is deferred. Headless CI cannot reproduce a real rate-limit event. To verify manually:

1. Launch app, start a pipeline.
2. Either wait for a real rate-limit (`Usage limit hit at step N (attempt 1). Waiting 1 min, resume ~HH:MM.`) or simulate by injecting that line + a `=== [N/M] ... ===` line into stdout via the process-manager's stdin/mock.
3. Expect Windows toast: "Claude resumed" / "Step N of M is running again."
4. Click the toast → noop in v1 (no focus handler wired).

## Deviations from Plan

### Auto-fixed Issue

**1. [Rule 1 - Bug] vi.hoisted() required for test mock variables**
- **Found during:** First test run — Vitest reported `Cannot access 'NotificationMock' before initialization`
- **Issue:** `vi.mock('electron', ...)` is hoisted to the top of the test file by Vitest's transformer, but `const NotificationMock = vi.fn()` is NOT hoisted — so the factory in `vi.mock` ran before the variable was initialized.
- **Fix:** Wrapped all three mock variable declarations in `vi.hoisted(() => { ... })` which guarantees initialization happens at hoist time.
- **Files modified:** `src/main/resume-toast.test.ts`
- **Commit:** 1e398f4 (included in same commit)

**2. [Rule 3 - Blocking] Notification not imported in index.ts**
- **Found during:** TypeScript check — `TS6133: 'Notification' is declared but its value is never read.`
- **Issue:** The plan's Step 2 proposed adding `Notification` to the `index.ts` electron import, but the factory pattern (Step 3) means `Notification` is only used inside `resume-toast.ts`. Importing it in `index.ts` too causes a compile error.
- **Fix:** Did not add `Notification` to the `index.ts` import. The import lives exclusively in `resume-toast.ts` where it is actually used.
- **Files modified:** `src/main/index.ts` (corrective — removed the erroneous addition)
- **Commit:** 1e398f4 (same commit)

## Known Stubs

None.

## Threat Flags

None — no new network endpoints, auth paths, or schema changes. The `Notification` call is pure local OS API, gated by `isSupported()` and wrapped in try/catch.

## Self-Check: PASSED

- `src/main/resume-toast.ts` — exists and contains `makeResumeToast`
- `src/main/resume-toast.test.ts` — exists and contains 6 tests
- `src/main/index.ts` — contains `makeResumeToast` import and `showResumeToast` wiring
- `grep "setAppUserModelId.*com.ilya.claude-session-manager" src/main/index.ts` — matches line 190 (AUMID intact)
- Commit `1e398f4` — present in git log
- 332 tests green
- Both typechecks clean
