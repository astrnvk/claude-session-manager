---
phase: 09-resume-toast
plan: "01"
subsystem: pipeline-tracker
tags: [pipeline, callback, resume, notification, testing]
status: complete

dependency_graph:
  requires: []
  provides: [onResume-callback-DI, waiting-to-running-detection]
  affects: [src/main/pipeline-tracker.ts, src/main/pipeline-tracker.test.ts]

tech_stack:
  added: []
  patterns: [constructor-DI-optional-callback, prev-next-state-diff-in-reducer]

key_files:
  modified:
    - src/main/pipeline-tracker.ts
    - src/main/pipeline-tracker.test.ts

decisions:
  - "Optional second constructor arg (onResume?) preserves full backward compatibility with existing new PipelineTracker(send) callers"
  - "prev captured before this.state = next ensures reliable before/after status comparison with no extra field needed"
  - "onResume fired after send(pipelineStateChanged) so renderer updates before any toast logic runs"
  - "Single guard in apply() — only place transitions fire — no duplicate observer registration risk"

metrics:
  duration: "~10 minutes"
  completed: "2026-06-22T11:47:19Z"
  tests_added: 10
  tests_total: 326
  files_changed: 2
---

# Phase 09 Plan 01: PipelineTracker Resume Detection Summary

## One-liner

Optional `onResume` callback injected into PipelineTracker fires exactly once on waiting→running state transition, enabling downstream toast notification in 09-02.

## What Was Built

### Modified: `src/main/pipeline-tracker.ts`

Added `ResumeFn = (state: PipelineState) => void` type and an optional `onResume?: ResumeFn` second constructor parameter. Inside `apply()`, captured `prev = this.state` before the mutation. After `send(pipelineStateChanged, next)`, added a strict guard:

```typescript
if (prev.status === 'waiting' && next.status === 'running' && this.onResume) {
  this.onResume(next)
}
```

This is the only place `onResume` fires — no additional observer registration, no duplicate paths.

### Modified: `src/main/pipeline-tracker.test.ts`

Added `makeTrackerWithResume()` helper and 10 helper line constants. Added a `describe('onResume callback', ...)` block with tests T1-T10:

| Test | Verified |
|------|---------|
| T1 | No callback — no throw on any transition |
| T2 | idle→running (loaded) does NOT fire onResume |
| T3 | running→waiting (limit)→running (step) fires once |
| T4 | Callback receives state with `status:'running'` and `resumeAt:null` |
| T5 | waiting→waiting (limit while waiting) does NOT fire |
| T6 | waiting→running on `model` event fires |
| T7 | waiting→running on `shell` event fires |
| T8 | waiting→running on `committed` event fires |
| T9 | waiting→running on `noChanges` event fires |
| T10 | exit from waiting does NOT fire (transitions to done/error) |

## Verification

- `vitest run src/main src/shared`: **326 tests pass** (316 prior + 10 new)
- `tsc --noEmit -p tsconfig.node.json --composite false`: **clean**
- `tsc --noEmit -p tsconfig.web.json`: **clean**

## Commits

| Hash | Message |
|------|---------|
| cf5d031 | feat(09-01): PipelineTracker onResume callback — waiting→running detection — NOTIF-01 |

## Deviations from Plan

None — plan executed exactly as written.

## Known Stubs

None.

## Threat Flags

None — no new network endpoints, auth paths, or file access patterns introduced. Pure in-process callback DI.

## Self-Check: PASSED

- `src/main/pipeline-tracker.ts` — exists and contains `onResume` callback
- `src/main/pipeline-tracker.test.ts` — exists and contains `describe('onResume callback'`
- Commit `cf5d031` — present in git log
- 326 tests green
- Both typechecks clean
