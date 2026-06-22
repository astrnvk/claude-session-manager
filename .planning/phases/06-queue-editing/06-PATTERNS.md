# Phase 6 Patterns — Queue Editing

**Phase:** 06-queue-editing
**Status:** Complete

---

## Files to Modify / Create

### New files

| File | Purpose |
|---|---|
| `src/shared/steps-writer.ts` | Pure serializer: `QueueStep[]` → `steps.txt` text; composes `raw` for new steps; validates inputs |
| `src/shared/steps-writer.test.ts` | Unit tests: round-trip, BOM, add/delete/reorder serialization |
| `src/renderer/src/components/AddStepForm.tsx` | Form for adding a step (model selector + prompt input + shell toggle) |
| `src/renderer/src/components/AddStepForm.css` | Styles for the form |

### Modified files

| File | Change |
|---|---|
| `src/shared/ipc.ts` | Add `queueAdd`/`queueDelete`/`queueReorder` channels + payload types + Api methods |
| `src/shared/ipc.test.ts` | Add channel-name + Api-signature assertions for the 3 new channels |
| `src/main/queue-store.ts` | Add `add()`/`delete()`/`reorder()` write methods; `writeAndReload()` atomic helper; expose `stepsPath` read for main |
| `src/main/index.ts` | Register 3 new `ipcMain.handle` handlers; import `atomicWrite` from steps-writer |
| `src/renderer/src/components/QueuePanel.tsx` | Add delete buttons per executable row; drag handles; wire drag-and-drop events; receive `canEdit` prop; mount `<AddStepForm>` |
| `src/renderer/src/components/QueuePanel.css` | Delete button styles; drag handle styles; drag-over highlight; disabled-state opacity |
| `src/renderer/src/App.tsx` | Pass `canEdit` (derived from `PipelineState.status`) to `<QueuePanel>` |
| `src/preload/index.ts` | Add `queueAdd`/`queueDelete`/`queueReorder` invoke wrappers |
| `src/preload/index.d.ts` | (auto-widened from `ipc.ts` — should not need manual edit) |

---

## API Shapes: New IPC Channels

### New IpcChannels entries

```typescript
// src/shared/ipc.ts — additive additions to IpcChannels
queueAdd:     'queue:add',
queueDelete:  'queue:delete',
queueReorder: 'queue:reorder',
```

### Payload types

```typescript
// Renderer → Main (invoke payloads)

export interface QueueAddPayload {
  model: 'opus' | 'sonnet' | null   // null = no model prefix (shell or plain step)
  prompt: string                     // user-entered text; main composes the raw line
  kind: 'model' | 'shell' | 'plain'
}

export interface QueueDeletePayload {
  lineNo: number   // physical line number of the step to delete (from QueueStep.lineNo)
}

export interface QueueReorderPayload {
  fromLineNo: number   // lineNo of the step being dragged
  toLineNo: number     // lineNo of the step at the drop target
}

export interface QueueMutationResult {
  ok: boolean
  error?: string
}
```

### Api methods added to `Api` interface

```typescript
// src/shared/ipc.ts — additive additions to Api interface
queueAdd:     (payload: QueueAddPayload)     => Promise<QueueMutationResult>
queueDelete:  (payload: QueueDeletePayload)  => Promise<QueueMutationResult>
queueReorder: (payload: QueueReorderPayload) => Promise<QueueMutationResult>
```

---

## steps-writer.ts Module Design

### Purpose

Pure module (no Electron, no fs import). Responsibilities:
1. **Compose `raw`** for a new step from `QueueAddPayload`
2. **Serialize** a `QueueStep[]` back to `steps.txt` text (with BOM)
3. **Mutate** the step array (add/delete/reorder) and return the new array
4. **`atomicWrite`** — the one fs-touching export (for use by main/queue-store.ts)

### Exports

