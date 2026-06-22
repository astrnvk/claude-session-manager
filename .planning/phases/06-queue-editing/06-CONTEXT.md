# Phase 6 Context — Queue Editing

**Phase:** 06-queue-editing
**Status:** Ready to execute

---

## Key Design Decisions (Locked)

| Decision | Locked Choice | Source |
|---|---|---|
| Atomic write mechanism | `writeFileSync(.tmp)` then `renameSync` to target (same-volume NTFS) | RESEARCH.md §1 |
| BOM handling in serializer | Re-prepend `'﻿'` (U+FEFF) before every write | RESEARCH.md §1, §6 |
| Line endings | LF only (`\n`) — do NOT introduce CRLF | RESEARCH.md §6 |
| Drag-and-drop | HTML5 native Drag API — no new npm packages | RESEARCH.md §2 |
| Drag-and-drop scope | Executable rows only; handles visible only when `canEdit` | RESEARCH.md §2 |
| IPC mutation channels | `queueAdd` / `queueDelete` / `queueReorder` (invoke/handle) | RESEARCH.md §4, PATTERNS.md |
| Mutation key | `lineNo` (physical 1-based line number, stable) — NOT `execIndex` | RESEARCH.md §4 |
| Raw line composition | Main composes `raw`; renderer sends `{ model, prompt, kind }` only | RESEARCH.md §4 |
| Edit gate (main) | `ProcessManager.isRunning()` checked in every IPC handler | RESEARCH.md §5 |
| Edit gate (renderer) | `canEdit = status === 'idle' \|\| status === 'done' \|\| status === 'error'` | RESEARCH.md §5 |
| After any mutation | `QueueStore.writeAndReload`: serialize → atomicWrite → re-parse from disk | RESEARCH.md §3, PATTERNS.md |
| execIndex correctness | Always re-derived by re-parsing after mutation; never patched in-place | RESEARCH.md §3 |
| `steps-writer.ts` location | `src/shared/steps-writer.ts` — pure module, inverse of `steps-parser.ts` | PATTERNS.md |
| Payload types | `QueueAddPayload`, `QueueDeletePayload`, `QueueReorderPayload`, `QueueMutationResult` in `ipc.ts` | PATTERNS.md |
| `AddStepForm` location | `src/renderer/src/components/AddStepForm.tsx` + `.css` | PATTERNS.md |
| No confirmation on delete | Deferred to post-v1; gate (stopped-only edits) mitigates accidental deletion risk | UI-SPEC.md §2 |
| Model choices | `opus` and `sonnet` only; `model` field is `'opus' \| 'sonnet' \| null` | PATTERNS.md |

---

## QueueStep Type (from Phase 4)

```typescript
// src/shared/ipc.ts (added in Phase 4)
export type QueueStepKind   = 'model' | 'shell' | 'plain'
export type QueueStepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'error'

export interface QueueStep {
  lineNo:    number           // 1-based physical line number in steps.txt
  raw:       string           // verbatim line text (BOM-stripped)
  kind:      QueueStepKind
  execIndex: number | null    // 1-based within executable steps; null for blanks/comments
  model:     'opus' | 'sonnet' | null
  display:   string           // human-readable prompt text
  status:    QueueStepStatus
}
```

---

## steps-parser.ts Guarantee (Phase 4)

The lossless round-trip invariant established by Phase 4:

```
parseSteps(text).map(s => s.raw).join('\n') + '\n' === stripBom(text)
```

`steps-writer.ts` relies on this: `serializeSteps(steps)` is just `BOM + steps.map(s => s.raw).join('\n') + '\n'`.

---

## Files Scope for Phase 6

### New files
- `src/shared/steps-writer.ts`
- `src/shared/steps-writer.test.ts`
- `src/renderer/src/components/AddStepForm.tsx`
- `src/renderer/src/components/AddStepForm.css`

### Modified files
- `src/shared/ipc.ts` — 3 new channels + 4 payload/result types + 3 Api methods
- `src/shared/ipc.test.ts` — channel-name + Api-signature assertions
- `src/main/queue-store.ts` — `add()`, `delete()`, `reorder()`, `writeAndReload()`, expose `stepsPath`
- `src/main/index.ts` — 3 new `ipcMain.handle` registrations + `validateQueueAdd` helper
- `src/renderer/src/components/QueuePanel.tsx` — delete buttons, drag handles, drag events, `canEdit` prop, mount `<AddStepForm>`
- `src/renderer/src/components/QueuePanel.css` — delete/drag/drag-over styles
- `src/renderer/src/App.tsx` — derive and pass `canEdit`
- `src/preload/index.ts` — 3 new invoke wrappers

---

## Wave Structure

| Wave | Plan | Depends on | Autonomous |
|---|---|---|---|
| 1 | 06-01 — IPC contract + steps-writer | none | yes |
| 2 | 06-02 — QueueStore write methods + IPC handlers | 06-01 | yes |
| 3 | 06-03 — Renderer UI (AddStepForm, delete, drag) | 06-01, 06-02 | no |
