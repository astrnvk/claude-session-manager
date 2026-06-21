---
phase: 3
wave: 2
slug: stdoutparser-pipelinestate-statusbar
status: COMPLETE
gates: PASS
---

# Wave 2 Summary — Main Wiring + StatusBar

## Deliverables

| File | Action | Description |
|---|---|---|
| `src/main/pipeline-tracker.ts` | Created | `PipelineTracker` class: `get()`, `reset()`, `onLine(line)`, `onExit(code)`, private `apply(event)`. Reference-equality optimization: no push when state unchanged. |
| `src/main/pipeline-tracker.test.ts` | Created | 8 tests covering state transitions, push/no-push, reset. |
| `src/main/index.ts` | Edited | Shared `send()` function feeds both `ProcessManager` and `PipelineTracker`. Added `ipcMain.handle(pipelineStateGet)` and `tracker.reset()` on pipelineStart. |
| `src/preload/index.ts` | (already done in Wave 1) | `getPipelineState` and `onPipelineState` wired. |
| `src/renderer/src/components/StatusBar.tsx` | Created | Pull-on-mount + subscribe pattern. Drift-free 1Hz countdown keyed on `status`+`resumeAt`. Status pill with glyph + UPPERCASE label. Model chip, task ellipsis, progress bar. |
| `src/renderer/src/components/StatusBar.css` | Created | Dark theme using `--sb-*` tokens. Running pulse (`sb-pulse` keyframes). `prefers-reduced-motion` respected. |
| `src/renderer/src/assets/base.css` | Edited | Added `--sb-*` CSS custom properties block. |
| `src/renderer/src/App.tsx` | Edited | `import StatusBar` + `<StatusBar />` above `<pre>` log pane. |
| `tsconfig.web.json` | Edited | Added `src/shared/**/*` to `include` (required for `composite` mode to resolve `src/shared/ipc.ts` from renderer). |

## Gates

- `vitest run src/main src/shared` → **81/81 PASS**
- `npx tsc --noEmit -p tsconfig.node.json` → **PASS** (clean)
- `npx tsc --noEmit -p tsconfig.web.json` → **PASS** (clean)

## Notable Decisions

- `send()` is a named function defined before `tracker` but called after — safe because events only arrive after IPC handlers are registered.
- `tsconfig.web.json` needed `src/shared/**/*` added to `include` for `composite: true` to accept the cross-directory import.
- StatusBar uses `React.JSX.Element` return type without `import React` (matches App.tsx and Versions.tsx patterns).