```typescript
// src/shared/steps-writer.ts

import { writeFileSync, renameSync } from 'node:fs'
import type { QueueStep, QueueAddPayload } from './ipc'

/** Compose the verbatim steps.txt line for a new step. */
export function composeRaw(payload: QueueAddPayload): string

/** Serialize QueueStep[] back to steps.txt file content (re-prepends BOM). */
export function serializeSteps(steps: QueueStep[]): string

/**
 * Insert a new step at the end of the executable steps section.
 * Returns a new array — does not mutate the input.
 */
export function addStep(steps: QueueStep[], payload: QueueAddPayload): QueueStep[]

/**
 * Remove the step with the given lineNo from the array.
 * Only executable steps (execIndex != null) may be deleted.
 * Returns a new array — does not mutate the input.
 * Throws if lineNo not found or step is blank/comment.
 */
export function deleteStep(steps: QueueStep[], lineNo: number): QueueStep[]

/**
 * Move the step at fromLineNo to the position of the step at toLineNo.
 * Only executable steps may be moved.
 * Returns a new array — does not mutate the input.
 * Throws if either lineNo not found or either step is blank/comment.
 */
export function reorderStep(steps: QueueStep[], fromLineNo: number, toLineNo: number): QueueStep[]

/**
 * Write content to targetPath atomically (write .tmp, rename over target).
 * Throws on failure — callers should catch and return { ok: false }.
 */
export function atomicWrite(targetPath: string, content: string): void
```

### `composeRaw` logic

```typescript
export function composeRaw(payload: QueueAddPayload): string {
  const { model, prompt, kind } = payload
  if (kind === 'model' && model != null) {
    return `@${model} ${prompt.trim()}`
  }
  return prompt.trim()
}
```

### `serializeSteps` logic

```typescript
const BOM = '﻿'

export function serializeSteps(steps: QueueStep[]): string {
  return BOM + steps.map(s => s.raw).join('\n') + '\n'
}
```

### `addStep` logic

```typescript
export function addStep(steps: QueueStep[], payload: QueueAddPayload): QueueStep[] {
  const raw = composeRaw(payload)
  // Append as a new step at the end. execIndex will be assigned after re-parse.
  // Use lineNo = last lineNo + 1 as a provisional value (re-parse will correct).
  const lastLineNo = steps.length > 0 ? steps[steps.length - 1].lineNo : 0
  const newStep: QueueStep = {
    lineNo: lastLineNo + 1,
    raw,
    kind: payload.kind,
    execIndex: null,      // provisional — re-parse corrects this
    model: payload.model,
    display: payload.kind === 'model' ? payload.prompt.trim() : raw,
    status: 'pending',
  }
  return [...steps, newStep]
}
```

Note: `addStep` produces a provisional step with `execIndex: null`. The caller (`QueueStore.writeAndReload`) re-parses from disk after writing, so the final `QueueState` always has correct `execIndex` values.

### `deleteStep` logic

```typescript
export function deleteStep(steps: QueueStep[], lineNo: number): QueueStep[] {
  const idx = steps.findIndex(s => s.lineNo === lineNo)
  if (idx === -1) throw new Error(`lineNo ${lineNo} not found`)
  const step = steps[idx]
  if (step.execIndex === null) throw new Error(`lineNo ${lineNo} is not an executable step`)
  return [...steps.slice(0, idx), ...steps.slice(idx + 1)]
}
```

### `reorderStep` logic

```typescript
export function reorderStep(steps: QueueStep[], fromLineNo: number, toLineNo: number): QueueStep[] {
  const fromIdx = steps.findIndex(s => s.lineNo === fromLineNo)
  const toIdx   = steps.findIndex(s => s.lineNo === toLineNo)
  if (fromIdx === -1) throw new Error(`fromLineNo ${fromLineNo} not found`)
  if (toIdx   === -1) throw new Error(`toLineNo ${toLineNo} not found`)
  if (steps[fromIdx].execIndex === null) throw new Error(`fromLineNo ${fromLineNo} is not executable`)
  if (steps[toIdx].execIndex   === null) throw new Error(`toLineNo ${toLineNo} is not executable`)
  if (fromIdx === toIdx) return steps
  const result = [...steps]
  const [moved] = result.splice(fromIdx, 1)
  // Insert before the element that was at toIdx (which has shifted by -1 if fromIdx < toIdx)
  const insertAt = fromIdx < toIdx ? toIdx : toIdx
  result.splice(insertAt, 0, moved)
  return result
}
```

### `atomicWrite` logic

