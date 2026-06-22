# Phase 6 UI Spec — Queue Editing

**Phase:** 06-queue-editing
**Status:** Complete

---

## 1. Add Step Form (AddStepForm.tsx)

### Layout

```
┌────────────────────────────────────────────┐
│  Add Step                                   │
│                                            │
│  [ ] Shell command                          │
│                                            │
│  Model:  [opus  ▼]    (hidden when shell)   │
│                                            │
│  ┌──────────────────────────────────────┐  │
│  │ Prompt / command…                    │  │
│  └──────────────────────────────────────┘  │
│                                            │
│  [  Add Step  ]   (disabled when running)  │
└────────────────────────────────────────────┘
```

### Elements

| Element | Type | Behavior |
|---|---|---|
| "Shell command" checkbox | `<input type="checkbox">` | When checked: hides model selector, sets `kind='shell'`; when unchecked: shows model selector, sets `kind='model'` |
| Model selector | `<select>` | Options: `@opus`, `@sonnet`. Default: `@opus`. Hidden (`display:none`) when shell checkbox is checked |
| Prompt/command textarea | `<textarea>` | Single line preferred (resize:vertical allowed). Placeholder: "Prompt or command…" |
| Add Step button | `<button>` | Disabled when `!canEdit` or when prompt is empty. On click: invoke `window.api.queueAdd(...)`. Show inline error on failure |

### State

```typescript
interface FormState {
  isShell: boolean         // checkbox
  model: 'opus' | 'sonnet' // select value
  prompt: string           // textarea value
  error: string | null     // last write error
  submitting: boolean      // waiting for IPC response
}
```

### Composition logic (in component, before invoking)

- Shell mode (`isShell = true`): `kind = 'shell'`, `model = null`, `prompt = textarea value`
- Model mode (`isShell = false`): `kind = 'model'`, `model = select value`, `prompt = textarea value`

### On success

Clear `prompt` field. Set `error = null`. The `queue:changed` push from main updates the panel automatically.

### On failure

Set `error = result.error`. Show below the button in red.

### Disabled state

When `!canEdit`: button is `disabled`; textarea and select are `disabled`; form shows a subtle lock indicator or grayed-out appearance. Tooltip on the button: "Stop the pipeline before editing the queue".

---

## 2. Delete Button

### Placement

Per-row, right edge of each executable step row (`qp-row--exec`). Not shown on blank or comment rows.

```
┌─────────────────────────────────────────┐
│  ▶  @opus   3  /gsd-plan-phase 6   [✕]  │
└─────────────────────────────────────────┘
```

### Element

```tsx
<button
  className="qp-delete"
  aria-label={`Delete step ${step.execIndex}`}
  disabled={!canEdit}
  onClick={() => handleDelete(step.lineNo)}
>
  ✕
</button>
```

### Behavior

- Visible: always on executable rows (opacity reduced when `!canEdit`)
- Clickable: only when `canEdit`
- On click: invoke `window.api.queueDelete({ lineNo: step.lineNo })`
- On failure: show inline error (replace the delete button area with a red "!" for 3 seconds, then restore)

### No confirmation dialog

Undo is not implemented in v1. The constraint that edits are only allowed when the pipeline is stopped reduces the risk of accidental deletion (no in-flight step is affected). A confirmation dialog is deferred to post-v1.

---

## 3. Drag Handles (Reorder)

### Placement

Left edge of each executable step row, leftmost element, before the index number.

```
┌────────────────────────────────────────────┐
│  ⠿  3  ▶  @opus  /gsd-plan-phase 6  [✕]   │
└────────────────────────────────────────────┘
```

The `⠿` (braille pattern dots-123456, U+28BF) or `⋮⋮` serves as the visual drag handle.

### Element

```tsx
<span
  className={`qp-drag-handle ${canEdit ? '' : 'qp-drag-handle--disabled'}`}
  aria-hidden="true"
  title={canEdit ? 'Drag to reorder' : 'Stop pipeline to reorder'}
>
  ⠿
</span>
```

The drag is controlled by `draggable={canEdit}` on the containing `qp-row--exec` div (not just the handle span), so the whole row is the drag source — the handle is purely visual.

### Drag events wiring on the row `div`

