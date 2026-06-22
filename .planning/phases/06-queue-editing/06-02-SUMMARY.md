---
phase: 06-queue-editing
plan: "02"
subsystem: main
tags: [ipc, queue-store, process-manager, write-methods, ipc-handlers]
status: complete

dependency_graph:
  requires:
    - 06-01 (steps-writer.ts, ipc.ts channels + payload types, preload invoke wrappers)
  provides:
    - QueueStore.add / delete / reorder public methods
    - QueueStore.writeAndReload private atomic helper
    - isPipelineRunning injected dep on QueueStore
    - ProcessManager.isRunning() accessor
    - ipcMain.handle for queueAdd / queueDelete / queueReorder
    - validateQueueAdd input validator (ASVS V5.1)
  affects:
    - src/main/queue-store.ts (extended)
    - src/main/index.ts (3 new IPC handlers + validateQueueAdd)
    - src/main/process-manager.ts (isRunning() added)
    - src/main/queue-store.test.ts (13 new tests)

tech_stack:
  added: []
  patterns:
    - isPipelineRunning injected dependency for testability
    - pipeline-running guard fires before any fs access
    - atomicWrite → readFileSync → seedQueue → emit queue:changed sequence
    - validateQueueAdd: kind allowlist + model allowlist + non-empty prompt

key_files:
  created: []
  modified:
    - src/main/queue-store.ts
    - src/main/queue-store.test.ts
    - src/main/index.ts
    - src/main/process-manager.ts

decisions:
  - "isPipelineRunning is injected into QueueStore constructor (default () => false) rather than checked only in IPC handler — enables isolated unit testing of the guard without a real ProcessManager"
  - "IPC handler for queueAdd wraps validateQueueAdd in try/catch and returns {ok:false, error} on validation failure — consistent with mutation result shape"
  - "IPC handlers for queueDelete and queueReorder validate lineNo/fromLineNo/toLineNo inline (must be positive integers) before delegating to QueueStore — keeps QueueStore focused on fs+state logic only"

metrics:
  duration: "4 minutes"
  completed: "2026-06-22T10:54:25Z"
  tasks_completed: 4
  files_changed: 4
---

# Phase 06 Plan 02: Main Backend Wiring Summary

## One-liner

QueueStore write methods (add/delete/reorder) backed by atomic writeAndReload, three ipcMain.handle registrations with validateQueueAdd input validation, and isPipelineRunning injected dependency for clean unit testing.

## What Was Built

### `src/main/process-manager.ts` — Extended

Added `isRunning()` public accessor:
```typescript
isRunning(): boolean {
  return this.pid != null
}
```
Placed before `start()` as a read-only state accessor.

### `src/main/queue-store.ts` — Extended

**New constructor signature:**
```typescript
constructor(
  private readonly send: SendFn,
  private readonly stepsPath: string = DEFAULT_STEPS_PATH,
  private readonly isPipelineRunning: () => boolean = () => false,
)
```

**New private method `writeAndReload(newSteps: QueueStep[]): void`:**
1. Serialize steps to file content via `serializeSteps`
2. Atomic write via `atomicWrite(stepsPath, content)`
3. Re-read from disk via `readFileSync` + `parseSteps` + `seedQueue` (ensures execIndex is correct post-mutation)
4. Assign new state and emit `queue:changed`

**New public methods:**
- `add(payload: QueueAddPayload): QueueMutationResult` — guard → addStep → writeAndReload
- `delete(lineNo: number): QueueMutationResult` — guard → deleteStep → writeAndReload
- `reorder(fromLineNo, toLineNo): QueueMutationResult` — guard → reorderStep → writeAndReload

Each method checks `isPipelineRunning()` first (before any fs access) and wraps the body in try/catch returning `{ok:false, error:String(e)}` on failure.

### `src/main/index.ts` — Extended

**`validateQueueAdd` module-level helper:**
- Validates `kind` is `'model' | 'shell' | 'plain'`
- Validates `model` is `'opus' | 'sonnet'` when `kind === 'model'`
- Validates `prompt` is non-empty after trim
- Throws `Error` on any violation (caught by handler)

**Three new `ipcMain.handle` registrations** (after existing pipelinePause handler):
- `queueAdd`: validates payload via `validateQueueAdd`, delegates to `queueStore.add()`
- `queueDelete`: validates `lineNo` is a positive integer, delegates to `queueStore.delete()`
- `queueReorder`: validates `fromLineNo` and `toLineNo` are positive integers, delegates to `queueStore.reorder()`

**QueueStore instantiation updated:**
```typescript
const queueStore = new QueueStore(send, undefined, () => pm.isRunning())
```
The `isPipelineRunning` dep is wired to `pm.isRunning()` at construction time.

**Import updated:** Added `QueueAddPayload` to imports from `../shared/ipc`.

### `src/main/queue-store.test.ts` — Extended (+13 tests = 22 total)

New test suites:

| Suite | Tests |
|---|---|
| pipeline-running guard | 4 (add/delete/reorder blocked, fs not touched) |
| add() | 3 (plain step, model step, disk write) |
| delete() | 2 (success, invalid lineNo) |
| reorder() | 2 (success, invalid lineNo) |
| fs error handling | 2 (atomicWrite fails, no state mutation) |

---

## Verification Results

| Gate | Result |
|---|---|
| `vitest run src/main src/shared` | PASS — 233/233 tests |
| `tsc --noEmit -p tsconfig.node.json` | PASS — 0 errors |
| `tsc --noEmit -p tsconfig.web.json` | PASS — 0 errors |
| Pre-existing 220 tests still pass | PASS |
| New 13 tests (queue-store write methods) | PASS |

---

## Key Correctness Facts

1. **Pipeline guard fires before any fs access**: Verified by test "pipeline-running guard fires BEFORE any fs access" — uses a nonexistent path, confirms no `.tmp` file is created when guard returns early.
2. **writeAndReload is atomic**: `atomicWrite` writes `.tmp` then `renameSync`. If rename fails, original is untouched. Re-read from disk ensures `execIndex` values are always recomputed by `seedQueue` after mutations.
3. **validateQueueAdd enforces allowlist**: `kind` must be `model|shell|plain`, `model` must be `opus|sonnet` when kind=model, `prompt` must be non-empty after trim.
4. **IPC handlers are thin delegation layers**: All business logic (guard, fs ops, state update) is in QueueStore. IPC handlers only validate the raw `unknown` payload shape and delegate.
5. **No state mutation on error**: fs error tests confirm `queue:changed` is NOT emitted when `atomicWrite` fails — state remains unchanged.

---

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Type error] Unused variable `stateBefore` in test**
- **Found during:** TypeScript check (`tsc --noEmit -p tsconfig.node.json`)
- **Issue:** `const stateBefore = store.get()` was declared but never read in the fs error test — TS6133.
- **Fix:** Removed the unused assignment.
- **Files modified:** `src/main/queue-store.test.ts`
- **Commit:** same feat commit (fixed before first commit)

---

## Known Stubs

None — all write paths are fully wired.

---

## Self-Check: PASSED

| Item | Status |
|---|---|
| `src/main/queue-store.ts` | FOUND — add/delete/reorder/writeAndReload present |
| `src/main/process-manager.ts` | FOUND — isRunning() present |
| `src/main/index.ts` | FOUND — 3 handlers + validateQueueAdd present |
| `src/main/queue-store.test.ts` | FOUND — 22 tests |
| Commit `37fccc4` | FOUND |
| 233/233 tests pass | VERIFIED |
| tsc node clean | VERIFIED |
| tsc web clean | VERIFIED |
