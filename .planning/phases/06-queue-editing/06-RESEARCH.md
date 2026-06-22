# Phase 6 Research — Queue Editing

**Phase:** 06-queue-editing
**Researched:** 2026-06-22
**Status:** Complete

---

## Topic 1: Atomic File Writes on Windows (temp+rename)

### Verdict: Use `writeFileSync` to a `.tmp` sibling, then `renameSync`

Windows `fs.writeFileSync(path, data)` is NOT atomic — if the app crashes mid-write, `steps.txt` ends up half-written and the whole pipeline is broken. The correct pattern:

```typescript
import { writeFileSync, renameSync } from 'node:fs'

function atomicWrite(targetPath: string, content: string): void {
  const tmpPath = targetPath + '.tmp'
  writeFileSync(tmpPath, content, 'utf8')
  renameSync(tmpPath, targetPath)
}
```

**Why this works on Windows:**
- `rename()` on Windows (same-volume) is atomic at the NTFS level — the file is replaced as a single metadata update; readers see either the old or the new file, never a partial write.
- The `.tmp` sibling must be on the same drive letter/volume as the target. Since `steps.txt` is always `C:\tmp\autopilot\steps.txt`, the `.tmp` sibling `C:\tmp\autopilot\steps.txt.tmp` is always on `C:` — same volume guaranteed.
- If a crash occurs between `writeFileSync(.tmp)` and `renameSync`, the `.tmp` file is left orphaned but `steps.txt` is untouched. On the next write, the `.tmp` is overwritten. The pipeline never sees a corrupt file.

**Edge case: file locked by another process**
- `renameSync` will throw `EPERM` if `steps.txt` is open with an exclusive write lock by another process. In practice, run.ps1 reads `steps.txt` once at startup and never re-reads it mid-run — so there is no lock contention during an edit-while-stopped scenario.
- The main process must hold writes behind a `isRunning()` gate (see Topic 5) — this eliminates the race entirely.

**BOM / encoding:**
- The real `steps.txt` starts with a UTF-8 BOM (`EF BB BF`). The lossless round-trip in `parseSteps` strips the BOM in memory but the `raw` fields do NOT include it. The serializer must re-prepend the BOM when writing so the file format is unchanged for PowerShell / other readers. This is a one-liner: `'﻿' + lines.join('\n') + '\n'`.

---

## Topic 2: Drag-and-Drop in React (HTML5 API vs library)

### Verdict: Use the HTML5 Drag-and-Drop API — no new npm packages

The project constraint is "minimal dependencies." Adding a drag library (react-beautiful-dnd, @dnd-kit/core) is unnecessary for a single flat list and brings bundler complexity.

**HTML5 API approach:**

```tsx
// Each draggable row carries: draggable={true} data-index={i}
// The drop target listens for: onDragOver, onDrop

function handleDragStart(e: React.DragEvent, fromIndex: number) {
  e.dataTransfer.setData('text/plain', String(fromIndex))
  e.dataTransfer.effectAllowed = 'move'
}

function handleDragOver(e: React.DragEvent) {
  e.preventDefault()  // required to allow drop
  e.dataTransfer.dropEffect = 'move'
}

function handleDrop(e: React.DragEvent, toIndex: number) {
  e.preventDefault()
  const fromIndex = Number(e.dataTransfer.getData('text/plain'))
  if (fromIndex !== toIndex) {
    window.api.queueReorder(fromIndex, toIndex)
  }
}
```

**Key constraints:**
- `e.preventDefault()` in `onDragOver` is MANDATORY — without it the drop event never fires.
- Only executable steps (execIndex != null) are draggable. Comment and blank rows are not draggable.
- A visual indicator (CSS class `qp-row--drag-over`) on the drop target row shows where the step will land.
- Drag handles (⠿ icon, left edge of row) are shown ONLY when `isRunning === false`. The draggable prop should be `draggable={!isRunning}`.

**Why not react-beautiful-dnd:** It's archived/unmaintained (last release 2022). @dnd-kit is the modern replacement but adds ~20KB and a provider wrapper — overkill for one list.

**Why not sortablejs:** Native DOM mutation model conflicts with React's virtual DOM.

