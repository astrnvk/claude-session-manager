---
phase: 4
slug: queuestore-queuepanel
created: 2026-06-21
depends_on: [3]
requirements: [MONITOR-03, QUEUE-01]
ui_hint: true
---

# Phase 4 Context — QueueStore + QueuePanel (read-only)

## Goal
Give the user a **whole-pipeline view**: every step in `steps.txt`, listed in execution
order, each annotated with a live per-step status (pending / running / done / error /
skipped). Phase 3 answers "what is Claude doing *right now*" (single current step);
Phase 4 answers "where are we in the *whole run*". The queue is **read-only** this phase
— parsing/displaying only. Editing/reordering/writing `steps.txt` is Phase 6.

## Success Criteria (what must be TRUE)
1. User sees **all** `steps.txt` entries listed in execution order, read-only.
2. Each step shows a status: **pending / running / done / error / skipped**, visually distinct.
3. **Done is driven by run.ps1's own authoritative completion markers** — the stdout lines
   `Committed step N.` and `Step N made no file changes; nothing to commit.` that run.ps1
   prints *after* a successful per-step git commit (or a confirmed no-op). These are
   run.ps1's post-step bookkeeping, **not** "stdout guessing" — they are emitted only when
   the step has actually finished. Phase 3's `stdout-parser.ts` already extracts them as
   `committed` / `noChanges` `ParseEvent`s, so Phase 4 reuses that parser verbatim.
   > ⚠️ **SUPERSEDES ROADMAP.** ROADMAP Phase 4 criterion 3 says "Done driven by
   > `state/*.DONE` via chokidar." That premise is **FALSE and must not be implemented.**
   > `run.ps1` writes **no** `state/*.DONE` files (verified: it creates only `logs/` and an
   > unused `out/` dir; done-signals are STDOUT ONLY). PROJECT.md further forbids changing
   > the pipeline format ("No new pipeline format", "run.ps1 remains the source of truth").
   > So there is nothing for chokidar to watch and we may not invent it. **No chokidar, no
   > `state/*.DONE`, no new dependency.** Done comes from the stdout markers above.
4. `steps.txt` is parsed **losslessly**: comments (`#…`), blank lines, and exact formatting
   are preserved in the in-memory model so Phase 6 can round-trip/edit-and-write without
   data loss. Only **executable** lines receive 1-based execution indices.

## Upstream foundation (Phases 1–3 — DONE, executed)
- **Security posture (Phase 1):** contextIsolation:true, sandbox:true, nodeIntegration:false,
  narrow typed `window.api` contextBridge, CSP. Renderer is a pure view; cannot touch Node.
- **ProcessManager (Phase 2, `src/main/process-manager.ts`):** spawns run.ps1; constants
  `RUN_PS1 = 'C:\\tmp\\autopilot\\run.ps1'`, `WORK_DIR = 'C:\\tmp\\autopilot'`. Dual-emits
  `pipelineStdout` (raw) + `pipelineLine` (one complete line — parser input) + `pipelineExit`.
  → **`steps.txt` lives at `C:\tmp\autopilot\steps.txt`** (same dir family as `RUN_PS1`).
- **stdout-parser.ts (Phase 3, `src/shared/`):** PURE `parseLine(raw) → ParseEvent | null`.
  Already emits the events Phase 4 needs per step:
  `loaded{total,startAt}`, `step{current,total,task}`, `committed{step}`, `noChanges{step}`,
  `stopping`, `complete`, `exit{code}` (also `model`, `shell`, `limit`). **REUSE this — do
  NOT write a second live-marker parser.**
- **pipeline-state.ts (Phase 3, `src/shared/`):** PURE `reducePipeline(s, e, now)` — but it
  produces a **single global** current-step `PipelineState` (one `current` cursor). Phase 4
  needs a **per-step array** status model, so Phase 4 adds a NEW pure reducer
  (`reduceQueue` or similar) consuming the **same** `ParseEvent` stream — additive, no Phase 3
  retrofit. `committed`/`noChanges` currently only clear `waiting` in `reducePipeline`; Phase 4's
  reducer must additionally map step N → `done`.
- **PipelineTracker (Phase 3, `src/main/pipeline-tracker.ts`):** main-owned class fed by
  `onLine(line)` / `onExit(code)`; calls `parseLine` + `reducePipeline(Date.now())`; emits
  `pipelineStateChanged`; skips push when `next === this.state` (reference-equality dedupe).
  **Phase 4's QueueStore mirrors this exact pattern** — a parallel main-owned consumer that
  also calls `parseLine` and feeds its own reducer, emitting `queue:changed`.
- **IPC (Phase 3, `src/shared/ipc.ts`):** `IpcChannels` enum, `PipelineStatus`/`PipelineState`,
  `Api` interface, preload `sub<T>(channel, cb)` unsubscribe helper, `getPipelineState()` +
  `onPipelineState()` pull-on-mount-then-subscribe pattern (see `StatusBar.tsx`).

