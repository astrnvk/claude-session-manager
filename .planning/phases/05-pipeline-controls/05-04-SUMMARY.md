# Plan 05-04 Summary — Renderer Controls

**Executed:** 2026-06-22
**Status:** COMPLETE (automated gates passed) — manual checkpoint DEFERRED (headless session)

## Files Changed

| Action | File | Notes |
|--------|------|-------|
| EDITED | `src/renderer/src/components/StatusBar.tsx` | Added stopping (◌/STOPPING…) + paused (⏸/PAUSED) to STATUS_GLYPHS + STATUS_LABELS Records |
| EDITED | `src/renderer/src/components/StatusBar.css` | Added .sb-pill--stopping (grey) + .sb-pill--paused (amber) — NEVER error color for stopping |
| NEW | `src/renderer/src/components/Controls.tsx` | Start/Pause/Stop/Restart; enablement by status; inline 2-step confirm; pause banner; paused resume helper; real startPipeline opts (no dryRun) |
| NEW | `src/renderer/src/components/Controls.css` | ctl-* classes using --sb-* tokens; no new color tokens; no new dependencies |
| EDITED | `src/renderer/src/components/QueuePanel.tsx` | Optional onRestartFrom?(n) prop; per-row ↻ affordance on executable steps |
| EDITED | `src/renderer/src/components/QueuePanel.css` | .qp-restart button style |
| EDITED | `src/renderer/src/App.tsx` | Typed PipelineState subscription; mounts Controls + QueuePanel with onRestartFrom; DryRun stub removed; real Start opts |

## Key Correctness Facts

- StatusBar Records are now exhaustive over the widened PipelineStatus — TypeScript compile error if future statuses are added without updating the maps
- stopping uses --sb-status-idle (grey), NEVER --sb-status-error (red) — confirmed by CSS inspection
- Controls.tsx calls window.api.startPipeline with workDir + gitCommit (no dryRun anywhere in component)
- Inline confirm uses 3s timeout + blur/Esc cancel; timer cleaned up on unmount
- pausePipeline called without path — hardcoded in main (plan 05-03)

## Gate Results

```
tsc --noEmit -p tsconfig.web.json     → clean (exhaustive Records satisfied)
tsc --noEmit -p tsconfig.node.json    → clean
vitest run src/main src/shared        → 184 tests passed (12 test files)
```

## Manual Checkpoint

DEFERRED — headless session, no interactive Electron desktop available.
See plan 05-04 task 4 for the 4-flow verification checklist (CTRL-01..04).

## Self-Check: PASSED
