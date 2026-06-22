---
phase: 06-queue-editing
plan: "01"
subsystem: shared
tags: [ipc, steps-writer, serializer, queue-mutations]
status: complete

dependency_graph:
  requires: []
  provides:
    - IpcChannels.queueAdd / queueDelete / queueReorder
    - QueueAddPayload / QueueDeletePayload / QueueReorderPayload / QueueMutationResult types
    - Api.queueAdd / queueDelete / queueReorder method signatures
    - steps-writer.ts (composeRaw, serializeSteps, addStep, deleteStep, reorderStep, atomicWrite)
  affects:
    - src/preload/index.ts (invoke wrappers added)
    - src/shared/ipc.ts (new channels + types + Api methods)

tech_stack:
  added: []
  patterns:
    - atomic write via writeFileSync(.tmp) + renameSync pattern
    - BOM-prepend on every serialization (U+FEFF as first char)
    - immutable array operations (no mutation of input arrays)
    - provisional execIndex:null for addStep (re-parse after write corrects it)

key_files:
  created:
    - src/shared/steps-writer.ts
    - src/shared/steps-writer.test.ts
  modified:
    - src/shared/ipc.ts
    - src/shared/ipc.test.ts
    - src/preload/index.ts

decisions:
  - "Type check for new Api methods uses structural subtype check (HasMethods via Pick<Api,...>) not contravariant ...args:unknown[] to avoid false negatives"
  - "Preload index.ts updated to add 3 invoke wrappers — required to satisfy Api interface constraint (Rule 3 fix)"
  - "reorderStep insertAt is always toIdx because: when fromIdx < toIdx the splice shifts elements left by 1, and toIdx already points to the correct position; PATTERNS.md confirms this"

metrics:
  duration: "5 minutes"
  completed: "2026-06-22T10:47:46Z"
  tasks_completed: 6
  files_changed: 5
---

# Phase 06 Plan 01: IPC Contract + steps-writer Summary

## One-liner

Shared IPC contract for queue mutations (3 channels + payload types) and pure `steps-writer.ts` serializer that round-trips `steps-parser.ts` output losslessly.

## What Was Built

### `src/shared/ipc.ts` — Extended

Added to `IpcChannels`:
- `queueAdd: 'queue:add'`
- `queueDelete: 'queue:delete'`
- `queueReorder: 'queue:reorder'`

Added payload/result types: `QueueAddPayload`, `QueueDeletePayload`, `QueueReorderPayload`, `QueueMutationResult`.

Added to `Api` interface: `queueAdd`, `queueDelete`, `queueReorder` — all returning `Promise<QueueMutationResult>`.

### `src/shared/steps-writer.ts` — New

Six exports:
- `composeRaw(payload)` — builds `'@model prompt'` for model kind, bare prompt for shell/plain
- `serializeSteps(steps)` — `BOM + steps.map(s=>s.raw).join('\n') + '\n'`; round-trips `parseSteps` output exactly
- `addStep(steps, payload)` — appends a new step (provisional `execIndex:null`); returns new array
- `deleteStep(steps, lineNo)` — removes step by lineNo; throws if not found or not executable
- `reorderStep(steps, fromLineNo, toLineNo)` — moves step; same-ref no-op when from===to; throws if not executable
- `atomicWrite(targetPath, content)` — writes to `.tmp` sibling then `renameSync`

### `src/shared/steps-writer.test.ts` — New (32 tests)

Covers all V-01 through V-11 validation criteria including real-fs `atomicWrite` tests using `os.tmpdir()`.

### `src/shared/ipc.test.ts` — Extended (+4 tests = 27 total)

Added `describe('queue mutation channels')` with channel-name asserts and Api structural subtype check.

### `src/preload/index.ts` — Updated (deviation, Rule 3)

Added 3 `ipcRenderer.invoke` wrappers for `queueAdd`, `queueDelete`, `queueReorder` to satisfy the updated `Api` interface constraint. Without this addition, `tsc` reported TS2739 (missing properties).

