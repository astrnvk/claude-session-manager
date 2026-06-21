# Project Research Summary

**Project:** Claude Session Manager
**Domain:** Developer tool - Electron desktop control panel wrapping a Windows PowerShell autopilot orchestrator (run.ps1 + steps.txt)
**Researched:** 2026-06-21
**Confidence:** HIGH

## Executive Summary

Claude Session Manager is a single-user, single-pipeline, local, always-on-top desktop control panel that observes and controls the existing run.ps1 autopilot. It is not a multi-tenant CI/CD system; it sits closest to PM2 process control plus Temporal run-history timeline scoped to one sequential queue. Experts build this kind of tool as a three-layer Electron app where everything touching the OS (spawn, fs, taskkill, native toast) lives in the main process, and the renderer is a pure typed view fed state over a contextBridge IPC bridge. The prescribed stack is Electron 42 + electron-vite 5 + electron-builder 26 + React 19 + TypeScript 6 + Zustand 5 + chokidar 4, using the Node built-in child_process.spawn and the Electron native Notification (no notification library). Stack confidence is HIGH, versions verified against npm/Context7 on the research date.

The decisive insight comes from inspecting the actual run.ps1: it does NOT stream. Each claude step buffers its entire output in memory (cmd /c claude -p ... piped to Out-String) and writes stepNN.log atomically at step end. There is no incremental file to tail during a step. Therefore the live view must tail the run.ps1 child-process stdout (which carries banners, rate-limit waits, and completed-step bodies), while log-file tailing is reserved for the History panel. Equally important: rich status (current step, rate-limit countdown, errors) exists ONLY as colored Write-Host lines on stdout; there is no machine-readable state file. This makes a stdout line-parser state machine the load-bearing component of the whole app, cross-checked against authoritative state/NN.DONE marker files and steps.txt.

The dominant risk is orphaned process trees. On Windows there is no POSIX signal kill; child.kill terminates only the immediate powershell.exe and leaves the claude (node) grandchildren running invisibly, burning the paid rate-limit budget. The mitigation, taskkill /PID PID /T /F (or a Job Object) designed in from the first spawn, is cheap but must not be retrofitted. The second-highest-leverage de-risk is having run.ps1 emit a small backward-compatible status.json, converting the UI from fragile log-guessing into reading authoritative state; this is a recommended fast-follow, not a v1 blocker (v1 ships on stdout parsing). Other major risks: Windows console encoding (UTF-8 vs OEM/UTF-16; Out-File in PS 5.1 defaults to UTF-16LE), stdout backpressure/partial-line buffering, and keeping the secure renderer defaults intact.

## Key Findings

### Recommended Stack

Electron is effectively mandated (PROJECT.md plus the reference tool claude-devtools is Electron) and maps 1:1 to every requirement: child_process for run.ps1, chokidar for log tailing, native Notification for toasts, always-on-top window. Use electron-vite for dev/build (fast HMR, TS by default) paired with electron-builder for the Windows NSIS installer. The UI is genuinely stateful (live queue, streaming pane, countdown, forms), so React + Zustand earn their weight over plain HTML/CSS. Pin Electron to a recent major (37 or 42), never latest, so background updates cannot silently change Node/Chromium under the spawn/notification code.

