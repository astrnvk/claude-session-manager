# Phase 6 Validation Criteria

**Phase:** 06-queue-editing
**Status:** Complete

---

## Validation Architecture

Phase 6 ships three user-facing capabilities — add, delete, reorder — each with a main-side write path and a renderer-side form/interaction. The critical invariants are:

1. **Lossless round-trip**: every edit preserves comments, blanks, and the BOM in `steps.txt`.
2. **Atomicity**: writes never leave a partial file on disk.
3. **Gate enforcement**: edits are rejected when the pipeline is running (both IPC handler and UI).
4. **execIndex correctness**: after any mutation, the in-memory `QueueState` is re-derived from disk (not patched in place), so `execIndex` values are always consistent.

---

## V-01: Add model step — correct raw line composed by main

**Requirement:** QUEUE-02
**Test type:** Unit (steps-writer) + Integration (IPC handler)

**Setup:** Pipeline idle. Call `queueStore.add({ kind: 'model', model: 'opus', prompt: '/gsd-plan-phase 7' })`.

**Assertions:**
- `composeRaw({ kind: 'model', model: 'opus', prompt: '/gsd-plan-phase 7' })` returns `'@opus /gsd-plan-phase 7'`
- The last executable step in the re-parsed `QueueState` has `raw === '@opus /gsd-plan-phase 7'`
- `steps.txt` last line (before the trailing newline) is `@opus /gsd-plan-phase 7`
- `queue:changed` is pushed with a new `QueueState` where `total` is previous total + 1

---

## V-02: Add shell step — no model prefix

**Requirement:** QUEUE-02
**Test type:** Unit (steps-writer)

**Setup:** Call `composeRaw({ kind: 'shell', model: null, prompt: 'cd /d C:\\tmp\\autopilot' })`.

**Assertion:** Returns `'cd /d C:\\tmp\\autopilot'` (no `@` prefix; leading/trailing whitespace trimmed).

---

## V-03: Add plain step — no model prefix

**Requirement:** QUEUE-02
**Test type:** Unit (steps-writer)

**Setup:** Call `composeRaw({ kind: 'plain', model: null, prompt: 'review the code' })`.

**Assertion:** Returns `'review the code'`.

---

## V-04: Serialize round-trip preserves ALL physical lines

**Requirement:** QUEUE-04 (atomic write + lossless)
**Test type:** Unit (steps-writer)

**Setup:** `const steps = parseSteps(text)` on a fixture with comments, blanks, and executable lines.

**Assertions:**
- `serializeSteps(steps)` stripped of BOM equals `stripBom(text)` — lossless round-trip
- Re-parsing `serializeSteps(steps)` yields exactly the same `raw[]` values (idempotent)

---

## V-05: Serialize re-prepends BOM

**Requirement:** QUEUE-04 (format preservation)
**Test type:** Unit (steps-writer)

**Setup:** Call `serializeSteps(parseSteps(fixtureWithBom))`.

**Assertion:** First character of the result is `'﻿'` (UTF-8 BOM codepoint).

---

## V-06: Delete removes correct step, preserves comments/blanks

**Requirement:** QUEUE-03
**Test type:** Unit (steps-writer)

**Setup:** Fixture text with 3 executable steps and a comment between steps 1 and 2. Call `deleteStep(steps, lineNoOfStep2)`.

**Assertions:**
- Returned array length is `original.length - 1`
- The step with `lineNo === lineNoOfStep2` is absent
- The comment line is present (not removed)
- The blank lines are present (not removed)
- Step 1 and step 3 `raw` values are unchanged

---

## V-07: Delete rejects blank/comment lineNo

**Requirement:** QUEUE-03 (only executable steps deletable)
**Test type:** Unit (steps-writer)

**Setup:** Call `deleteStep(steps, lineNoOfComment)`.

**Assertion:** Throws with message containing `'not an executable step'`.

---

## V-08: Delete rejects unknown lineNo

**Requirement:** QUEUE-03
**Test type:** Unit (steps-writer)

**Setup:** Call `deleteStep(steps, 9999)`.

**Assertion:** Throws with message containing `'not found'`.

---

## V-09: Reorder moves step to correct position

**Requirement:** QUEUE-04
**Test type:** Unit (steps-writer)

**Setup:** Fixture with executable steps A (lineNo 1), B (lineNo 3), C (lineNo 5). Call `reorderStep(steps, 1, 5)` (move A to where C is).

**Assertions:**
- In the result, A appears at the index previously occupied by C
- B and C are present and in order relative to each other
- No steps are duplicated or lost
- Total array length unchanged

---

## V-10: Reorder is a no-op for same lineNo

**Requirement:** QUEUE-04
**Test type:** Unit (steps-writer)

**Setup:** Call `reorderStep(steps, lineNoOfStep, lineNoOfStep)` (same from and to).

**Assertion:** Returns the original array reference (same-ref — no mutation, no copy).

---

## V-11: atomicWrite — temp file created and renamed

**Requirement:** QUEUE-04 (atomic write)
**Test type:** Unit (steps-writer, with real fs in a temp dir)

**Setup:** Call `atomicWrite(tmpFilePath, 'hello')`.

**Assertions:**
- `tmpFilePath` contains `'hello'`
- `tmpFilePath + '.tmp'` does not exist after the call (renamed away)

---

## V-12: atomicWrite — original file unchanged on write failure

**Requirement:** QUEUE-04 (crash safety)
**Test type:** Reasoning / Documentation

The `.tmp` file is written first. If `renameSync` fails (e.g., `EPERM`), the original `targetPath` is untouched. This is documented and manually verifiable — no automated test for OS-level atomic rename semantics.