---

## Verification Results

| Gate | Result |
|---|---|
| `npx vitest run src/shared` | PASS — 156/156 tests |
| `tsc --noEmit -p tsconfig.node.json` | PASS — 0 errors |
| `tsc --noEmit -p tsconfig.web.json` | PASS — 0 errors |
| Pre-existing 112 tests still pass | PASS |
| New 44 tests (32 + 4 + 8 ipc.test) | PASS |

---

## Key Correctness Facts

1. **Lossless round-trip guaranteed**: `serializeSteps(parseSteps(text)).slice(1) === stripBom(text)` — verified by V-04 test with comment/blank/executable fixture.
2. **BOM is always first character**: Constant `BOM = '﻿'` prepended in `serializeSteps`. Verified by V-05 checking `charCodeAt(0) === 0xFEFF`.
3. **atomicWrite never leaves partial file**: `writeFileSync(tmpPath)` then `renameSync(tmpPath, target)`. If rename fails, `.tmp` survives but original is untouched. Verified by V-11.
4. **deleteStep and reorderStep guard executable-only constraint**: both throw `'is not an executable step'` / `'not executable'` when `execIndex === null`. Verified by V-07 and corresponding reorderStep tests.
5. **addStep execIndex is provisional**: Returns `null` — `QueueStore.writeAndReload` (Plan 06-02) re-parses from disk to assign correct `execIndex` after write.

---

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking compile error] Preload invoke wrappers for new Api methods**
- **Found during:** TypeScript check after ipc.ts extension
- **Issue:** `src/preload/index.ts` constructs a literal `const api: Api = {...}` — adding 3 methods to `Api` interface causes TS2739 (missing properties from type 'Api'). The plan noted "should not need manual edit" but the constraint is structural.
- **Fix:** Added imports for `QueueAddPayload`, `QueueDeletePayload`, `QueueReorderPayload` and 3 `ipcRenderer.invoke` wrappers to the preload. These wrappers are also required by Plan 06-03 (renderer invocations).
- **Files modified:** `src/preload/index.ts`
- **Commit:** 4e750fb

**2. [Rule 1 - Test logic bug] V-09 duplicate-check used raw string equality**
- **Found during:** First test run
- **Issue:** Test checked `new Set(raws).size === raws.length` to detect duplicates, but the reorderStep fixture has two blank lines sharing `raw === ''`, causing Set.size=4 vs array.length=5.
- **Fix:** Changed to check lineNo uniqueness instead (`new Set(lineNos).size === lineNos.length`) since `lineNo` is the stable unique identity of each step.
- **Files modified:** `src/shared/steps-writer.test.ts`
- **Commit:** same feat commit (fixed before first commit)

**3. [Rule 1 - Type assertion bug] HasMethods used contravariant ...args:unknown[] pattern**
- **Found during:** TypeScript check on ipc.test.ts
- **Issue:** The plan-provided snippet `Api extends { queueAdd: (...args: unknown[]) => ... }` evaluates to `false` because function parameter types are contravariant — `(payload: QueueAddPayload) => ...` is NOT assignable to `(...args: unknown[]) => ...`.
- **Fix:** Reversed the direction: check that a literal type with exact signatures `extends Pick<Api, ...>`, which tests structural compatibility in the correct direction.
- **Files modified:** `src/shared/ipc.test.ts`
- **Commit:** same feat commit (fixed before first commit)

---

## Self-Check: PASSED

| Item | Status |
|---|---|
| `src/shared/steps-writer.ts` | FOUND |
| `src/shared/steps-writer.test.ts` | FOUND |
| `src/shared/ipc.ts` | FOUND |
| `src/shared/ipc.test.ts` | FOUND |
| `src/preload/index.ts` | FOUND |
| Commit `4e750fb` | FOUND |
| 156/156 tests pass | VERIFIED |