**Core technologies:**
- **Electron ^42** (or ^37): desktop shell, main/renderer - only realistic choice; APIs match all requirements
- **electron-vite ^5 + electron-builder ^26**: dev/build + Windows NSIS installer - 2025 default, eliminates hand-rolled webpack
- **React ^19 + TypeScript ^6 + Zustand ^5**: reactive renderer + typed IPC + minimal live-state store - UI is heavily stateful; TS makes the IPC contract safe
- **child_process.spawn (built-in)**: spawn powershell.exe -NoProfile -ExecutionPolicy Bypass -File run.ps1 - use built-in, not a wrapper
- **chokidar ^4** (CJS-safe; v5 is ESM-only): watch state/*.DONE + logs/ for History - NOT for live view
- **Electron Notification (built-in)** + app.setAppUserModelId: Windows resume toast - no notification library
- **electron-store ^11** (or plain JSON): persist run-history index + UI prefs - SQLite is over-engineering here

Defer: @xterm/xterm + ansi-to-html (only if heavy ANSI), electron-log (diagnostics), electron-updater (manual install fine for single user). See STACK.md for full version table and anti-recommendations.

### Expected Features

The features users universally expect collapse to four primitives: see current state, see output, control execution, see history. For this domain a fifth is mandatory: the rate-limit countdown. Differentiators are AI-pipeline-native and mostly cheap because the orchestrator already does the hard parts.

**Must have (table stakes):**
- Current step + progress bar (step 3 of 7) - the #1 reason the app exists
- Live log streaming with auto-scroll/scroll-lock - without it the user reopens a terminal
- Per-step queue status (pending/running/done/error)
- Start / Stop / Pause controls (Pause = stop-after-current; mid-turn pause is infeasible - say so in UI copy)
- Rate-limit status + countdown to auto-resume (domain table stake)
- Run history list + view past-run logs

**Should have (competitive, AI-pipeline-native):**
- Resume-after-rate-limit toast - near-free, the defining walk-away ergonomic (include in MVP)
- Form-based queue editing (@opus/@sonnet dropdown, reorder, delete before run) - already a requirement
- Restart-from-step N (-StartAt N) - mostly arg plumbing; the capability already exists
- handoff.md live viewer - unique to this domain; the what is Claude thinking view
- Inline error surfacing / jump-to-error

**Defer (v2+):**
- Token/cost attribution per step - verify the data source exists in claude -p output first (high ceiling, high risk)
- Per-step timeline, in-log search, tray/mini-mode, git-commit visibility
- Multi-project - explicitly out of scope until single-pipeline pattern is proven

Anti-features to NOT build: auth/RBAC, web/browser server, raw steps.txt text editor, spawning claude directly, new pipeline DSL, cron/scheduling, cloud sync, heavy metrics charts, plugin system. See FEATURES.md.

### Architecture Approach

Three-layer Electron app. Commands flow down (renderer to preload window.api to ipcMain.handle to ProcessManager/QueueStore via invoke); state and logs flow up (main to webContents.send to ipcRenderer.on to Zustand). The renderer never reads fs or spawns anything, enforced by contextIsolation true, sandbox true, nodeIntegration false. Main owns the single source-of-truth PipelineState; the renderer Zustand store is a read-mostly mirror, so the UI can crash/reload without losing the pipeline (the child is owned by main).

**Major components (all in main except the renderer store):**
1. **ProcessManager** - spawn/own/control the powershell.exe child; pause/resume/stop via taskkill /T /F; track PID
2. **StdoutParser** - line-buffer child stdout, match marker regexes to typed events to derive PipelineState (the load-bearing component)
3. **QueueStore** - parse/serialize steps.txt losslessly (preserve # comments and format), add/delete/reorder
4. **StateWatcher (chokidar)** - watch state/*.DONE (authoritative completion) + logs/ for History; use awaitWriteFinish
5. **AppState** - single PipelineState, debounced push to renderer, persisted to userData/session.json (atomic temp+rename)
6. **NativeToast** - Electron Notification fired from main on the LimitHit-to-resume transition
7. **Preload bridge** - typed window.api, the only renderer-visible surface

Key data behaviors: stdout chunks do not align to lines (carry a partial trailing line); decode UTF-8 and strip BOM; debounce pipeline:state recompute 50-100ms; cap the live-log ring buffer (~10k lines) and virtualize. See ARCHITECTURE.md, including the stdout marker regex table.

### Critical Pitfalls

1. **Orphaned process tree on window close** - child.kill leaves claude/node grandchildren running, burning paid rate-limit. Use taskkill /PID PID /T /F (or a Job Object) from the FIRST spawn; persist PID to a pidfile; on launch detect/offer to kill orphans; treat before-quit as best-effort (it does not fire on OS shutdown/Task Manager kill).
2. **Windows console encoding mangles output** - PS 5.1 + console default to legacy OEM codepage; Out-File defaults to UTF-16LE. Force UTF-8 end to end (chcp 65001 + Console OutputEncoding); read stdout as Buffer and decode deliberately; verify the run.ps1 actual write-encoding before building parsing; strip BOM.
3. **stdout backpressure / partial-line buffering** - data chunks split lines arbitrarily and bursts flood React. Use a line-splitter with carry-over buffer (readline/split2), batch+throttle IPC (~50-100ms), cap the in-memory buffer with a ring buffer.
4. **Insecure renderer** - never enable nodeIntegration / disable contextIsolation to make spawning easy; this app executes shell commands. Expose a narrow typed window.api; the renderer sends {model, prompt} and MAIN composes the steps.txt line; never render Claude output as HTML.
5. **State desync (UI vs run.ps1/steps.txt)** - two writers + a stale log-parsing reader drift apart. Disable queue editing while running/waiting (requirement); atomic temp+rename writes; reconcile on external file change; strongly consider run.ps1 emitting status.json to read authoritative state instead of guessing.

Also: PowerShell spawn gotchas (-NoProfile -ExecutionPolicy Bypass -File, absolute powershell.exe, never detached true, exit code as error signal not stderr), log-file locking (open read-only full-share-mode), countdown drift (store absolute resume timestamp, recompute from Date.now), single-instance lock, AUMID for toasts, and electron-builder packaging breakage (asarUnpack natives, absolute resource paths, SmartScreen). See PITFALLS.md.

## Implications for Roadmap

The architecture research already produced a dependency-driven build order; the phases below adopt it. Two foundations are load-bearing and must be hardened first: (1) reliable stdout-derived state detection and (2) lossless steps.txt parsing. A critical early spike (Phase 2) empirically validates Finding 1 (what actually streams live) before parsing is built on assumptions.

### Phase 1: Secure Electron Shell + IPC Skeleton
**Rationale:** Nothing works without the spine; the security posture must be set on day one (retrofitting is painful).
**Delivers:** Window with contextIsolation/sandbox on, nodeIntegration off, preload window.api, one invoke ping round-trip, single-instance lock.
**Addresses:** foundation for all features.
**Avoids:** Pitfall 4 (insecure renderer), Pitfall 12 (multi-instance).
**Uses:** electron-vite react-ts template, TypeScript IPC contract.

### Phase 2: ProcessManager + Raw Stdout Passthrough (validation spike)
**Rationale:** Must confirm what streams live vs. arrives at step-end before building the parser. De-risks the central architectural assumption.
**Delivers:** Spawn powershell.exe -File run.ps1 (use -DryRun first), raw stdout to a dumb pre element via webContents.send / onLogChunk.
**Implements:** ProcessManager.
**Avoids:** Pitfall 1 (design taskkill tree-kill in now), Pitfall 7 (PowerShell invocation), Pitfall 2 (verify encoding here), Pitfall 3 (line-splitter).

### Phase 3: StdoutParser + PipelineState + StatusBar
**Rationale:** Turns raw lines into typed state - the core what-is-Claude-doing-right-now value.
**Delivers:** Marker-regex parser, derived state (current step/total/status/countdown), StatusBar + progress bar.
**Addresses:** current step + progress (table stake), rate-limit status + countdown (domain table stake).
**Avoids:** Pitfall 5 (single source of truth in main), Pitfall 11 (absolute resume timestamp).

### Phase 4: QueueStore + QueuePanel (read-only) + StateWatcher
**Rationale:** Queue/history features need the store + completion oracle first.
**Delivers:** Parse steps.txt into the panel; chokidar state/*.DONE drives done badges; read-only.
**Addresses:** per-step queue status (table stake).
**Avoids:** Pitfall 6 (file locking/rotation), lossless-parse anti-pattern.

### Phase 5: Controls - Start / Stop / Restart-at-N / Pause
**Rationale:** Completes the control half of the value prop on top of a working spawn.
**Delivers:** Start (spawn), Stop (taskkill /T /F), Restart-at-N (-StartAt N), Pause = stop-after-current + resume-from-first-not-DONE.
**Addresses:** Start/Stop/Pause + restart-from-step (table stakes + differentiator).
**Avoids:** Pitfall 1 (tree kill), defers the fragile ntsuspend path.

### Phase 6: Queue Editing - AddStepForm + delete + reorder
**Rationale:** Depends on a solid QueueStore (Phase 4).
**Delivers:** Form with @model dropdown to QueueStore writes steps.txt preserving comments.
**Addresses:** form-based queue editing (differentiator, requirement).
**Avoids:** Pitfall 5 (edit only when not running; atomic writes).

### Phase 7: Persistence + Orphan Detection
**Rationale:** Needs PID/handle tracking from ProcessManager.
**Delivers:** session.json UI/session metadata; on startup detect orphaned run.ps1 and offer reattach (state-tail) or stop.
**Avoids:** Pitfall 1 (orphan recovery), localStorage anti-pattern.

### Phase 8: History Panel
**Rationale:** Depends on StateWatcher + log layout; needs the per-run log-retention decision (run.ps1 currently overwrites stepNN.log).
**Delivers:** List logs/*.log, lazy-read on select.
**Addresses:** run history + view past logs (table stakes).

### Phase 9: Native Toast on Rate-Limit Resume
**Rationale:** Trigger comes from the StdoutParser LimitHit-to-resume transition (Phase 3).
**Delivers:** setAppUserModelId + main-process Notification.
**Addresses:** resume toast (MVP-class differentiator).
**Avoids:** Pitfall 10 (AUMID; test packaged).

### Phase 10: Packaging + Distribution
**Rationale:** Final phase, but path-resolution discipline applies throughout.
**Delivers:** electron-builder NSIS installer, AUMID shortcut, clean-machine test.
**Avoids:** Pitfall 8 (asarUnpack, absolute paths, SmartScreen).

### Fast-follow (gated, post-trust)
- Patch run.ps1 for true live streaming (Finding 1B: Tee-Object) + optional MessagePort - touches the production orchestrator; gate behind validation.
- run.ps1 emits status.json - backward-compatible authoritative status; eliminates most state-desync bugs.
- handoff.md live viewer, token/cost attribution (verify data source), tray/mini-mode.

### Phase Ordering Rationale
- Hard constraints: Phase 1 before everything; Phase 2 before 3 (need a stream to parse); 3 before 9 (toast trigger from parser); 4 before 6 and 8 (queue/history need store/watcher); 2/5 before 7 (persistence needs PID).
- Phase 2 is deliberately a thin validation spike because the entire status model rests on what run.ps1 actually emits live - assumptions here are expensive if wrong.
- Security (Pitfall 4) and tree-kill (Pitfall 1) are front-loaded because both are painful or impossible to retrofit.

### Research Flags

Phases likely needing deeper research during planning:
- **Phase 2 (ProcessManager/spawn):** verify stdout streaming behavior empirically, UTF-8/UTF-16 encoding of run.ps1 output, and reliable Windows tree-kill (taskkill vs Job Object). The single most assumption-laden phase.
- **Phase 5 (Pause/Stop):** confirm -StartAt N resume semantics and stop-after-current behavior against the real orchestrator.
- **Phase 8 / Fast-follow (log retention + status.json):** decide per-run log archiving vs. a backward-compatible run.ps1 change; design the status.json contract.

Phases with standard, well-documented patterns (skip research-phase):
- **Phase 1 (Electron shell/IPC):** electron-vite scaffolds the secure defaults; Context7-verified patterns.
- **Phase 6 (form-based editing):** standard React/Zustand forms once QueueStore exists.
- **Phase 9 (toast):** native Notification + AUMID is a documented one-liner.

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | HIGH | Versions verified via npm/Context7 on 2026-06-21; Electron mandated by constraints; APIs map 1:1 to requirements |
| Features | MEDIUM-HIGH | Table-stakes taxonomy from PM2/Temporal/CI tools is HIGH; AI-pipeline differentiators MEDIUM (inferred from project context) |
| Architecture | HIGH | Verified against Electron/chokidar docs AND direct inspection of the real run.ps1 + state/log layout |
| Pitfalls | MEDIUM-HIGH | Process lifecycle/encoding/security/packaging HIGH (official docs + GitHub issues); state-desync MEDIUM (project-specific reasoning) |

**Overall confidence:** HIGH

### Gaps to Address
- **run.ps1 live-stream behavior:** Finding 1 says output buffers per-step. Validate empirically in Phase 2 before building the parser; it determines whether v1 gets step-granularity or token-granularity streaming.
- **Output encoding:** verify exactly what run.ps1 Out-File/Write-Host produces (UTF-8 vs UTF-16LE) - dictates all downstream decoding. Resolve in Phase 2.
- **Per-run log retention:** run.ps1 overwrites logs/stepNN.log. Decide UI-side archiving vs. run.ps1 change before Phase 8 (History).
- **Token/cost attribution data source:** unknown whether claude -p output exposes usable token data. Verify before committing the differentiator; defer otherwise.
- **stdout backpressure specifics:** depends on actual burst sizes; measure in Phase 2/3 and tune debounce/ring-buffer.

## Sources

### Primary (HIGH confidence)
- Direct inspection of C:\tmp\autopilot\run.ps1, state/*.DONE, logs/, steps.txt - atomic-log behavior, console-only status, -StartAt resume, marker strings
- Electron docs via Context7 (/websites/electronjs) - IPC (contextBridge, webContents.send, ipcMain.handle), Notification, security, MessagePort
- electron-vite docs (Context7 /websites/electron-vite, benchmark 87.7) - config/dev/build
- chokidar docs (Context7 /paulmillr/chokidar) - awaitWriteFinish, usePolling, atomic writes, v5 ESM-only
- npm registry version checks (electron 42.4.1, electron-vite 5.0.0, react 19.2.7, chokidar 5.0.0, electron-builder 26.15.3, zustand 5.0.14, electron-store 11.0.2, typescript 6.0.3) - verified 2026-06-21
- Electron child-process lifecycle / orphaned-on-Windows + taskkill /T /F - electron/electron #16317/#6120/#9862, Node child_process docs
- PowerShell 5.1 invocation (-NoProfile, -ExecutionPolicy Bypass, -File, detached bug) - MS Learn about_PowerShell_exe / about_Execution_Policies
- PROJECT.md - constraints, run.ps1 model, out-of-scope decisions

### Secondary (MEDIUM confidence)
- PM2 / pm2.web - process control + log streaming + status list patterns
- Temporal event-history timeline - run history, filter, replay-from-event analog
- GitHub Actions vs Jenkins (Spacelift, Northflank) - CI dashboard expectations
- ntsuspend / PsSuspend caveats - github.com/federicocarboni/node-ntsuspend, Sysinternals
- node-powertoast vs built-in Notification; Zustand vs Redux comparisons
- Console encoding / chcp 65001 / iconv-lite - nodejs/help #3781

### Tertiary (LOW confidence)
- claude-devtools token-attribution precedent (training + PROJECT.md context) - informs the cost-attribution differentiator, needs data-source validation

---
*Research completed: 2026-06-21*
*Ready for roadmap: yes*
