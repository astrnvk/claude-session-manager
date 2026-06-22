# Roadmap: Claude Session Manager

## Overview

This roadmap builds a secure, always-on-top Electron control panel for the existing `run.ps1` + `steps.txt` autopilot pipeline. The journey starts with a hardened Electron shell (security and IPC set on day one, never retrofitted), then empirically validates what actually streams from `run.ps1` stdout before any parser is written. From that verified stream it derives live pipeline state (current step, status, rate-limit countdown), then layers on the queue view, execution controls, queue editing, crash/orphan resilience, run history, the resume toast, and finally a distributable Windows installer. Two load-bearing foundations — stdout-derived state detection and lossless `steps.txt` parsing — are hardened before the features that depend on them, and the two un-retrofittable risks (insecure renderer, orphaned process trees) are front-loaded.

## Phases

**Phase Numbering:**

- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [x] **Phase 1: Secure Electron Shell + IPC Skeleton** - Hardened window with typed contextBridge IPC and single-instance lock; no features yet (completed 2026-06-22)
- [ ] **Phase 2: ProcessManager + Stdout Passthrough Spike** - Spawn run.ps1 and stream raw stdout live to the UI; empirically validate streaming and encoding
- [ ] **Phase 3: StdoutParser + PipelineState + StatusBar** - Parse stdout markers into typed state; show current step, progress bar, status indicator, rate-limit countdown
- [ ] **Phase 4: QueueStore + QueuePanel (read-only)** - Parse steps.txt into a panel with per-step status driven by completion markers
- [x] **Phase 5: Pipeline Controls** - Start, Stop (tree-kill), Pause (stop-after-current), and Restart-from-step N (completed 2026-06-22)
- [x] **Phase 6: Queue Editing** - Form-based add, delete, and drag-and-drop reorder with lossless steps.txt writes (only when not running) (completed 2026-06-22)
- [x] **Phase 7: Persistence + Orphan Detection** - Survive app restart; detect orphaned run.ps1 trees on launch and offer reattach or kill (completed 2026-06-22)
- [x] **Phase 8: History Panel** - List past runs and view any past step's stepNN.log (completed 2026-06-22)
- [x] **Phase 9: Resume Toast Notification** - Windows toast fired when the pipeline auto-resumes after a rate-limit wait (completed 2026-06-22)
- [x] **Phase 10: Packaging + Distribution** - electron-builder NSIS installer with AUMID; clean-machine verified (completed 2026-06-22)

## Phase Details

### Phase 1: Secure Electron Shell + IPC Skeleton

**Goal**: A secure, launchable Electron app spine with the security posture locked in and a working typed IPC round-trip — the foundation every feature builds on.
**Depends on**: Nothing (first phase)
**Requirements**: (foundation — no user-facing requirements)
**Success Criteria** (what must be TRUE):

  1. App launches an always-on-top window built with electron-vite + React 19 + TypeScript
  2. Renderer runs with contextIsolation:true, sandbox:true, nodeIntegration:false (verifiable: renderer cannot access Node/require)
  3. A single typed `window.api` ping invoke completes a renderer→main→renderer round-trip
  4. Launching a second instance focuses the existing window instead of opening a duplicate

**Plans**: 4 plans

  - [x] 01-PLAN-01.md — Scaffold electron-vite React-TS project + Vitest + shared IPC contract
  - [x] 01-PLAN-02.md — Harden main: secure webPreferences, always-on-top, single-instance lock, ping handler
  - [x] 01-PLAN-03.md — Wire typed window.api.ping (preload + renderer) + CSP
  - [x] 01-PLAN-04.md — Runtime security self-check + manual verification checklist

### Phase 2: ProcessManager + Stdout Passthrough Spike

**Goal**: Spawn `run.ps1` as a child process and stream its raw stdout live into the UI, empirically confirming what streams during a step vs. arrives at step-end, and what encoding the output uses — before any parser depends on those assumptions.
**Depends on**: Phase 1
**Requirements**: MONITOR-02
**Success Criteria** (what must be TRUE):

  1. User can spawn `run.ps1` (via `powershell.exe -NoProfile -ExecutionPolicy Bypass -File`) from the app and see its stdout appear live in a streaming pane
  2. Streamed text is correctly decoded (no mojibake) with partial-line chunks reassembled into whole lines
  3. The empirical streaming granularity (live banners/waits vs. step-end bodies) is documented for the parser to rely on
  4. The spawn path is built with `taskkill /PID <pid> /T /F` tree-kill and PID tracking designed in from the first spawn (not retrofitted)

**Plans**: 3 plans

  - [ ] 02-01-PLAN.md — ProcessManager core: argv builder, spawn (no shell), sync PID capture, StringDecoder+line-buffer dual-emit, taskkill /T /F stop
  - [ ] 02-02-PLAN.md — IPC wiring: extend shared contract with pipeline:start/stop/stdout, ipcMain handlers, preload window.api (startPipeline/stopPipeline/onStdout)
  - [ ] 02-03-PLAN.md — Renderer live pane + first-chunk hex capture; run §6 empirical methodology and write EMPIRICAL-FINDINGS.md (MONITOR-02)