```tsx
<div
  className={`qp-row qp-row--exec qp-row--${status} ${dragOver ? 'qp-row--drag-over' : ''}`}
  draggable={canEdit}
  onDragStart={canEdit ? (e) => handleDragStart(e, step.lineNo) : undefined}
  onDragOver={canEdit ? handleDragOver : undefined}
  onDrop={canEdit ? (e) => handleDrop(e, step.lineNo) : undefined}
  onDragEnter={canEdit ? () => setDragOverLineNo(step.lineNo) : undefined}
  onDragLeave={canEdit ? () => setDragOverLineNo(null) : undefined}
>
```

### Drag state (in QueuePanel)

```typescript
const [dragOverLineNo, setDragOverLineNo] = useState<number | null>(null)
```

Used to apply `qp-row--drag-over` CSS class for visual feedback.

### Event handlers

```typescript
function handleDragStart(e: React.DragEvent, lineNo: number) {
  e.dataTransfer.setData('text/plain', String(lineNo))
  e.dataTransfer.effectAllowed = 'move'
}

function handleDragOver(e: React.DragEvent) {
  e.preventDefault()
  e.dataTransfer.dropEffect = 'move'
}

async function handleDrop(e: React.DragEvent, toLineNo: number) {
  e.preventDefault()
  setDragOverLineNo(null)
  const fromLineNo = Number(e.dataTransfer.getData('text/plain'))
  if (fromLineNo === toLineNo) return
  const result = await window.api.queueReorder({ fromLineNo, toLineNo })
  if (!result.ok) setMutationError(result.error ?? 'reorder failed')
}
```

---

## 4. Error States

### Inline form error (AddStepForm)

```
[ Add Step ]
⚠ Write failed: EPERM — Stop the pipeline before editing.
```

Displayed below the submit button in red. Cleared on next successful submit or form reset.

### Inline row error (delete)

The delete button area shows `!` in red for 3 seconds then reverts. The step row is otherwise unchanged.

### Inline panel error (reorder)

A small error banner at the top of the QueuePanel:

```
┌─────────────────────────────────────────┐
│  ⚠ Reorder failed: pipeline is running  │
└─────────────────────────────────────────┘
```

Auto-dismisses after 4 seconds.

---

## 5. Visual States Summary

| State | Add form | Delete buttons | Drag handles |
|---|---|---|---|
| `status = 'idle'` | Enabled | Enabled, full opacity | Visible, cursor: grab |
| `status = 'done'` | Enabled | Enabled, full opacity | Visible, cursor: grab |
| `status = 'error'` | Enabled | Enabled, full opacity | Visible, cursor: grab |
| `status = 'running'` | Disabled, grayed | Disabled, 40% opacity | Disabled, cursor: not-allowed |
| `status = 'waiting'` | Disabled, grayed | Disabled, 40% opacity | Disabled, cursor: not-allowed |
| `status = 'stopping'` | Disabled, grayed | Disabled, 40% opacity | Disabled, cursor: not-allowed |
| `status = 'paused'` | Disabled, grayed | Disabled, 40% opacity | Disabled, cursor: not-allowed |

---

## 6. CSS Class Names

| Class | Applied to | Purpose |
|---|---|---|
| `.qp-delete` | Delete button | Base delete button style |
| `.qp-delete--disabled` | Delete button when `!canEdit` | Reduced opacity, no pointer |
| `.qp-drag-handle` | Drag handle span | Cursor: grab; color: dim |
| `.qp-drag-handle--disabled` | Drag handle when `!canEdit` | Cursor: not-allowed |
| `.qp-row--drag-over` | Row being dragged over | Blue/accent left border |
| `.qp-add-form` | AddStepForm root | Card style within QueuePanel |
| `.qp-add-error` | Error message in form | Red text, small font |
| `.qp-panel-error` | Panel-level error banner | Red background, dismissible |

---

## 7. Accessibility

- Delete button has `aria-label="Delete step N"` (where N = execIndex)
- Drag handle has `aria-hidden="true"` (decorative)
- The draggable row has `aria-grabbed={isDragging}` when drag is in progress
- Form inputs have associated `<label>` elements
- Error messages are in `role="alert"` so screen readers announce them
- All interactive elements respond to keyboard (button = Enter/Space; form = Tab navigation)