---

## Topic 3: Steps.txt Lossless Write — Serializing QueueStep[] Back to Text

### How parseSteps works (Phase 4 guarantee)

`parseSteps(text)` returns every physical line as a `QueueStep` with `raw: string` — the verbatim line text, BOM-stripped. This is the lossless preservation promise:

```
parseSteps(text).map(s => s.raw).join('\n') + '\n' === stripBom(text)
```

This means the write-back serializer is trivially correct: rebuild the file from the `raw` fields, re-add the BOM:

```typescript
function serializeSteps(steps: QueueStep[]): string {
  return '﻿' + steps.map(s => s.raw).join('\n') + '\n'
}
```

**What "add step" means for serialization:**
A new step is appended at the end (or inserted at a chosen index). Its `raw` is the composed `steps.txt` line — e.g. `@opus /gsd-execute-phase 7`. The serializer writes it verbatim. The form must compose a valid `raw` string BEFORE it is handed to the store.

**What "delete step" means for serialization:**
Remove the corresponding `QueueStep` from the array and re-serialize. Only executable steps (execIndex != null) can be deleted. Blank and comment rows are never individually deletable (preserving section structure).

**What "reorder step" means for serialization:**
Move a `QueueStep` from index `fromIndex` to `toIndex` in the `steps[]` array. The `fromIndex`/`toIndex` here are positions in the FULL `steps[]` array (all physical lines), not `execIndex` values. After the move, re-serialize. The move must move the entire `QueueStep` including its `raw`, preserving non-executable neighbors.

**execIndex re-computation:**
After any mutation, `execIndex` values become stale (a deletion changes all subsequent execIndex values). The correct fix: re-parse the serialized text to get a fresh `QueueStep[]` with correct execIndexes. The `QueueStore.writeAndReload(newSteps)` method should serialize → atomicWrite → re-parse → setState, so the in-memory state always mirrors disk.

---

## Topic 4: IPC Contract for Queue Mutations

### New channels needed

Three new invoke channels (renderer→main, request/response, `ipcRenderer.invoke` / `ipcMain.handle`):

| Channel name | Channel key | Payload (renderer sends) | Response |
|---|---|---|---|
| `queue:add` | `queueAdd` | `{ model: string\|null, prompt: string, kind: 'model'\|'shell'\|'plain' }` | `{ ok: boolean, error?: string }` |
| `queue:delete` | `queueDelete` | `{ lineNo: number }` | `{ ok: boolean, error?: string }` |
| `queue:reorder` | `queueReorder` | `{ fromLineNo: number, toLineNo: number }` | `{ ok: boolean, error?: string }` |

**Why use `lineNo` (not `execIndex`):**
- `lineNo` is the stable physical identifier for a step (a 1-based line number in the current file on disk).
- `execIndex` is NOT stable — it changes after any add/delete.
- The renderer has `QueueStep.lineNo` from the current `QueueState`, making it the natural key to pass to main.

**Why the payload for `queueReorder` uses `lineNo` for both from/to:**
The renderer tracks rows by `lineNo`. It tells main "move the row with lineNo X to the position currently occupied by row with lineNo Y." Main re-assembles the array by lineNo lookup.

