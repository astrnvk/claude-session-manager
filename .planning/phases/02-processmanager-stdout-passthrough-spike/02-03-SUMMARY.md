# Wave 02-03 Summary — Renderer Live Pane + Empirical DryRun

## Status: COMPLETE ✅

## What Was Done

### Task 1: Renderer Live Pane

- **`src/renderer/src/App.tsx`** — added live stdout pane:
  - `useEffect` subscribes to `window.api.onStdout` and `window.api.onExit` with cleanup
  - `window.api.startPipeline({ dryRun: true })` on Spawn button
  - `window.api.stopPipeline()` on Stop button
  - 200KB buffer cap via `cap()` helper (bounds renderer memory on step-end bursts)
  - `<pre>` pane with auto-scroll (`useEffect` on `[buf]`)
  - No `innerHTML`/`dangerouslySetInnerHTML` — XSS-safe text content

- **`src/main/process-manager.ts`** — first-chunk hex capture:
  - `attach()` logs `[pm hex ${kind}] ${hex32}` on first data event per stream
  - Seam confirmed working: vitest shows `[pm hex stdout] 68656c6c6f0a776f726c640a`

### Task 2: Empirical DryRun

Ran `probe-dryrun.js` — same spawn options as `ProcessManager` — against real `run.ps1 -DryRun`.

**Key findings** (full evidence in `EMPIRICAL-FINDINGS.md`):

| Measurement | Result |
|-------------|--------|
| Encoding | UTF-8, no BOM |
| First 32 bytes hex | `4c6f6164656420323720737465702873292e205374617274696e672061742031` |
| Exit code | 0 |
| Chunk count (27 steps) | 140 chunks, max 95 bytes each |
| ANSI codes in pipe | Absent (PowerShell strips on pipe) |

**Surprise:** Each `Write-Host` produces 2–3 separate tiny pipe writes. The `splitLines` carry-over handles this correctly — confirmed by unit tests.

## Gates

| Gate | Result |
|------|--------|
| `tsc --noEmit -p tsconfig.node.json` | ✅ 0 errors |
| `tsc --noEmit -p tsconfig.web.json` | ✅ 0 errors |
| `vitest run` | ✅ 40/40 pass |
| `EMPIRICAL-FINDINGS.md` present + all sections | ✅ verified by node script |

## Deviations

None.

## Phase 2 Complete

All three waves (02-01, 02-02, 02-03) are done. The ProcessManager + Stdout Passthrough Spike delivers:
- `StreamDecoder` (testable multibyte-safe decode)
- `ProcessManager` (spawn/stop/attach, injected send callback)
- `buildArgs()` (pure, no shell metacharacters)
- Renderer live pane with 200KB cap and auto-scroll
- IPC contract locked in `src/shared/ipc.ts`
- 40 passing unit tests

Next phase: Phase 3 — StdoutParser + PipelineState + StatusBar.
