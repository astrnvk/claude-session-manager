# Requirements — Claude Session Manager

## v1 Requirements

### Monitoring

- [ ] **MONITOR-01**: User can see the current pipeline step with a progress bar (e.g. "step 3 of 7")
- [ ] **MONITOR-02**: Live log output of the running Claude session streams in real-time (sourced from run.ps1 stdout pipe, not log files)
- [ ] **MONITOR-03**: Every step in the queue shows its status: pending / running / done / error / skipped
- [ ] **MONITOR-04**: Visual pipeline state indicator shows one of: Idle / Running / Waiting (rate-limit) / Done / Error — with distinct colors
- [ ] **MONITOR-05**: Countdown timer shows time remaining until Claude auto-resumes after a rate-limit wait

### Pipeline Controls

- [x] **CTRL-01**: User can start the pipeline (spawns run.ps1 with the configured WorkDir and flags)
- [x] **CTRL-02**: User can stop the pipeline (kills the full process tree via `taskkill /PID <pid> /T /F`, not just the immediate child)
- [x] **CTRL-03**: User can "pause" — stops the pipeline after the current step completes (not mid-step)
- [x] **CTRL-04**: User can restart the pipeline from a specific step (equivalent to `-StartAt N` flag in run.ps1)

### Queue Management

- [ ] **QUEUE-01**: User can view all steps from steps.txt with their current statuses displayed
- [x] **QUEUE-02**: User can add a new step via a form (select model @opus/@sonnet, enter prompt or shell command)
- [x] **QUEUE-03**: User can delete a step from the queue (only when pipeline is not running)
- [x] **QUEUE-04**: User can reorder steps via drag-and-drop (only when pipeline is not running)

### History

- [x] **HIST-01**: User can see a list of past pipeline runs
- [x] **HIST-02**: User can view the log of any past step from a previous run (reads stepNN.log files)

### Notifications

- [x] **NOTIF-01**: User receives a Windows toast notification when the pipeline resumes after a rate-limit wait

---

## v2 Requirements (Deferred)

- Multi-project view (see multiple pipelines simultaneously) — deferred, single pipeline first
- Per-step token/cost attribution — blocked on confirming `claude -p` exposes usage data in stdout
- Live handoff.md viewer — interesting differentiator, deferred post-MVP
- SSH remote session support — v1 is local Windows only
- `run.ps1` patch for true line-level streaming (vs. full-step stdout) — gated behind v1 validation

---

## Out of Scope

- Web/browser version — Electron desktop only (always-on-top, no browser overhead)
- Terminal TUI — Electron chosen for richer controls
- Raw steps.txt text editor in UI — form-based add/reorder instead (prevents malformed entries)
- Multi-user / team collaboration — single-user tool
- Spawning `claude` directly from the UI — run.ps1 stays the process controller
- macOS / Linux support — Windows 11 only for v1 (PowerShell 5.1, Windows Notification API)

---

## Traceability

| REQ-ID | Phase | Status | Notes |
|--------|-------|--------|-------|
| MONITOR-01 | Phase 3 | Pending | Current step + progress bar from parsed stdout |
| MONITOR-02 | Phase 2 | Pending | Core value — live stdout passthrough |
| MONITOR-03 | Phase 4 | Pending | Per-step status via QueueStore + StateWatcher |
| MONITOR-04 | Phase 3 | Pending | Status indicator from StdoutParser state machine |
| MONITOR-05 | Phase 3 | Pending | Rate-limit countdown from parsed stdout |
| CTRL-01 | Phase 5 | Complete | Start — spawn run.ps1 (ProcessManager from Phase 2) |
| CTRL-02 | Phase 5 | Complete | Stop — taskkill /T /F tree-kill |
| CTRL-03 | Phase 5 | Complete | Pause — stop-after-current-step logic |
| CTRL-04 | Phase 5 | Complete | Restart — -StartAt N flag passthrough |
| QUEUE-01 | Phase 4 | Pending | steps.txt parse → QueueStore (read-only view) |
| QUEUE-02 | Phase 6 | Complete | Add via form + steps.txt write |
| QUEUE-03 | Phase 6 | Complete | Delete, gated on not-running |
| QUEUE-04 | Phase 6 | Complete | Drag-and-drop reorder |
| HIST-01 | Phase 8 | Complete | Run history list |
| HIST-02 | Phase 8 | Complete | stepNN.log file reading via chokidar |
| NOTIF-01 | Phase 9 | Complete | Electron Notification + AUMID on resume |

**Coverage:** 16/16 v1 requirements mapped to exactly one phase — no orphans, no duplicates. Phases 1 (secure shell), 7 (persistence/orphan detection), and 10 (packaging/distribution) are foundation/resilience phases with no user-facing requirement but are load-bearing for the rest.