### Phase 3: StdoutParser + PipelineState + StatusBar

**Goal**: Convert the raw stdout stream into authoritative typed pipeline state and surface it as the core "what is Claude doing right now" view — current step, progress, status, and rate-limit countdown.
**Depends on**: Phase 2
**Requirements**: MONITOR-01, MONITOR-04, MONITOR-05
**Success Criteria** (what must be TRUE):

  1. User sees the current step with a progress bar (e.g. "step 3 of 7") derived from stdout markers
  2. User sees a pipeline status indicator showing Idle / Running / Waiting / Done / Error with distinct colors
  3. When a rate-limit wait occurs, user sees a live countdown to auto-resume that stays accurate (recomputed from an absolute resume timestamp, no drift)
  4. Pipeline state is owned by the main process as the single source of truth; reloading the renderer does not lose state

**Plans**: 2 plans

  - [ ] 03-01-PLAN.md — Pure core + IPC contract: stdout-parser.ts (parseLine), pipeline-state.ts (reducePipeline+initialState), additive PipelineState/PipelineStatus types + pipeline:state:get/changed channels + getPipelineState/onPipelineState Api
  - [ ] 03-02-PLAN.md — Main wiring + UI: pipeline-tracker.ts (main-owned state), main/preload wiring (reset+state:get handler+invoke/sub), StatusBar.tsx (pull-on-mount, subscribe, drift-free countdown) + App.tsx mount

**UI hint**: yes

### Phase 4: QueueStore + QueuePanel (read-only)

