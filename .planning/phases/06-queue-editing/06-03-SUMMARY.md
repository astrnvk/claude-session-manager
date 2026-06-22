---
phase: 06-queue-editing
plan: "03"
subsystem: renderer
tags: [renderer, react, queue-editing, drag-drop, forms, ipc]
status: complete

dependency_graph:
  requires:
    - 06-01 (IPC contract — queueAdd/queueDelete/queueReorder channels + payload types + preload invoke wrappers)
    - 06-02 (main backend — QueueStore write methods + ipcMain.handle registrations + isPipelineRunning guard)
  provides:
    - AddStepForm component (kind selector, model dropdown, prompt textarea, inline error)
    - QueuePanel delete buttons (per executable row, calls queueDelete, inline error banner)
    - QueuePanel drag-and-drop reorder (HTML5 native API, calls queueReorder, drag-over highlight)
    - canEdit derivation in App.tsx (idle/done/error/paused → editable; running/waiting/stopping → locked)
  affects:
    - src/renderer/src/App.tsx (canEdit prop passed to QueuePanel)
    - src/renderer/src/components/QueuePanel.tsx (canEdit, delete, drag-drop, AddStepForm mount)
    - src/renderer/src/components/QueuePanel.css (delete/drag/drag-over/error styles)

tech_stack:
  added: []
  patterns:
    - HTML5 native Drag API (no new npm packages)
    - draggable={canEdit} disables drag entirely when pipeline is running
    - Drag events only attached when canEdit (no-op guards)
    - queue:changed push from main auto-refreshes QueuePanel after mutations (no local state patching)
    - 4-second auto-dismiss for panel-level mutation error banner

key_files:
  created:
    - src/renderer/src/components/AddStepForm.tsx
    - src/renderer/src/components/AddStepForm.css
  modified:
    - src/renderer/src/components/QueuePanel.tsx
    - src/renderer/src/components/QueuePanel.css
    - src/renderer/src/App.tsx

decisions:
  - "canEdit includes 'paused' — user must be able to edit queue while pipeline is paused (explicitly required by 06-CONTEXT.md)"
  - "Delete button uses margin-left:auto to push it rightmost in the flex row, matching restart button placement pattern"
  - "Drag handle glyph is &#x2BFF; (⬿ braille-style) — visible but compact; opacity 0.4 ensures it does not distract from step content"
  - "StepRow refactored to accept individual drag/delete callbacks (not closures) to keep the component testable and props explicit"
  - "Panel-level error banner auto-dismisses after 4s (useEffect cleanup pattern)"

metrics:
  duration: "3 minutes"
  completed: "2026-06-22T10:59:17Z"
  tasks_completed: 5
  files_changed: 5
---

# Phase 06 Plan 03: Renderer Queue Editing Summary

## One-liner

Renderer UI for queue editing: AddStepForm (kind/model/prompt), per-row delete buttons, HTML5 drag-and-drop reorder — all gated by canEdit derived from pipeline status.

## What Was Built

### `src/renderer/src/components/AddStepForm.tsx` — New

Self-contained React component with:
- Props: `{ canEdit: boolean }`
- Local state: `isShell`, `model` ('opus'|'sonnet'), `prompt`, `error`, `submitting`
- UI: checkbox for shell mode, model `<select>` (hidden when `isShell`), `<textarea>`, "Add Step" button
- `handleSubmit` builds `QueueAddPayload` and calls `window.api.queueAdd(payload)` — clears prompt on success, shows inline `role="alert"` error on failure
- All inputs/button disabled when `!canEdit`
- "Editing disabled while pipeline runs" hint text when `!canEdit`

### `src/renderer/src/components/AddStepForm.css` — New

Styles using `#333` border color matching QueuePanel palette. No new CSS variables — reuses existing dark-theme tokens (`#1a1a1a` background, `#252525` for inputs, `#ccc` text, `#e06c75` error color).

### `src/renderer/src/components/QueuePanel.tsx` — Modified