**Composing the `raw` line in main (not renderer):**
Per the security model (PITFALLS #4), the renderer never composes shell command strings. The renderer sends `{ model: 'opus', prompt: '/gsd-plan-phase 7' }` and main composes `@opus /gsd-plan-phase 7`. This is enforced by the narrow typed `queueAdd` payload.

---

## Topic 5: Security — Only Allow Edits When Pipeline is Stopped

### Gate implementation

`ProcessManager` already tracks `this.pid` (non-null = running). Expose a read method:

```typescript
// src/main/process-manager.ts (additive)
isRunning(): boolean {
  return this.pid != null
}
```

The three IPC handlers for queue mutations all check this before writing:

```typescript
ipcMain.handle(IpcChannels.queueAdd, (_event, raw: unknown) => {
  if (pm.isRunning()) return { ok: false, error: 'pipeline is running' }
  // ... validate + write
})
```

**Double enforcement — renderer side:**
The renderer receives `PipelineState.status` via `onPipelineState`. The Add button, delete buttons, and drag handles are disabled (via `disabled` attribute or `pointer-events: none`) when `status !== 'idle'`. This is a UX guard, not a security control — the main-side `isRunning()` check is the authoritative gate.

**Mapping PipelineStatus to "editable":**
- `idle` → editable (pipeline not running)
- `running`, `waiting`, `stopping`, `paused` → not editable
- `done`, `error` → editable (run is over, queue is safe to modify for the next run)

This means the "only when not running" requirement maps to: `canEdit = status === 'idle' || status === 'done' || status === 'error'`.

---

## Topic 6: Windows-Specific Notes

- **Atomic rename on Windows:** `fs.renameSync(src, dest)` throws `EPERM` if `dest` is locked. Mitigation: gate all writes behind `isRunning() === false`. If a write fails anyway, return `{ ok: false, error: 'write failed: ...' }` and show the error in the UI.
- **UTF-8 BOM in `steps.txt`:** The real file starts with `EF BB BF`. The serializer MUST re-prepend `'﻿'` after re-serializing from `raw[]` to preserve the byte format.
- **CRLF vs LF:** The real `steps.txt` uses LF (confirmed by Phase 4). Writes use `\n` separators. Do NOT add `\r\n` — that would corrupt the file for the existing CLI workflow.

---

## Summary of Decisions

| Decision | Outcome |
|---|---|
| Atomic write mechanism | `writeFileSync(.tmp)` + `renameSync` on same volume |
| BOM handling in serializer | Re-prepend `'﻿'` on every write |
| Drag-and-drop implementation | HTML5 native Drag API — no new npm packages |
| Drag-and-drop scope | Executable rows only; handles visible only when `canEdit` |
| IPC mutation channels | `queueAdd` / `queueDelete` / `queueReorder` (invoke/handle) |
| Mutation key | `lineNo` (stable physical line number, not `execIndex`) |
| Main composes `raw` | Yes — renderer sends `{ model, prompt, kind }`, main builds the line |
| Edit gate | `ProcessManager.isRunning()` in each IPC handler; UI disables controls |
| `canEdit` condition | `status === 'idle' || status === 'done' || status === 'error'` |
| After mutation | Re-parse from disk (`QueueStore.writeAndReload`) to refresh `execIndex` |

---

## Validation Architecture

### V-01: Add step — form writes correct line
Precondition: pipeline idle. User fills `{ model: 'opus', prompt: '/gsd-plan-phase 7' }`, submits.
Expected: `steps.txt` tail line is `@opus /gsd-plan-phase 7`. `queue:changed` pushed with new step at end.

### V-02: Add shell step — no model prefix
Precondition: pipeline idle. User enables shell toggle, enters `cd /d C:\tmp\autopilot`.
Expected: `steps.txt` tail line is `cd /d C:\tmp\autopilot` (no `@` prefix). Kind = `shell`.

### V-03: Delete step — step removed, comments/blanks preserved
Precondition: pipeline idle, 27 executable steps. User deletes exec step 5.
Expected: `steps.txt` has 26 executable steps. All blank/comment lines unchanged. `queue:changed` pushed.

### V-04: Reorder step — lossless round-trip
Precondition: pipeline idle. User drags exec step 3 to position of exec step 5.
Expected: exec step 3's `raw` is now at the 5th executable position. All comment/blank lines present. File content re-parse yields `execIndex` values reassigned correctly.

### V-05: Edit blocked while running
Precondition: pipeline running (`status = 'running'`). User attempts to add/delete/reorder.
Expected: IPC handler returns `{ ok: false, error: 'pipeline is running' }`. UI controls are disabled.

### V-06: Atomic write survives — no partial file
Assertion: `steps.txt` never contains partial content. The `.tmp` file is created then renamed atomically.

### V-07: BOM preserved
Expected: after any edit, the first 3 bytes of `steps.txt` are `EF BB BF`.

### V-08: Error states shown
Precondition: atomic write fails (e.g. disk full). Expected: UI shows error message. `steps.txt` unchanged.