```typescript
export function atomicWrite(targetPath: string, content: string): void {
  const tmpPath = targetPath + '.tmp'
  writeFileSync(tmpPath, content, 'utf8')
  renameSync(tmpPath, targetPath)
}
```

---

## QueueStore Write Path

### `writeAndReload` method

```typescript
// src/main/queue-store.ts — new method

writeAndReload(newSteps: QueueStep[]): void {
  const content = serializeSteps(newSteps)
  atomicWrite(this.stepsPath, content)
  // Re-parse from disk so execIndex values are correct after mutations
  const text = readFileSync(this.stepsPath, 'utf8')
  const next = seedQueue(parseSteps(text))
  this.state = next
  this.send(IpcChannels.queueChanged, next)
}
```

### Add / delete / reorder methods

```typescript
add(payload: QueueAddPayload): { ok: boolean; error?: string } {
  try {
    const newSteps = addStep(this.state.steps, payload)
    this.writeAndReload(newSteps)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

delete(lineNo: number): { ok: boolean; error?: string } {
  try {
    const newSteps = deleteStep(this.state.steps, lineNo)
    this.writeAndReload(newSteps)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

reorder(fromLineNo: number, toLineNo: number): { ok: boolean; error?: string } {
  try {
    const newSteps = reorderStep(this.state.steps, fromLineNo, toLineNo)
    this.writeAndReload(newSteps)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}
```

---

## IPC Handler Pattern (main/index.ts)

```typescript
// Validation helper — strips unknown fields from renderer input
function validateQueueAdd(raw: unknown): QueueAddPayload {
  if (typeof raw !== 'object' || raw === null) throw new Error('invalid payload')
  const p = raw as Record<string, unknown>
  const kind = p.kind
  if (kind !== 'model' && kind !== 'shell' && kind !== 'plain') throw new Error('invalid kind')
  const model = kind === 'model' ? (p.model as string) : null
  if (kind === 'model' && model !== 'opus' && model !== 'sonnet') throw new Error('invalid model')
  const prompt = typeof p.prompt === 'string' ? p.prompt.trim() : ''
  if (!prompt) throw new Error('prompt required')
  return { kind, model: model as 'opus' | 'sonnet' | null, prompt }
}

ipcMain.handle(IpcChannels.queueAdd, (_event, raw: unknown) => {
  if (pm.isRunning()) return { ok: false, error: 'pipeline is running' }
  try {
    return queueStore.add(validateQueueAdd(raw))
  } catch (e) {
    return { ok: false, error: String(e) }
  }
})

ipcMain.handle(IpcChannels.queueDelete, (_event, raw: unknown) => {
  if (pm.isRunning()) return { ok: false, error: 'pipeline is running' }
  const p = raw as Record<string, unknown>
  const lineNo = typeof p?.lineNo === 'number' ? Math.floor(p.lineNo) : -1
  if (lineNo < 1) return { ok: false, error: 'invalid lineNo' }
  return queueStore.delete(lineNo)
})

ipcMain.handle(IpcChannels.queueReorder, (_event, raw: unknown) => {
  if (pm.isRunning()) return { ok: false, error: 'pipeline is running' }
  const p = raw as Record<string, unknown>
  const from = typeof p?.fromLineNo === 'number' ? Math.floor(p.fromLineNo) : -1
  const to   = typeof p?.toLineNo   === 'number' ? Math.floor(p.toLineNo)   : -1
  if (from < 1 || to < 1) return { ok: false, error: 'invalid lineNo' }
  return queueStore.reorder(from, to)
})
```

---

## `canEdit` Derivation (Renderer)

```typescript
// src/renderer/src/App.tsx
const canEdit = pipelineState.status === 'idle'
             || pipelineState.status === 'done'
             || pipelineState.status === 'error'
```

This is passed as a prop to `<QueuePanel canEdit={canEdit} />`.

---

## Preload Wiring

```typescript
// src/preload/index.ts — additive additions

queueAdd:     (payload: QueueAddPayload)     => ipcRenderer.invoke(IpcChannels.queueAdd, payload),
queueDelete:  (payload: QueueDeletePayload)  => ipcRenderer.invoke(IpcChannels.queueDelete, payload),
queueReorder: (payload: QueueReorderPayload) => ipcRenderer.invoke(IpcChannels.queueReorder, payload),
```
