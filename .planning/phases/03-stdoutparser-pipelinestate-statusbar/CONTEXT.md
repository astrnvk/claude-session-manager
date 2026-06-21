---
phase: 3
slug: stdoutparser-pipelinestate-statusbar
created: 2026-06-21
depends_on: [1, 2]
requirements: [MONITOR-01, MONITOR-04, MONITOR-05]
ui_hint: true
---

# Phase 3 Context — StdoutParser + PipelineState + StatusBar

## Goal
Convert the raw stdout stream (already streaming live from Phase 2's `ProcessManager`)
into authoritative typed pipeline state owned by the **main process**, and surface it
as the core "what is Claude doing right now" view — current step + progress bar, a
status indicator (Idle / Running / Waiting / Done / Error), and a rate-limit countdown.

## Success Criteria (what must be TRUE)
1. User sees the current step with a progress bar (e.g. "step 3 of 7") derived from stdout markers.
2. User sees a pipeline status indicator showing Idle / Running / Waiting / Done / Error with distinct colors.
3. When a rate-limit wait occurs, user sees a live countdown to auto-resume that stays accurate
   (recomputed from an **absolute** resume timestamp captured at parse time — no drift).
4. Pipeline state is owned by the main process as the single source of truth; reloading the
   renderer does NOT lose state (renderer pulls current state on mount, then subscribes to deltas).

## Upstream foundation (Phase 1 + Phase 2 — DONE, executed)
- **Security posture (Phase 1):** contextIsolation:true, sandbox:true, nodeIntegration:false,
  narrow typed `window.api` contextBridge, CSP. Renderer cannot touch Node/require.
- **ProcessManager (Phase 2, `src/main/process-manager.ts`):** spawns
  `powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\tmp\autopilot\run.ps1`,
  decodes stdout with a held-over `StringDecoder('utf8')` + pure `splitLines` (carry-over),
  and DUAL-EMITS via an injected `send(channel, payload)` sink:
  - `IpcChannels.pipelineStdout` → `{ stream: 'stdout'|'stderr', text }` (raw live passthrough)
  - `IpcChannels.pipelineLine`   → `{ stream, line }` (one COMPLETE line — parser input)
  - `IpcChannels.pipelineExit`   → `{ code, signal }`
- **IPC contract locked in `src/shared/ipc.ts`:** `IpcChannels` enum + payload types +
  `Api` interface (`pipelineStart`, `pipelineStop`, `pipelineOnStdout`, `pipelineOnLine`,
  `pipelineOnExit`). Preload exposes them via a `sub<T>(channel, cb)` unsubscribe helper.
- **Empirical findings (`02/EMPIRICAL-FINDINGS.md` — ground truth):** pipe encoding = UTF-8,
  no BOM. PowerShell STRIPS ANSI color codes when stdout is a pipe (markers arrive as PLAIN text).
  Each `Write-Host` produces 2–3 tiny pipe writes; `splitLines` carry-over already reassembles
  whole lines — **the parser consumes `pipelineLine` (complete lines), not raw chunks.**

## run.ps1 stdout markers (the parser's authoritative grammar)
All markers arrive as plain text (no ANSI). Several have LEADING whitespace — match with `^\s*`.

| Marker (regex intent) | Example | Meaning / extracted state |
|---|---|---|
| `^Loaded (\d+) step\(s\)\. Starting at (\d+)\.` | `Loaded 27 step(s). Starting at 1.` | total=27, startAt=1 → status Running |
| `^=== \[(\d+)/(\d+)\] (.*) ===$` | `=== [3/27] @opus /gsd-plan-phase 3 ===` | **current=3, total=27, task** (MONITOR-01) |
| `^\s*\[model: (.+)\]` | `  [model: opus]` | current step model tag |
| `^\s*\[shell\] (.*)` | `  [shell] cd /d ... && npx tsc` | current step is a shell passthrough |
| `^\s*Committed step (\d+)\.` | `  Committed step 3.` | step 3 committed (done marker for that step) |
| `^\s*Step (\d+) made no file changes` | `  Step 3 made no file changes; nothing to commit.` | step done, no commit |
| `^\s*Usage limit hit at step (\d+) \(attempt (\d+)\)\. Waiting (\d+) min, resume ~(\d{2}:\d{2})\.` | `  Usage limit hit at step 3 (attempt 1). Waiting 47 min, resume ~14:32.` | **status Waiting; waitMin=47** → capture `resumeAt = now + waitMin*60s` as the ABSOLUTE authoritative instant (MONITOR-05). HH:mm is display-only/ambiguous; prefer waitMin. |
| `Stopping\.$` (`... not a limit ... Stopping.` / `Shell step \d+ failed .* Stopping.`) | `claude exited 1 at step 3 (not a limit). Stopping.` | **status Error** |
| `^Pipeline complete\.$` | `Pipeline complete.` | **status Done** |
| `pipelineExit` IPC `{code}` | — | exit 0 → Done (if not already Error); non-zero → Error |

## State machine (MONITOR-04)
`Idle` → (Loaded / first `=== [i/N] ===`) → `Running` → (Usage limit hit) → `Waiting`
→ (next `=== [i/N] ===` or any post-resume line) → `Running` → … →
`Pipeline complete.` / exit 0 → `Done`; any `... Stopping.` / non-zero exit → `Error`.
Leaving `Waiting` (resume) is the LimitHit→Running transition Phase 9's toast will hook later.

## Architectural constraints (locked)
- **Main process owns PipelineState** (single source of truth). Parser runs in MAIN, fed by the
  same `send`-sink path / the `pipelineLine` stream — NOT in the renderer. Renderer is a pure view.
- **Renderer reload must not lose state (criterion 4):** add a pull channel (e.g.
  `IpcChannels.pipelineStateGet` invoke) returning the current `PipelineState`, plus a
  `IpcChannels.pipelineStateChanged` event for deltas. On mount the StatusBar pulls once, then
  subscribes. State survives `location.reload()` because it lives in main.
- **Countdown (criterion 3):** main stores the absolute `resumeAt` epoch ms; renderer ticks a
  local `setInterval` computing `resumeAt - Date.now()` (recomputed each tick, no accumulator drift).
  Main is authoritative; the timer is display-only.
- **Security:** extend the EXISTING narrow `window.api` only; no nodeIntegration, no new powerful
  surface. State payloads are plain serializable data. Reuse the preload `sub<T>` helper.
- **Stack:** electron-vite + React 19 + TypeScript + Vitest. Parser + reducer must be PURE and
  unit-tested under the `node` vitest env (no electron import at top level), mirroring Phase 2's
  `process-manager.ts` / `line-buffer.ts` split. `vitest.config.ts` include already covers
  `src/main/**` and `src/shared/**`.

## Out of scope for Phase 3 (later phases)
- Per-step queue panel + steps.txt parsing (Phase 4 — MONITOR-03/QUEUE-01).
- Start/Stop/Pause/Restart controls UI (Phase 5 — CTRL-*). Phase 3 may reuse the existing
  Phase 2 Spawn/Stop test buttons but does not build the controls feature.
- Windows resume toast (Phase 9 — NOTIF-01) — Phase 3 only needs to expose the
  Waiting→Running transition in state so Phase 9 can hook it.