**Goal**: Parse `steps.txt` losslessly into a queue model and display every step with its live status, using completion markers as the authoritative "done" oracle.
**Depends on**: Phase 3
**Requirements**: MONITOR-03, QUEUE-01
**Success Criteria** (what must be TRUE):

  1. User sees all steps from steps.txt listed in order in a read-only queue panel
  2. Each step shows its status: pending / running / done / error / skipped
  3. Done status is driven by run.ps1's own authoritative completion markers — the post-commit stdout lines `Committed step N.` / `Step N made no file changes; nothing to commit.` (parsed by Phase 3's stdout-parser), not by stdout guessing alone _(supersedes the original `state/*.DONE` via chokidar premise: run.ps1 writes no `state/*.DONE` files and PROJECT.md forbids changing the pipeline format — see CONTEXT.md criterion 3)_
  4. steps.txt is parsed losslessly (comments and formatting preserved in the in-memory model; only executable lines get execution indices, mirroring run.ps1's line filter)

**Plans**: 2 plans

  - [ ] 04-01-PLAN.md — Pure core + IPC contract: steps-parser.ts (parseSteps, lossless; execIndex on executable lines only), queue-state.ts (reduceQueue+seedQueue+initialQueueState), additive QueueStep/QueueState types + queue:get/changed channels + getQueue/onQueue Api
  - [ ] 04-02-PLAN.md — Main wiring + UI: queue-store.ts (main-owned, reads steps.txt + reduces the shared ParseEvent stream), main/preload wiring (reset+queue:get handler+invoke/sub), QueuePanel.tsx (pull-on-mount, subscribe, per-step status) + App.tsx mount

**UI hint**: yes

### Phase 5: Pipeline Controls

**Goal**: Complete the control half of the value proposition — start, stop, pause, and restart-from-step — on top of the working spawn and parsed state.
**Depends on**: Phase 2 (ProcessManager), Phase 3 (state)
**Requirements**: CTRL-01, CTRL-02, CTRL-03, CTRL-04
**Success Criteria** (what must be TRUE):

  1. User can start the pipeline, which spawns run.ps1 with the configured WorkDir and flags
  2. User can stop the pipeline and the full process tree is terminated (claude/node grandchildren included, via taskkill /T /F) with no orphans left running
  3. User can "pause" so the pipeline stops after the current step completes (not mid-step), with UI copy stating mid-step pause is infeasible
  4. User can restart the pipeline from a chosen step (equivalent to -StartAt N)

**Plans**: 4/4 plans complete

  - [x] 05-01-PLAN.md — [Wave 1] Shared contract + parser + reducer: widen PipelineStatus (stopping/paused), pipeline:pause channel + pausePipeline Api, RE_PAUSED + paused ParseEvent, reducePipeline paused case + exit-after-pause + stopping-intent guards (CTRL-02, CTRL-03)
  - [x] 05-02-PLAN.md — [Wave 1] run.ps1 between-steps PAUSE sentinel check (3-line additive) + pause-control.ts (hardcoded-path writePauseSentinel/clearPauseSentinel) (CTRL-03)
  - [x] 05-03-PLAN.md — [Wave 2] Main backend: validateStartAt (1..total, ASVS V5.1) + pipeline:pause handler + stale-PAUSE clear on start + pausePipeline preload (CTRL-01, CTRL-03, CTRL-04)
  - [x] 05-04-PLAN.md — [Wave 3] Renderer: Controls.tsx/.css (Start/Stop/Pause/Restart, inline confirm, pause banner), StatusBar stopping/paused, App real-Start fix, QueuePanel onRestartFrom ↻ + live-verify checkpoint (CTRL-01..04)

**UI hint**: yes

### Phase 6: Queue Editing

**Goal**: Let the user safely manage the queue through forms (never raw text), writing valid steps.txt entries while the pipeline is stopped.
**Depends on**: Phase 4 (QueueStore)
**Requirements**: QUEUE-02, QUEUE-03, QUEUE-04
**Success Criteria** (what must be TRUE):

  1. User can add a step via a form (select model @opus/@sonnet, enter prompt or shell command); main composes the steps.txt line
  2. User can delete a step from the queue, only when the pipeline is not running
  3. User can reorder steps via drag-and-drop, only when the pipeline is not running
  4. All edits write steps.txt atomically (temp+rename) preserving existing comments and format

**Plans**: 3/3 plans complete

- [x] 06-01-PLAN.md
- [x] 06-02-PLAN.md
- [x] 06-03-PLAN.md

**UI hint**: yes

### Phase 7: Persistence + Orphan Detection

**Goal**: Make the app resilient across restarts and never leave invisible paid pipelines running — detect and recover orphaned run.ps1 trees.
**Depends on**: Phase 2 (PID tracking), Phase 5 (controls)
**Requirements**: (resilience — no user-facing requirements)
**Success Criteria** (what must be TRUE):

  1. UI preferences and run/session metadata persist across app restarts (atomic temp+rename writes to userData)
  2. On launch, the app detects an orphaned run.ps1 process tree from a prior session and offers to reattach (tail state) or stop it
  3. Closing the window does not silently leave claude/node grandchildren running

**Plans**: 3/3 plans complete

- [x] 07-01-PLAN.md
- [x] 07-02-PLAN.md
- [x] 07-03-PLAN.md

### Phase 8: History Panel

**Goal**: Give the user a record of past runs and the ability to read any past step's log.
**Depends on**: Phase 4 (StateWatcher)
**Requirements**: HIST-01, HIST-02
**Success Criteria** (what must be TRUE):

  1. User can see a list of past pipeline runs
  2. User can open and view the log of any past step from a previous run (reads stepNN.log files, opened read-only with full share mode)
  3. Log files are read lazily on selection, not all loaded upfront

**Plans**: 3/3 plans complete

- [x] 08-01-PLAN.md
- [x] 08-02-PLAN.md
- [x] 08-03-PLAN.md

**UI hint**: yes

### Phase 9: Resume Toast Notification

**Goal**: Deliver the defining walk-away ergonomic — a native Windows toast when the pipeline resumes after a rate-limit wait.
**Depends on**: Phase 3 (LimitHit→resume transition)
**Requirements**: NOTIF-01
**Success Criteria** (what must be TRUE):

  1. User receives a Windows toast notification when the pipeline auto-resumes after a rate-limit wait
  2. The toast fires from the main process on the parser's LimitHit→Running transition (not duplicated, not missed)
  3. AUMID is set via app.setAppUserModelId so the toast displays with correct app identity

**Plans**: 2/2 plans complete

- [x] 09-01-PLAN.md
- [x] 09-02-PLAN.md

### Phase 10: Packaging + Distribution

**Goal**: Ship a real, installable Windows app that runs correctly on a clean machine.
**Depends on**: Phase 9 (and all prior phases)
**Requirements**: (distribution — no user-facing requirements)
**Success Criteria** (what must be TRUE):

  1. electron-builder produces an NSIS installer that installs and launches on a clean Windows 11 machine
  2. The installed shortcut carries the AUMID so resume toasts work in the packaged build (verified packaged, not just in dev)
  3. Native modules and resources resolve correctly in the asar-packaged app (no missing-file or path errors)

**Plans**: 2/2 plans complete

- [x] 10-01-PLAN.md
- [x] 10-02-PLAN.md

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Secure Electron Shell + IPC Skeleton | 0/4 | Not started | - |
| 2. ProcessManager + Stdout Passthrough Spike | 0/3 | Not started | - |
| 3. StdoutParser + PipelineState + StatusBar | 0/2 | Planned | - |
| 4. QueueStore + QueuePanel (read-only) | 0/2 | Planned | - |
| 5. Pipeline Controls | 4/4 | Complete    | 2026-06-22 |
| 6. Queue Editing | 3/3 | Complete    | 2026-06-22 |
| 7. Persistence + Orphan Detection | 3/3 | Complete    | 2026-06-22 |
| 8. History Panel | 3/3 | Complete    | 2026-06-22 |
| 9. Resume Toast Notification | 2/2 | Complete    | 2026-06-22 |
| 10. Packaging + Distribution | 2/2 | Complete    | 2026-06-22 |