---

## V-13: IPC gate — queueAdd blocked when pipeline running

**Requirement:** QUEUE-02 (only when not running)
**Test type:** Unit (IPC handler logic, using `ProcessManager.isRunning()` mock)

**Setup:** `pm.isRunning()` returns `true`. Invoke `ipcMain.handle(queueAdd, ...)`.

**Assertion:** Returns `{ ok: false, error: 'pipeline is running' }`. `steps.txt` is unchanged. `queueStore.add()` is never called.

---

## V-14: IPC gate — queueDelete blocked when pipeline running

**Requirement:** QUEUE-03 (only when not running)
**Test type:** Same pattern as V-13.

**Assertion:** Returns `{ ok: false, error: 'pipeline is running' }`.

---

## V-15: IPC gate — queueReorder blocked when pipeline running

**Requirement:** QUEUE-04 (only when not running)
**Test type:** Same pattern as V-13.

**Assertion:** Returns `{ ok: false, error: 'pipeline is running' }`.

---

## V-16: queueAdd payload validation — invalid model rejected

**Requirement:** QUEUE-02 (security: main validates, renderer does not dictate command strings)
**Test type:** Unit (validateQueueAdd helper)

**Assertions:**
- `{ kind: 'model', model: 'gpt-4', prompt: 'x' }` → throws / returns `{ ok: false }`
- `{ kind: 'model', model: null, prompt: 'x' }` → throws / returns `{ ok: false }`
- `{ kind: 'model', model: 'opus', prompt: '' }` → throws / returns `{ ok: false, error: 'prompt required' }`

---

## V-17: queueAdd payload validation — valid payloads accepted

**Requirement:** QUEUE-02
**Test type:** Unit (validateQueueAdd helper)

**Assertions:**
- `{ kind: 'model', model: 'sonnet', prompt: '/gsd-execute-phase 6' }` → `{ ok: true }` (assuming pipeline stopped, file writable)
- `{ kind: 'shell', model: null, prompt: 'npm test' }` → `{ ok: true }`
- `{ kind: 'plain', model: null, prompt: 'review the output' }` → `{ ok: true }`

---

## V-18: After add — QueueState re-parsed from disk (execIndex correct)

**Requirement:** QUEUE-02 (execIndex consistency)
**Test type:** Integration (QueueStore)

**Setup:** Start with 5 executable steps. Add one step.

**Assertions:**
- `queueStore.get().steps` contains 6 executable steps
- Each executable step has `execIndex` equal to its 1-based position in the executable sequence (no gaps, no duplicates)
- The new step has `execIndex === 6`

---

## V-19: After delete — QueueState re-parsed from disk (execIndex correct)

**Requirement:** QUEUE-03 (execIndex consistency)
**Test type:** Integration (QueueStore)

**Setup:** Start with 5 executable steps. Delete step with `execIndex === 3`.

**Assertions:**
- `queueStore.get().steps` contains 4 executable steps
- Previously-step-4 now has `execIndex === 3`; previously-step-5 now has `execIndex === 4`

---

## V-20: Renderer UI — Add button disabled when status = 'running'

**Requirement:** QUEUE-02 (UX gate)
**Test type:** Manual / Component visual inspection

**Setup:** App with `PipelineState.status = 'running'` pushed from main.

**Assertion:** Add Step button has `disabled` attribute. Textarea and select are also `disabled`.

---

## V-21: Renderer UI — Delete buttons disabled when status = 'running'

**Requirement:** QUEUE-03 (UX gate)
**Test type:** Manual / Component visual inspection

**Assertion:** All delete buttons have `disabled` attribute and 40% opacity.

---

## V-22: Renderer UI — Drag handles non-interactive when status = 'running'

**Requirement:** QUEUE-04 (UX gate)
**Test type:** Manual / Component visual inspection

**Assertion:** Drag handle spans show `cursor: not-allowed`. Row `draggable` attribute is `false`.

---

## V-23: Form — model selector hidden when shell checkbox checked

**Requirement:** QUEUE-02 (shell command support)
**Test type:** Manual / Component visual inspection

**Assertion:** Checking "Shell command" hides the model `<select>`. Unchecking restores it.

---

## V-24: Drag-and-drop — drop event fires and reorder IPC is called

**Requirement:** QUEUE-04
**Test type:** Manual (Electron app)

**Setup:** Pipeline idle. Drag step 3 onto step 5.

**Assertions:**
- `window.api.queueReorder({ fromLineNo: <lineNoOf3>, toLineNo: <lineNoOf5> })` is invoked
- `queue:changed` is pushed
- QueuePanel re-renders with the new order

---

## V-25: Error propagation — IPC failure shown in UI

**Requirement:** QUEUE-02, QUEUE-03, QUEUE-04 (error states)
**Test type:** Manual

**Setup:** Trigger a write failure (e.g., by making `steps.txt` read-only before adding a step).

**Assertions:**
- IPC returns `{ ok: false, error: '...' }`
- UI shows an inline error message
- `steps.txt` is unchanged

---

## Coverage Summary

| Success Criterion | Validation IDs |
|---|---|
| SC1: Add step via form; main composes line | V-01, V-02, V-03, V-16, V-17, V-18, V-20, V-23 |
| SC2: Delete, only when not running | V-06, V-07, V-08, V-14, V-19, V-21 |
| SC3: Drag-and-drop reorder, only when not running | V-09, V-10, V-15, V-22, V-24 |
| SC4: Atomic writes, preserving comments/format | V-04, V-05, V-11, V-12, V-13 |
| Error states | V-25 |
| execIndex invariant post-mutation | V-18, V-19 |