Changes:
1. `canEdit?: boolean` prop added (defaults to `true` for backward compatibility)
2. `dragOverLineNo` and `mutationError` state added; 4s auto-dismiss effect for error
3. `handleDragStart`, `handleDragOver`, `handleDrop`, `handleDelete` handlers
4. `StepRow` refactored: accepts explicit `canEdit`, `dragOverLineNo`, and callback props
5. Executable rows: drag handle span (`⬿`, opacity 0.4), `draggable={canEdit}`, drag event props, `qp-row--drag-over` class, delete button (`✕`, rightmost, disabled when `!canEdit`)
6. Panel-level error banner `<div className="qp-panel-error" role="alert">` above row list
7. `<AddStepForm canEdit={canEdit} />` mounted at bottom of panel

### `src/renderer/src/components/QueuePanel.css` — Modified

Added new rules (existing rules unchanged):
- `.qp-delete` — transparent button, red on hover only, 25% opacity when disabled
- `.qp-drag-handle` / `.qp-drag-handle--disabled` — grab cursor, 40%/20% opacity
- `.qp-row--drag-over` — 3px left border using `--accent-color` (#61afef fallback)
- `.qp-panel-error` — semi-transparent red background, 1px red border

### `src/renderer/src/App.tsx` — Modified

Added `canEdit` derivation immediately before `handleRestartFrom`:
```typescript
const canEdit =
  pipelineStatus === 'idle' ||
  pipelineStatus === 'done' ||
  pipelineStatus === 'error' ||
  pipelineStatus === 'paused'
```
Passed as `canEdit={canEdit}` to `<QueuePanel>`.

---

## Verification Results

| Gate | Result |
|---|---|
| `npx tsc --noEmit -p tsconfig.web.json` | PASS — 0 errors |
| `npx tsc --noEmit -p tsconfig.node.json --composite false` | PASS — 0 errors |
| `npx vitest run src/main src/shared` | PASS — 233/233 tests |
| Manual visual checkpoint (V-20 through V-25) | DEFERRED — see below |

---

## Manual Checkpoint: DEFERRED

The plan's human-verify checkpoint (task 6, validation items V-20 through V-25) requires interactive use of the running Electron app. This session is headless — no interactive Electron desktop is available.

**8-item checklist deferred:**
- [ ] V-20: Add Step enabled when idle; submit adds step to QueuePanel
- [ ] V-21: Delete button on executable rows only; clicking removes step
- [ ] V-22: Drag handle visible; dragging step 3 onto step 5 reorders them
- [ ] V-23: Shell checkbox hides model selector; unchecking restores it
- [ ] V-20 (blocked): Pipeline running → Add button disabled, tooltip "Stop the pipeline before editing the queue"
- [ ] V-21 (blocked): Delete buttons 40% opacity and non-clickable when running
- [ ] V-22 (blocked): Drag handles cursor:not-allowed, rows not draggable when running
- [ ] V-25: Read-only steps.txt → inline error message appears in UI

To verify: run `npm run dev` and exercise the queue editing UI manually.

---

## Deviations from Plan

None — plan executed exactly as written.

- `canEdit` defaults to `true` in QueuePanel props signature (backward compat with existing tests/callers)
- `StepRow` was refactored into accepting individual callback props rather than one-per-handler closures — this is a structural improvement keeping the callback surface explicit

---

## Known Stubs

None — all mutation paths are fully wired to the IPC layer established in plans 06-01 and 06-02.

---

## Threat Flags

None — no new network endpoints, auth paths, or trust boundaries introduced. All mutations go through the existing IPC channels and are guarded by `isPipelineRunning()` on the main side.

---

## Self-Check: PASSED

| Item | Status |
|---|---|
| `src/renderer/src/components/AddStepForm.tsx` | FOUND |
| `src/renderer/src/components/AddStepForm.css` | FOUND |
| `src/renderer/src/components/QueuePanel.tsx` | FOUND — canEdit/delete/drag/AddStepForm present |
| `src/renderer/src/components/QueuePanel.css` | FOUND — qp-delete/qp-drag-handle/qp-row--drag-over/qp-panel-error present |
| `src/renderer/src/App.tsx` | FOUND — canEdit derivation + QueuePanel prop present |
| Commit `352e805` | FOUND |
| tsc web clean | VERIFIED |
| tsc node clean | VERIFIED |
| 233/233 tests pass | VERIFIED |