## steps.txt grammar — line classification (MUST mirror run.ps1 exactly)
run.ps1 filters which lines are executable (L93–94):
`Get-Content $stepsF | Where-Object { $_.Trim() -ne "" -and -not $_.TrimStart().StartsWith("#") }`
→ **blank lines and `#`-comment lines are SKIPPED; execution indices count ONLY the remaining
executable lines.** This is the single most important parsing fact: stdout `step N` refers to
the **Nth executable line**, NOT physical line N. The lossless model keeps every physical line
but assigns `execIndex` (1-based) only to executable lines.

Per executable line, run.ps1 further classifies (for display only — all are "a step"):
| Line shape (after trim) | run.ps1 behavior | Display hint |
|---|---|---|
| `^@(opus\|sonnet\|haiku)\s+(.*)$` | strips marker, emits `[model: X]`, runs `(.*)` as claude task | model chip + task |
| `^(npm \|bash \|sh \|cd )` | emits `[shell] …`, runs via `cmd /c` | shell glyph + command |
| anything else | runs as a claude task | plain task |
| blank line | SKIPPED (no execIndex) | preserved for round-trip only |
| `#…` (after TrimStart) | SKIPPED (no execIndex) | comment/section-header, preserved |

## run.ps1 stdout markers → per-step status mapping (the reducer's grammar)
All markers are plain text (PowerShell strips ANSI on a pipe). Several have leading whitespace.
Phase 3's `parseLine` already turns these into `ParseEvent`s; Phase 4's reducer maps them to
per-step status by `execIndex`:

| ParseEvent (from parseLine) | run.ps1 source | Per-step effect |
|---|---|---|
| `loaded{total, startAt}` | `Loaded N step(s). Starting at M.` | total=N; steps with execIndex `< M` → **skipped**; current cursor = M |
| `step{current, total, task}` | `=== [i/N] task ===` | step `i` → **running**; clears any stale state for `i` |
| `committed{step}` | `Committed step i.` | step `i` → **done** |
| `noChanges{step}` | `Step i made no file changes…` | step `i` → **done** |
| `stopping` | `… (not a limit). Stopping.` / `Shell step i failed … Stopping.` | current running step → **error** |
| `exit{code}` (code≠0) | process exit | current running step → **error** (if not already done) |
| `exit{code}` (code=0) / `complete` | `Pipeline complete.` / exit 0 | no per-step change (already-done stay done; unreached stay pending) |
| `limit{…}` | `Usage limit hit at step i …` | step stays **running** (waiting is a *pipeline*-level concept owned by Phase 3; queue keeps `i` running) |

Status precedence per step: **error > done > running > skipped > pending.** A step never
regresses from done back to running.

## Architectural constraints (locked)
- **Main owns QueueState** (single source of truth), mirroring `PipelineTracker`. Renderer
  pulls on mount then subscribes — survives `location.reload()` because state lives in main.
- **Reuse Phase 3's `parseLine`** for live markers. Add a PURE `reduceQueue(state, event)` in
  `src/shared/` (node-env unit-testable, no electron import at top level). Feed it the SAME
  `ParseEvent` stream the PipelineTracker consumes.
- **Lossless steps.txt parse:** a PURE `parseSteps(text) → QueueStep[]` (or a model holding all
  physical lines + raw text) in `src/shared/`. Preserve every line and its kind; only executable
  lines get `execIndex`. This is what Phase 6 will write back.
- **Additive IPC only:** new channels (e.g. `queue:get` invoke + `queue:changed` event) + new
  `QueueStep` / `QueueState` types + 2 `Api` methods (`getQueue()` + `onQueue(cb)`). Do NOT
  modify Phase 3's channels. Extend the EXISTING narrow `window.api`; reuse preload `sub<T>`.
- **Read-only this phase:** Phase 4 does NOT write `steps.txt` (Phase 6) and adds NO controls
  (Phase 5). QueuePanel renders; it does not mutate.
- **No new dependency.** Specifically NO chokidar / fs.watch (see criterion 3). steps.txt is
  read once on pipeline start (and may be re-read on demand); live status comes from stdout.
- **Stack:** electron-vite + React 19 + TS + Vitest. Pure logic (`parseSteps`, `reduceQueue`)
  unit-tested under the `node` vitest env (include already covers `src/shared/**`). `QueuePanel.tsx`
  has no jsdom env available → verified MANUALLY (mirror Phase 3's StatusBar manual-verify approach).

## Out of scope for Phase 4 (later phases)
- Editing / reordering / adding / writing `steps.txt` (Phase 6 — QUEUE-02+). Lossless parse here
  exists to ENABLE that, but Phase 4 never writes.
- Start/Stop/Pause/Restart controls (Phase 5 — CTRL-*). QueuePanel is display-only.
- Log tailing / per-step history / `logs/stepNN.log` (Phase 8 — StateWatcher). NOTE the known
  blocker: run.ps1 overwrites `logs/stepNN.log` (resolve before Phase 8, not now).
- chokidar / filesystem watching of any kind (does not belong to this project — see criterion 3).
