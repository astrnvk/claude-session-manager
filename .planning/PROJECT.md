# Claude Session Manager

## What This Is

A desktop Electron app that acts as a "command center" for the autopilot Claude pipeline (`run.ps1` + `steps.txt`). It gives a live visual view of what Claude is doing right now — current step, progress through the queue, live log output, and rate-limit countdown — plus the ability to manage the queue without touching files manually.

## Core Value

See what Claude is doing right now and control it without touching log files or terminals.

## Requirements

### Validated

(None yet — ship to validate)

### Active

- [ ] Live view of current pipeline step with progress bar (e.g. "step 3 of 7")
- [ ] Real-time streaming of Claude session log output
- [ ] Queue panel showing all steps.txt entries with pending/running/done/error status
- [ ] Rate-limit status indicator (Waiting / Running / Limit Hit / Done) with countdown timer to auto-resume
- [ ] Add new step to queue via UI form (choose model @opus/@sonnet, enter prompt)
- [ ] Delete or reorder steps in queue via UI (before run starts)
- [ ] Start / Pause / Stop pipeline controls
- [ ] Restart pipeline from a specific step (analog of -StartAt N)
- [ ] History panel of past pipeline runs with ability to view their logs
- [ ] Windows toast notification when pipeline resumes after rate-limit wait

### Out of Scope

- Multi-project parallel view — deferred, single pipeline first
- Web/browser version — Electron desktop only (always-on-top, no browser needed)
- Terminal TUI — Electron chosen for richer UI controls
- Editing steps.txt as raw text in UI — form-based add/reorder instead (simpler to maintain queue integrity)
- SSH remote sessions — local only for v1

## Context

- **Existing pipeline**: `C:\tmp\autopilot\run.ps1` is a production PowerShell 5.1 orchestrator. It reads `steps.txt`, spawns `claude -p` per step via a temp file + stdin pipe, handles rate-limit auto-wait, and optionally git-commits after each step. Logs are in `C:\tmp\autopilot\logs\stepNN.log`.
- **handoff.md**: Cross-session state written by each Claude session — a free-form markdown file Claude agents update between steps.
- **claude-devtools**: A separate Electron tool (`claude-devtools-Setup-0.5.0-x64.exe`) that tracks per-turn token attribution and session observability. Installed separately, not integrated — but serves as reference for Electron approach.
- **Platform**: Windows 11, PowerShell 5.1 (no pwsh), `claude` CLI on PATH.
- **Why Electron**: Always-on-top native window, no browser overhead, can spawn child processes and tail log files via Node.js fs APIs.

## Constraints

- **Tech Stack**: Electron + Node.js backend, React or plain HTML/CSS for renderer — minimal dependencies, must work offline
- **Platform**: Windows 11 only for v1 (PowerShell APIs, Windows toast notifications)
- **Integration**: Must read/write the existing `run.ps1` + `steps.txt` format without breaking the CLI-only workflow (UI is a layer on top, not a replacement)
- **Process model**: The UI does NOT spawn `claude` directly — it spawns `run.ps1` as a child process and tails its output; `run.ps1` remains the source of truth
- **No new pipeline format**: steps.txt line format stays as-is (`@opus /gsd-plan-phase N`, shell passthroughs, etc.)

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Electron desktop app | Always-on-top, no browser, Node.js fs/child_process APIs for log tailing and process control | — Pending |
| UI is a wrapper over run.ps1 | Keeps CLI workflow intact; UI = observability + control layer, not a rewrite | — Pending |
| Single pipeline for v1 | Simpler to ship; multi-project support added later when pattern is clear | — Pending |
| Form-based queue editing (not raw text editor) | Prevents malformed steps.txt entries; easier to add @model routing via dropdown | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-06-21 after initialization*
