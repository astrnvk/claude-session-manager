# Phase 5: Pipeline Controls - Research

**Researched:** 2026-06-22
**Domain:** Electron renderer→main IPC control surface over an existing PowerShell child process (start / tree-kill / graceful stop-after-step / restart-from-step), on the locked Phase 1–4 IPC contract
**Confidence:** HIGH

## Summary

Phase 5 completes the CONTROL half of the value proposition: Start, Stop, Pause, Restart-from-step. The decisive finding is that **most of the plumbing already exists** — Phases 2–4 shipped a working `ProcessManager` (spawn run.ps1, PID tracking, `taskkill /T /F` tree-kill, double-start guard), a complete `pipeline:start` / `pipeline:stop` IPC pair already exposed on `window.api`, an argv builder (`buildArgs`) that already handles `-StartAt` / `-WorkDir` / `-GitCommit` / `-DryRun`, and a main-side input-validation gate in the `pipeline:start` handler. `[VERIFIED: src/main/process-manager.ts, src/main/index.ts, src/shared/ipc.ts]` So three of the four requirements (CTRL-01 START, CTRL-02 STOP, CTRL-04 RESTART) are largely a matter of **building the UI and wiring it to existing IPC**, plus removing the Phase-2 hardcoded `dryRun: true` test value and adding a small set of UI guards.

CTRL-03 PAUSE is the genuinely new, hard problem. `run.ps1`'s step loop (`for ($i=$StartAt; ...)` at L175) **has no sentinel/flag/env check between steps** — I read the whole file; there is no `Test-Path` of any pause file, no env-var poll, nothing run.ps1 currently honors for graceful stop. `[VERIFIED: C:\tmp\autopilot\run.ps1 — grep for Test-Path/while/for found only the step loop and the limit-retry loop]` Inside a step, the `claude -p` call is a single synchronous blocking `cmd /c ... < promptFile` invocation (L253) — PowerShell blocks there until claude's turn fully completes. That blocking call is the structural proof that **mid-step pause is infeasible**: there is no yield point at which run.ps1 could observe a pause request while a claude turn is in flight; the only safe place to stop is the top of the loop, between steps. Therefore Pause requires a *small, backward-compatible* run.ps1 change: a between-steps check for a sentinel file the Electron app writes.

**Primary recommendation:** Build the controls UI and wire START/STOP/RESTART to the **existing** `startPipeline`/`stopPipeline` IPC (fixing the hardcoded `dryRun:true`). For PAUSE, add a between-steps sentinel-file check to run.ps1 (Option A below) — the least-invasive change that preserves the CLI workflow and the no-new-pipeline-format constraint — plus a new `pipeline:pause` IPC that writes/clears that sentinel from main. Add three additive `PipelineStatus` values (`stopping`, `paused`) and one or two additive IPC channels; keep `reducePipeline` pure (now-injected) exactly as it is today. Everything decidable as pure logic (argv construction, StartAt validation, reducer transitions for start/stop/pause intents) is unit-testable under the existing `node` vitest env; only the real tree-kill and the real graceful-pause need a live run.ps1 (out of reach in this headless environment) and are documented as manual/integration checks.

## User Constraints

> **No CONTEXT.md exists for Phase 5** (`.planning/phases/05-pipeline-controls/` contains no `*-CONTEXT.md`). `[VERIFIED: ls]` There are therefore no locked decisions, discretion areas, or deferred ideas from a discuss-phase session to copy verbatim. The constraints below are derived from the project-level locked decisions in PROJECT.md / ROADMAP.md / REQUIREMENTS.md and must be treated with the same authority by the planner.

### Locked Decisions (project-level, from PROJECT.md / ROADMAP.md)
- **UI is a wrapper over run.ps1.** The app spawns `run.ps1` as a child process and tails its output; run.ps1 remains the source of truth. The UI never spawns `claude` directly. `[VERIFIED: PROJECT.md "Process model" + "Key Decisions"]`
- **No new pipeline format.** `steps.txt` line format and run.ps1's contract stay as-is; the CLI-only workflow must keep working. `[VERIFIED: PROJECT.md "No new pipeline format" / Constraints]` — *this directly shapes the Pause design: any run.ps1 change must be additive and a no-op when the sentinel is absent.*
- **Main process owns authoritative state.** Renderer pulls-on-mount then subscribes; reducers are pure. `[VERIFIED: 03-CONTEXT.md "Architectural constraints (locked)"]`
- **Security posture is locked and un-retrofittable.** contextIsolation:true, sandbox:true, nodeIntegration:false, narrow `window.api`. `[VERIFIED: src/main/index.ts:44-49, src/preload/index.ts:51-61]`
- **Stop = full process-tree kill** via `taskkill /PID <pid> /T /F`, never just the immediate child. `[VERIFIED: REQUIREMENTS.md CTRL-02 + src/main/process-manager.ts:73]`
- **Windows 11 / PowerShell 5.1 only** for v1. `[VERIFIED: PROJECT.md Constraints]`

### Claude's Discretion (for the planner / discuss-phase to decide)
- Exact UI layout of the controls (replace the Phase-2 throwaway "Spawn (DryRun)" / "Stop" buttons in `App.tsx` with a real control bar). `[VERIFIED: src/renderer/src/App.tsx:72-80 are explicitly Phase-2 spike buttons]`
- Whether Restart-from-step is a dedicated "Restart from step N" affordance, a context action on a QueuePanel row, or both. (QueuePanel rows already carry `execIndex` — the natural N source. `[VERIFIED: src/renderer/src/components/QueuePanel.tsx:32]`)
- Whether START exposes WorkDir / GitCommit toggles in the UI now, or hardcodes the known WorkDir (`D:\coding\claude-session-manager`) for v1 and defers config to a later phase. (Persisted preferences are explicitly Phase 7. `[VERIFIED: ROADMAP.md Phase 7]`)
- Whether `paused` is surfaced as a distinct status pill color or reuses an existing one.

### Deferred Ideas (OUT OF SCOPE for Phase 5)
- Queue editing (add/delete/reorder) — Phase 6. `[VERIFIED: ROADMAP.md]`
- Persisted preferences / orphan detection on launch — Phase 7. Do not build PID persistence here.
- True line-level streaming run.ps1 patch — v2-deferred. `[VERIFIED: REQUIREMENTS.md v2]`

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| CTRL-01 | Start the pipeline (spawn run.ps1 with configured WorkDir + flags) | `pipeline:start` IPC + `pm.start()` + `buildArgs()` already exist and already pass `-WorkDir`/`-StartAt`/`-GitCommit`/`-DryRun`; Phase 5 builds the UI and removes the hardcoded `dryRun:true`. §CTRL-01, §Code Examples |
| CTRL-02 | Stop the pipeline via full tree-kill (`taskkill /PID <pid> /T /F`) | `pm.stop()` already issues exactly this command and is race-safe (treats "not found"/128 as success); Phase 5 wires a Stop button + a `stopping` status. §CTRL-02 |
| CTRL-03 | Pause = stop AFTER current step (not mid-step) | run.ps1 has **no** between-steps stop check today; least-invasive fix = sentinel-file checked at loop top (Option A) + new `pipeline:pause` IPC. Mid-step infeasible because `claude -p` is one blocking `cmd /c` call (L253). §CTRL-03 |
| CTRL-04 | Restart from a specific step (equiv. `-StartAt N`) | `buildArgs` already emits `-StartAt <N>`; restart = stop-if-running + respawn with `{ startAt: N }`. N maps 1:1 to QueueStep.execIndex. §CTRL-04 |
</phase_requirements>

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| START intent → spawn run.ps1 | **main** (`ProcessManager.start`) | renderer (button → `window.api.startPipeline`) | Only main may spawn child processes (sandboxed renderer). Already built. `[VERIFIED: process-manager.ts:49]` |
| Input validation of start opts (startAt int, workDir string) | **main** (`pipeline:start` handler) | shared (pure validator, optional) | Trust boundary is main; renderer input is untrusted. Validation already present inline. `[VERIFIED: index.ts:100-116]` |
| Argv construction (`-StartAt N` etc.) | **shared** (`buildArgs`, pure) | main (caller) | Pure, already unit-tested; no shell string interpolation. `[VERIFIED: process-manager.ts:15-22, process-manager.test.ts:36-78]` |
| STOP intent → tree-kill | **main** (`ProcessManager.stop`) | renderer (button) | `taskkill /T /F` needs OS access; main only. Already built + tested. `[VERIFIED: process-manager.ts:70-88]` |
| PAUSE intent → write sentinel | **main** (new: write/clear pause file via `node:fs`) | renderer (button) + run.ps1 (reads sentinel between steps) | Renderer is sandboxed; only main touches fs. run.ps1 must gain a between-steps check. |
| Graceful stop-after-step execution | **run.ps1** (between-steps sentinel check) | — | The only safe yield point is the loop top; claude turn is an atomic blocking call. `[VERIFIED: run.ps1:175,253]` |
| RESTART intent → stop+respawn(startAt=N) | **main** (sequence) | renderer (pick N) | Composed from existing stop+start. N from QueuePanel.execIndex. |
| Control-button enable/disable logic | **renderer** (derive from `PipelineState.status`) | main (authoritative status) | Display-only; main remains SoT. `[VERIFIED: StatusBar pulls state on mount, index.ts:96]` |
| New status values (`stopping`,`paused`) | **shared** (`PipelineStatus` union + `reducePipeline`) | main (host instance) | Pure additive type + reducer cases; main holds the live instance. `[VERIFIED: ipc.ts:82, pipeline-state.ts:16]` |

## Current State Inventory (what already exists vs. what Phase 5 must add)

> This is a brownfield phase. Treat this table as the single most important input — it prevents the planner from re-building shipped code.

| Capability | Status | Evidence | Phase 5 action |
|------------|--------|----------|----------------|
| Spawn run.ps1 (no shell, argv array, windowsHide, PID capture) | **BUILT** | `process-manager.ts:49-68`; `spawn(POWERSHELL, buildArgs(opts), {cwd, windowsHide:true, stdio:['ignore','pipe','pipe']})` | Reuse as-is |
| Double-start guard | **BUILT** | `process-manager.ts:50` `if (this.pid != null) return {ok:false,error:'already running'}` + tested `process-manager.test.ts:209-216` | Reuse; also disable Start button in UI when status≠idle/done/error |
| `taskkill /PID <pid> /T /F` tree-kill | **BUILT** | `process-manager.ts:73`; race-safe for "not found"/128 (`:78`); tested `:124-168` | Reuse as-is for STOP |
| `buildArgs` with `-StartAt`/`-WorkDir`/`-GitCommit`/`-DryRun` | **BUILT** | `process-manager.ts:15-22`; tested `:36-78` incl. "no shell metacharacters" `:71-77` | Reuse for START + RESTART (just pass `startAt:N`) |
| `pipeline:start` IPC handler + input validation | **BUILT** | `index.ts:100-117`: validates `startAt` is finite >0 int, `workDir` non-empty string, coerces booleans; resets tracker+queue then `pm.start()` | Reuse; START sends real opts (drop `dryRun:true`) |
| `pipeline:stop` IPC handler | **BUILT** | `index.ts:119` `ipcMain.handle(pipelineStop, () => pm.stop())` | Reuse for STOP |
| `startPipeline` / `stopPipeline` on `window.api` | **BUILT** | `preload/index.ts:24-27`; `ipc.ts:101-102` `Api` | Reuse; bind to real buttons |
| `pipeline:exit` event → tracker/queue update | **BUILT** | `index.ts:20-24`, `process-manager.ts:60-63` | Reuse; UI returns to idle/done/error on exit |
| PipelineState SoT in main + pull-on-mount + subscribe | **BUILT** | `pipeline-tracker.ts`, `index.ts:96`, `StatusBar.tsx:52-56` | Reuse; controls derive enable/disable from `state.status` |
| QueueStep.execIndex (the N for Restart) | **BUILT** | `steps-parser.ts:35-44`, `ipc.ts:62-70` | Reuse as Restart-from-step source |
| `stopping` ParseEvent → `status:'error'` | **BUILT** | `pipeline-state.ts:57-58`, `stdout-parser.ts:11,56` | Reuse; note interaction with explicit Stop (below) |
| Real controls UI (Start/Stop/Pause/Restart) | **MISSING** | `App.tsx:72-80` are Phase-2 throwaway "Spawn (DryRun)"/"Stop" test buttons | **BUILD** a Controls component |
| `pipeline:pause` IPC + sentinel write | **MISSING** | grep: no pause channel in `ipc.ts` | **BUILD** (additive channel + main fs write) |
| run.ps1 between-steps pause check | **MISSING** | `run.ps1:175` loop has no sentinel check | **ADD** (backward-compatible, Option A) |
| `paused` / `stopping` (intent) status values | **PARTIAL** | `PipelineStatus = 'idle'|'running'|'waiting'|'done'|'error'` `[ipc.ts:82]` | **ADD** `'stopping'` and `'paused'` to the union + reducer/UI |

## Per-Requirement Findings

### CTRL-01 — START

**How the renderer triggers a spawn (already wired):** Button → `window.api.startPipeline(opts)` → preload `ipcRenderer.invoke('pipeline:start', opts)` → main `ipcMain.handle('pipeline:start', ...)` validates, calls `tracker.reset()`, `queueStore.reset()` (seeds the queue from `steps.txt`), then `pm.start({dryRun, startAt, workDir, gitCommit})`. `pm.start` spawns powershell with `buildArgs`, captures `child.pid`, attaches stdout/stderr decoders, and registers `child.on('close')` → emits `pipeline:exit`. `[VERIFIED: App→preload→index.ts:100-117→process-manager.ts:49-68]`

**Configured WorkDir + flags to pass:** The known v1 target is `-WorkDir D:\coding\claude-session-manager -GitCommit` (this is exactly how steps.txt's own header invokes the pipeline `[VERIFIED: C:\tmp\autopilot\steps.txt:6-7]`). For v1, the planner may hardcode `workDir: 'D:\\coding\\claude-session-manager'` and `gitCommit: true` in the START handler call (or a UI toggle — discretion). run.ps1 spawns from `cwd: C:\tmp\autopilot` and reads `C:\tmp\autopilot\steps.txt`; `-WorkDir` only tells claude where to work, it does NOT change which steps.txt is read. `[VERIFIED: run.ps1:95-96 reads $dir\steps.txt unconditionally; -WorkDir only injects a "Work in directory:" prompt prefix at run.ps1:229]`

**The one fix required:** `App.tsx:48` calls `startPipeline({ dryRun: true })` — that is the Phase-2 spike. START must call it with real opts (no `dryRun`, real `workDir`, `gitCommit`). `[VERIFIED: src/renderer/src/App.tsx:44-53]`

**New IPC channels needed for START:** **None.** `pipeline:start` (invoke) + `pipeline:state:changed` (push, drives the Running pill) already exist. The UI reflects Running because `pm.start`'s stdout produces `Loaded N step(s). Starting at 1.` → `reducePipeline` `loaded` case → `status:'running'`, pushed via `pipeline:state:changed`. `[VERIFIED: stdout-parser.ts:31, pipeline-state.ts:18-19, pipeline-tracker.ts:34]`

**Guards preventing double-start:** Two layers. (1) Main: `pm.start` returns `{ok:false,error:'already running'}` when `this.pid != null`. `[VERIFIED: process-manager.ts:50]` (2) UI: disable the Start button unless `status ∈ {idle, done, error}`. Note an edge case for the planner: `pm.pid` is the authoritative "is a process alive" signal; `PipelineState.status` is *derived from stdout* and can lag (e.g. it stays `running` until exit). Prefer gating Start on `status` for UX but rely on the main-side `pid` guard for correctness — they are belt-and-suspenders.

### CTRL-02 — STOP

**Exact tree-kill mechanism (already wired):** `pm.stop()` runs `exec(`taskkill /PID ${this.pid} /T /F`)`. `/T` kills the entire tree (children + grandchildren: powershell → cmd → claude/node), `/F` forces. `[VERIFIED: process-manager.ts:70-88]` This is mandatory because run.ps1 spawns claude via `cmd /c "claude -p ... < promptFile"` (L253) and claude itself spawns node/MCP grandchildren — killing only the immediate powershell child would orphan them. `[VERIFIED: run.ps1:253; REQUIREMENTS.md CTRL-02 mandates /T /F]`

**Race conditions — already handled:** `pm.stop` treats `taskkill` errors matching `/not found|128/i` as success (process already exited between the close event and the kill). `[VERIFIED: process-manager.ts:77-82; tested at process-manager.test.ts:139-168]` Two races to keep in mind for the plan: (a) **kill after natural exit** — `child.on('close')` already nulls `this.pid`, so a subsequent stop short-circuits to `{ok:true}` at `:72`; (b) **kill during a step transition** — `/T` snapshots the tree at kill time; any grandchild spawned microseconds later is theoretically missable, but in practice the kill is issued while a single blocking `cmd /c` owns the tree, so the window is negligible. Document as a known low-risk edge, verify by orphan check (below).

**Verifying NO orphaned claude/node grandchildren remain (manual/integration — needs live run):**
```powershell
# After Stop, expect NO rows:
Get-CimInstance Win32_Process |
  Where-Object { $_.Name -in 'claude.exe','node.exe','powershell.exe' -and
                 $_.CommandLine -match 'autopilot|run\.ps1' } |
  Select-Object ProcessId, Name, CommandLine
```
`[ASSUMED — orphan-check command not run in this session; it is the standard Windows process-tree audit]` This cannot run in the current headless environment; it is the integration acceptance check for CTRL-02 (see Validation Architecture).

**How the killed/exited transition reflects in PipelineState:** Two paths converge. (1) When the tree dies, powershell's stdout closes → `child.on('close', code)` fires → `pipeline:exit` → `tracker.onExit(code)`. taskkill-killed processes exit non-zero, so `reducePipeline` `exit` case sets `status:'error'`. `[VERIFIED: process-manager.ts:60-63, pipeline-tracker.ts:27, pipeline-state.ts:60-64]` (2) **Recommended UX delta:** when the *user explicitly* clicks Stop, that is not an error — it's an intentional stop. Today there is no way to distinguish "user stopped" from "step crashed", both land on `status:'error'`. **Recommendation:** add a `stopping` status value set by an explicit-stop intent event so the UI can show "Stopping…/Stopped" rather than a red Error pill. See State Model Deltas.

### CTRL-03 — PAUSE (the hard one)

**Why mid-step pause is infeasible (confirmed from run.ps1 structure):** Each step runs claude as ONE synchronous blocking call:
```powershell
$out = cmd /c "claude -p $modelFlag--output-format text --permission-mode acceptEdits < `"$promptFileWin`"" 2>&1
```
`[VERIFIED: run.ps1:253]` PowerShell does not return from this line until claude's entire turn completes. There is no loop, no poll, no yield point *inside* a step. The only way to stop mid-step is to kill the tree (= Stop, CTRL-02), which throws away the in-flight claude turn (and, with `-GitCommit`, run.ps1 would `reset --hard` that partial work on the next retry anyway `[VERIFIED: run.ps1:240-244]`). Hence **Pause MUST mean "let the current step finish, then stop before the next one."** The UI copy must state this explicitly (e.g. "Pause: finishes the current step, then stops. Mid-step pause isn't possible — use Stop to kill immediately.").

**The blocker:** run.ps1's step loop has **no** between-steps check for any stop/pause signal. `[VERIFIED: run.ps1:175-298 — the `for` loop body has no `Test-Path`/env poll; the only `Test-Path`-free flow control is the limit-retry `while($true)`]` So Pause cannot be implemented without *some* cooperation from run.ps1. The constraint "no new pipeline format / keep CLI workflow intact" `[VERIFIED: PROJECT.md]` means the change must be additive and a no-op when the Electron app isn't driving it.

**Options evaluated:**

| Option | Mechanism | Pros | Cons | Verdict |
|--------|-----------|------|------|---------|
| **(a) Sentinel file checked at loop top** | run.ps1 gains 3 lines: at the top of the `for` body, `if (Test-Path $pauseFile) { Write-Host "Paused by request..."; Remove-Item $pauseFile; break }`. Electron writes `C:\tmp\autopilot\PAUSE` (or similar) on Pause. | Tiny, backward-compatible (absent file = no-op = today's behavior); checked at the exact safe yield point; no new CLI flag; survives the blocking claude call (checked *between* steps); easy to unit-test the parser for the new "Paused" line | Requires editing the production run.ps1 (mitigated: 3 additive lines, no format change); needs a chosen sentinel path both sides agree on | **RECOMMENDED** |
| (b) `-PauseFile <path>` param + check | Same as (a) but the path is a new run.ps1 param the UI passes | Path not hardcoded | Adds a CLI param (closer to "format change"); UI must always pass it; more surface | Rejected — (a) with a fixed well-known path is simpler and equally safe |
| (c) Graceful OS signal (Ctrl-C / CTRL_BREAK to the tree) | Send a console control event instead of a file | No run.ps1 edit | Windows console-control to a `windowsHide:true` detached child is unreliable; PS5.1 `cmd /c` child would receive it mid-claude-turn → kills the turn = same as Stop, NOT graceful; cannot target "after this step" | Rejected — cannot express "after current step"; behaves like Stop |

**Recommendation: Option (a).** Concretely:
- Define the sentinel path once, shared by both sides: `C:\tmp\autopilot\PAUSE` (sibling of run.ps1, inside its own `$dir`).
- **run.ps1 change (3 lines, top of the `for` body, before `$task = ...`):**
  ```powershell
  if (Test-Path (Join-Path $dir "PAUSE")) {
      Write-Host "Paused by request before step $i. Resume with: -StartAt $i" -ForegroundColor Yellow
      Remove-Item (Join-Path $dir "PAUSE") -ErrorAction SilentlyContinue
      break
  }
  ```
  Backward-compatible: when no PAUSE file exists, behavior is byte-identical to today. The `break` exits the loop cleanly → run.ps1 prints `Pipeline complete.` and exits 0 (or add a distinct line — see parser note). It also tells the human exactly how to resume (`-StartAt $i`), which doubles as the Restart hint.
- **Electron side (new):** `pipeline:pause` IPC (invoke) → main writes the empty sentinel file via `node:fs` (in main only — renderer is sandboxed). Optionally a `pipeline:resume`/cancel-pause that deletes the file if the user changes their mind before the current step ends.
- **State:** introduce a `paused` status. The cleanest signal is a new parser marker for the "Paused by request before step N" line → a `pause` ParseEvent → `reducePipeline` sets `status:'paused'`. When run.ps1 then exits 0 after the break, the `exit` case would normally set `done`; the reducer should preserve `paused` over a clean exit (mirror the existing `done`/`error` guard at `pipeline-state.ts:61`). This keeps the reducer pure.

**Important nuance for the planner — Pause is "stop after step + record where to resume".** After a pause, resuming IS Restart-from-step (CTRL-04) with `startAt = N` where N is the step that would have run next. The "Paused by request before step N" line carries N; the UI should offer "Resume from step N". This unifies CTRL-03 and CTRL-04 nicely.

### CTRL-04 — RESTART-FROM-STEP

**How `-StartAt N` is passed:** `buildArgs({startAt:N})` already emits `['-StartAt', String(N)]` as two separate argv items (no shell interpolation). `[VERIFIED: process-manager.ts:18, process-manager.test.ts:53-58]` Restart is therefore: **stop the current run if alive, then `startPipeline({startAt:N, workDir, gitCommit})`.** Since `pm.start` refuses while `pid != null`, the UI/main must `await stopPipeline()` first (or main composes the sequence). Recommendation: do the stop+start sequencing in **main** behind a single `pipeline:restart` intent (or in the renderer with `await stop(); await start({startAt})`) — either works; a main-side sequence is more robust against the renderer being reloaded mid-restart.

**How step N maps to QueueStore execIndex / step numbering — they are identical (1-based), verified:**
- run.ps1 filters steps with `Where-Object { Trim() -ne "" -and -not TrimStart().StartsWith("#") }` then loops `for ($i=$StartAt; $i -le $steps.Count; $i++)`, 1-based. `[VERIFIED: run.ps1:131-132,175]`
- `parseSteps` assigns `execIndex` 1-based to exactly the same filtered set (blank/`#`-comment lines get `execIndex:null`). `[VERIFIED: steps-parser.ts:27-44]`
- So `QueueStep.execIndex === N` ⇔ run.ps1's step `N` ⇔ stdout `=== [N/total] ===` ⇔ `-StartAt N`. The QueuePanel row's `execIndex` is the correct, directly-usable N. `[VERIFIED: 04-RESEARCH.md "The Nth executable line is exactly what stdout === [N/27] === refers to"]`
- `reduceQueue` already marks steps with `execIndex < startAt` as `skipped` on the `loaded{startAt}` event — so a Restart-from-N visually greys out 1..N-1 for free. `[VERIFIED: queue-state.ts:49-61]`

**UX implication:** Restart = (stop current if running) + (respawn with `-StartAt N`). N is chosen from a QueuePanel row (its `execIndex`) or a numeric input. Validate N as an integer in `[1, total]` (total from `QueueState.total`). `[VERIFIED: queue-state.ts:8-10 total = exec count]`

## State Model Deltas

Keep `reducePipeline` pure (now-injected) — no change to its signature. `[VERIFIED: pipeline-state.ts:16, pipeline-tracker.ts:32]`

**Recommended additive changes to `src/shared/ipc.ts`:**
```ts
// PipelineStatus union — ADD 'stopping' and 'paused' (additive; no removals)
export type PipelineStatus =
  'idle' | 'running' | 'waiting' | 'stopping' | 'paused' | 'done' | 'error'
```
- `stopping` — set when the user clicks Stop (an explicit-intent event), distinguishing user-stop from crash-error in the UI. On `pipeline:exit` after a user stop, resolve to a terminal state (e.g. back to `idle`, or a transient "stopped" then `idle`). The planner decides the exact terminal; the key is the UI shows "Stopping…" not red "ERROR".
- `paused` — set by the new `pause` ParseEvent (parsed from "Paused by request before step N"). Persist `paused` across the subsequent clean exit (guard like the existing `done`/`error` branch at `pipeline-state.ts:61`).

**No change needed** to `PipelineState`'s fields for the minimal version — `current`/`total`/`task` already carry the "next step is N" context (after pause, `current` is the last step that ran). If the planner wants an explicit "resume target", add an optional `resumeStep: number | null` field (additive). Recommended but not required.

**New ParseEvent(s)** in `stdout-parser.ts` (additive union members):
- `{ kind: 'paused'; step: number }` ← matches `/^\s*Paused by request before step (\d+)\./`
- (Optional) keep using the existing `stopping` event for crash/stop; the *intent* `stopping` status is set by the IPC handler, not the parser. Be careful: the existing `RE_STOPPING = /Stopping\.$/` already maps run.ps1's "...Stopping." crash lines to `status:'error'`. `[VERIFIED: stdout-parser.ts:25,56, pipeline-state.ts:57]` Don't let the new graceful-pause line match it — the pause line ends in a resume hint, not "Stopping.", so they won't collide. Verify with a parser test.

**New IPC channels** (additive to `IpcChannels`):
| Channel | Direction | Purpose |
|---------|-----------|---------|
| `pipeline:pause` | invoke (renderer→main) | main writes the PAUSE sentinel file; returns `{ok}` |
| `pipeline:resume-cancel` (optional) | invoke | main deletes the PAUSE sentinel if the user un-pauses before the step ends |
| `pipeline:restart` (optional) | invoke `{startAt:N}` | main does stop→start(startAt:N) as one robust sequence |

START/STOP need **no** new channels (reuse `pipeline:start` / `pipeline:stop`). Add matching `Api` methods in `ipc.ts` + preload (`pausePipeline()`, optionally `restartPipeline(n)`), exposed via the existing narrow bridge + `sub<T>` pattern. `[VERIFIED: preload/index.ts:21-49]`

## Security

| Concern | Control | Status |
|---------|---------|--------|
| No shell string injection of paths/step N | `spawn(exe, argvArray)` (not `exec` of a string), and `buildArgs` pushes flag values as discrete array items — PowerShell never sees a concatenated command line | **Already enforced** `[VERIFIED: process-manager.ts:52, test "passes no shell metacharacters" :71-77]` |
| StartAt integer validation | main handler coerces: `typeof startAt==='number' && isFinite && >0 ? Math.floor : undefined` | **Already enforced** `[VERIFIED: index.ts:103-108]`. For Restart also clamp upper bound to `QueueState.total` (add) |
| workDir validation | main handler accepts only non-empty string | **Present**; consider tightening to an allowlist or `path.isAbsolute` for defense-in-depth (additive) `[VERIFIED: index.ts:109-112]` |
| Pause sentinel path | Hardcode the path in **main** (`Join-Path('C:\\tmp\\autopilot','PAUSE')`); never accept a renderer-supplied path | **To build** — do NOT let the renderer pass a file path (path-traversal risk) |
| Renderer can't spawn/kill/write files directly | sandbox:true, contextIsolation:true, nodeIntegration:false; renderer only sees `window.api`; all spawn/kill/fs runs in main | **Locked** `[VERIFIED: index.ts:44-49, preload exposes only the typed Api]` |
| `taskkill` PID is an integer from main, never renderer text | `this.pid` is captured from `child.pid` in main | **Already enforced** `[VERIFIED: process-manager.ts:56,73]` |

**ASVS-relevant categories for this phase:** V5 Input Validation (StartAt/workDir/N — handled in main, the trust boundary) and V1/V10 (process/command execution: argv arrays not shell strings — handled). No auth/session/crypto surface in this phase. `[ASSUMED — ASVS mapping from training; the concrete controls above are VERIFIED in code]`

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Killing the process tree | A manual walk of child PIDs + per-PID `process.kill` | `taskkill /PID <pid> /T /F` (already wired) | `/T` handles the full grandchild tree atomically; manual walks race against newly-spawned MCP/node children |
| Spawning powershell safely | String-concatenated command + `exec` | `spawn(exe, argvArray)` + existing `buildArgs` | Eliminates shell-injection; already tested |
| Stdout line parsing for the new pause marker | A second parser | Extend the existing `parseLine` in `stdout-parser.ts` | One grammar, one test file; QueueStore + PipelineTracker both consume it |
| "Is it running?" tracking | Polling tasklist | The existing `pm.pid` field + `pipeline:exit` event | Already authoritative in main |
| Graceful mid-step pause | Console-control signals / thread interrupts | Between-steps sentinel file (Option A) | Mid-step is structurally impossible; sentinel is the only clean, backward-compatible yield point |

## Common Pitfalls

### Pitfall 1: Re-implementing already-shipped spawn/kill/IPC
**What goes wrong:** Plan creates a new ProcessManager method or new start/stop channels.
**Why:** Phase 2's work isn't obvious from the requirement text.
**Avoid:** START/STOP/RESTART reuse `pipeline:start`/`pipeline:stop` + `buildArgs`. Only PAUSE adds surface. See Current State Inventory.

### Pitfall 2: Treating user-Stop as an Error
**What goes wrong:** Clicking Stop shows a red ERROR pill because taskkill exits non-zero → `reducePipeline` `exit` → `error`. `[VERIFIED: pipeline-state.ts:62-64]`
**Avoid:** Set a `stopping` status on the explicit-stop intent (in the stop handler/UI) so the exit that follows is interpreted as an intentional stop, not a crash.

### Pitfall 3: Expecting Pause to work without touching run.ps1
**What goes wrong:** Plan assumes a flag/env/file run.ps1 already honors. It does not — verified. Pause silently does nothing.
**Avoid:** Plan MUST include the 3-line additive run.ps1 change (Option A) as an explicit task, with a test that the new "Paused by request before step N" line parses.

### Pitfall 4: Off-by-one between step N and execIndex
**What goes wrong:** Using a physical line number or a 0-based index for `-StartAt`.
**Avoid:** Both run.ps1 and `parseSteps` are 1-based over the *filtered* (non-blank, non-`#`) set. `QueueStep.execIndex` is the exact N. `[VERIFIED: run.ps1:175, steps-parser.ts:35]`

### Pitfall 5: Restart while still running
**What goes wrong:** `pm.start` refuses (`already running`) if you respawn without stopping first.
**Avoid:** Restart = `await stop()` (or confirm exit) *then* `start({startAt})`. Compose in main for robustness against renderer reload. `[VERIFIED: process-manager.ts:50]`

### Pitfall 6: Pause sentinel left behind
**What goes wrong:** A stale `PAUSE` file from a prior session causes the next run to pause at step 1 immediately.
**Avoid:** run.ps1 `Remove-Item`s the sentinel when it honors it (in Option A's snippet); ALSO have main delete any stale `PAUSE` on `pipeline:start` (defensive). Add this to the start handler.

### Pitfall 7: Headless test environment can't run Electron/visual checks
**What goes wrong:** Plan adds jsdom/visual tests that can't run here (vitest env is `node`; no display server). `[VERIFIED: vitest.config.ts:6 environment:'node']`
**Avoid:** Keep all *automated* tests pure (`src/shared` + mocked `src/main`). Mark live tree-kill + live graceful-pause as manual/integration acceptance checks. See Validation Architecture.

## Code Examples

### START with real opts (replace the Phase-2 spike call)
```ts
// renderer — Controls component
// Source: matches existing window.api shape (preload/index.ts:24, ipc.ts:101)
await window.api.startPipeline({
  workDir: 'D:\\coding\\claude-session-manager', // or from UI/config
  gitCommit: true,
})
// status pill flips to RUNNING via pipeline:state:changed when run.ps1 emits "Loaded N step(s)..."
```

### RESTART-from-step (stop, then respawn with -StartAt N)
```ts
// N comes from a QueuePanel row's execIndex (1-based) — ipc.ts:62
async function restartFrom(n: number) {
  await window.api.stopPipeline()                 // taskkill /T /F (race-safe)
  await window.api.startPipeline({ startAt: n, workDir, gitCommit })
}
```

### PAUSE — new IPC + main sentinel write (Option A)
```ts
// ipc.ts (additive)
export const IpcChannels = { /* ...existing... */, pipelinePause: 'pipeline:pause' } as const
export interface Api { /* ...existing... */ pausePipeline: () => Promise<{ ok: boolean }> }

// main/index.ts (additive handler — hardcoded path, never from renderer)
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
const PAUSE_FILE = join('C:\\tmp\\autopilot', 'PAUSE')
ipcMain.handle(IpcChannels.pipelinePause, () => {
  try { writeFileSync(PAUSE_FILE, ''); return { ok: true } }
  catch (e) { return { ok: false, error: String(e) } }
})
```

### run.ps1 — 3-line additive pause check (top of the for-body, before `$task = ...`)
```powershell
# Source: insert at run.ps1:176 (start of the `for` body)
if (Test-Path (Join-Path $dir "PAUSE")) {
    Write-Host "Paused by request before step $i. Resume with: -StartAt $i" -ForegroundColor Yellow
    Remove-Item (Join-Path $dir "PAUSE") -ErrorAction SilentlyContinue
    break
}
```

### New parser case for the pause line
```ts
// stdout-parser.ts (additive)
const RE_PAUSED = /^\s*Paused by request before step (\d+)\./
// ...in parseLine, BEFORE the unanchored RE_STOPPING check:
if ((m = line.match(RE_PAUSED))) return { kind: 'paused', step: Number(m[1]) }
```

### reducer case (pure)
```ts
// pipeline-state.ts (additive case)
case 'paused':
  return { ...s, status: 'paused', current: e.step, resumeAt: null }
// and guard the exit case so a clean exit after pause stays 'paused':
case 'exit':
  if (s.status === 'done' || s.status === 'error' || s.status === 'paused')
    return { ...s, exitCode: e.code }
  // ...existing 0→done / nonzero→error
```

## Validation Architecture

> Nyquist validation is ENABLED (`config.json workflow.nyquist_validation:true`). `[VERIFIED]`

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 3.2.6 `[VERIFIED: package.json]` |
| Config file | `vitest.config.ts` — `environment:'node'`, include `src/shared/**/*.test.ts` + `src/main/**/*.test.ts` `[VERIFIED]` |
| Quick run command | `npx vitest run src/shared/pipeline-state.test.ts src/main/process-manager.test.ts` |
| Full suite command | `npm test` (`vitest run`) |
| Type gate | `npm run typecheck` (node + web tsc) `[VERIFIED: package.json]` |

### What is PURELY unit-testable (automated, runs headless)
| Behavior | Test type | Command | File |
|----------|-----------|---------|------|
| `buildArgs({startAt:N})` → `['-StartAt','N']`, no shell metachars | unit (pure) | `npx vitest run src/main/process-manager.test.ts` | exists; extend if needed |
| StartAt/N validation (int >0, ≤ total, reject NaN/neg/float) | unit | add `src/shared/*` validator test or main handler test | new |
| `reducePipeline` `paused` case → `status:'paused'`, `current:N` | unit (pure) | `npx vitest run src/shared/pipeline-state.test.ts` | extend |
| `reducePipeline` exit-after-pause keeps `paused` | unit (pure) | same | extend |
| `stopping` intent status not clobbered to `error` by user-stop exit (if implemented via reducer) | unit (pure) | same | extend |
| `parseLine` recognizes "Paused by request before step N" → `{kind:'paused',step:N}` and does NOT match `RE_STOPPING` | unit (pure) | `npx vitest run src/shared/stdout-parser.test.ts` | extend |
| `reduceQueue` on `loaded{startAt:N}` marks 1..N-1 `skipped` (restart visual) | unit (pure) | `npx vitest run src/shared/queue-state.test.ts` | exists `[VERIFIED: queue-state.ts:49-61]` |
| `pipeline:start` handler clears stale PAUSE + validates opts | unit (mock fs + pm) | `src/main/index` handler test or extracted pure fn | new |
| `pause` handler writes sentinel to the hardcoded path only | unit (mock `node:fs`) | new main test | new |
| Double-start guard returns `{ok:false}` | unit | `process-manager.test.ts:209` | exists |
| `stop` issues `taskkill /PID <pid> /T /F`, race-safe | unit (mock exec) | `process-manager.test.ts:124-168` | exists |

### What needs INTEGRATION / manual (cannot run in this headless env — no display server, no live run.ps1 here)
| Observable signal that proves it works | Requirement | How (manual, on a Windows box with run.ps1) |
|----------------------------------------|-------------|---------------------------------------------|
| Clicking Start spawns powershell and the RUNNING pill appears with "Loaded N step(s)" in the live pane | CTRL-01 | `npm run dev`, click Start, observe StatusBar + pane |
| After Stop, the orphan-check query returns ZERO claude/node/powershell rows tied to autopilot | CTRL-02 | run the `Get-CimInstance Win32_Process` query above |
| Stop during a step terminates within ~1s, UI shows Stopping/Stopped (not crash-Error) | CTRL-02 | start a real step, click Stop, watch pill |
| Clicking Pause lets the current step finish, then run.ps1 prints "Paused by request before step N" and exits 0; pill shows PAUSED | CTRL-03 | start a multi-step run, click Pause mid-step, wait for step end |
| After Pause, "Resume from step N" respawns with `-StartAt N` and steps 1..N-1 show `skipped` | CTRL-03+04 | click Resume/Restart |
| Restart-from-step K greys 1..K-1 and the run begins at K | CTRL-04 | pick a QueuePanel row, Restart |

### Sampling Rate
- **Per task commit:** quick run (the touched `src/shared` + `process-manager` tests) + `npm run typecheck` (executor's per-task `tsc --noEmit` gate already in steps.txt L92).
- **Per wave / phase merge:** `npm test` full suite green.
- **Phase gate:** full suite green + the manual integration checklist above executed once on a real Windows session before `/gsd-verify-work` (document results; mark DEFERRED honestly if no live run is possible, per run.ps1 headless contract).

### Wave 0 Gaps
- [ ] Extend `src/shared/stdout-parser.test.ts` — `paused` marker + non-collision with `RE_STOPPING`.
- [ ] Extend `src/shared/pipeline-state.test.ts` — `paused` case + exit-after-pause + (if used) `stopping` intent.
- [ ] New main test for the `pause` handler (mock `node:fs`) + stale-PAUSE clear on start.
- [ ] (If a shared validator is extracted) new `startAt`/N bounds validation test.
- [ ] No framework install needed — Vitest + node env already cover `src/shared/**` and `src/main/**`. `[VERIFIED]`

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| `C:\tmp\autopilot\run.ps1` | All CTRL-* (the controlled process) | ✓ | — | none (the app's whole purpose) `[VERIFIED: read]` |
| `C:\tmp\autopilot\steps.txt` | Restart N source, queue seed | ✓ (27 exec steps) | — | empty queue degrade `[VERIFIED: read]` |
| `powershell.exe` (WindowsPowerShell v1.0) | spawn run.ps1 | ✓ (path resolved in PM) | 5.1 | none `[VERIFIED: process-manager.ts:13]` |
| `taskkill` | tree-kill | ✓ (Windows builtin) | — | none |
| Vitest (node env) | unit tests | ✓ | 3.2.6 | — `[VERIFIED]` |
| Live Electron window / display server | manual CTRL-* integration checks | ✗ (headless session) | — | manual run on a real Windows desktop; pure unit tests cover logic |
| Editable run.ps1 (for Pause Option A) | CTRL-03 | ✓ (writable, plan must edit it) | — | none — Pause cannot work without it |

**Missing with no fallback in THIS environment:** live Electron/visual verification and a real run.ps1 execution — both require an interactive Windows desktop. Logic is fully unit-testable; live behavior is a manual phase-gate check.

## State of the Art

| Old Approach | Current Approach | Why |
|--------------|------------------|-----|
| Phase-2 throwaway "Spawn (DryRun)" button | Real Start with `{workDir, gitCommit}` | DryRun was a spike to validate streaming `[VERIFIED: App.tsx:48]` |
| User-stop indistinguishable from crash (both `error`) | Add `stopping` intent status | Better UX; avoids false-alarm red pill |
| No graceful pause possible | Between-steps sentinel (Option A) + `paused` status | The only structurally-sound stop-after-step |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The orphan-check `Get-CimInstance` query reliably surfaces leftover claude/node/powershell after Stop | CTRL-02 | Low — standard Windows audit; if claude spawns under a different image name, widen the filter. Verify on first live run. |
| A2 | run.ps1 is editable and the 3-line Option-A change is acceptable to the project owner | CTRL-03 | Medium — if run.ps1 is treated as frozen, Pause must be descoped or re-discussed. The change is additive/no-op; recommend confirming in discuss-phase. |
| A3 | v1 START should hardcode `workDir=D:\coding\claude-session-manager`, `gitCommit=true` | CTRL-01 | Low — matches steps.txt header; if a UI toggle is wanted instead, it's a UI-only delta. Flag for discuss. |
| A4 | ASVS V5/V1 are the relevant categories (no auth/crypto surface here) | Security | Low — phase has no auth/session/crypto; concrete controls are code-verified regardless. |
| A5 | A clean `break` after pause makes run.ps1 exit 0 and print "Pipeline complete." | CTRL-03 | Low — `break` exits the `for`, then control falls to L300-301; verify the reducer keeps `paused` over the trailing exit-0 (covered by a unit test). |

## Open Questions

1. **Is editing run.ps1 acceptable, or is it frozen?** (A2)
   - Known: Pause is impossible without a between-steps check; run.ps1 has none today.
   - Unclear: project owner's tolerance for a 3-line additive edit to the production script.
   - Recommendation: surface in discuss-phase; the change is backward-compatible (no-op without the sentinel). If frozen, descope CTRL-03 to "Stop only" with explicit UI copy.

2. **Terminal state after explicit Stop:** should the pill settle on `idle` or a transient "stopped"?
   - Recommendation: `stopping` → on exit → `idle` (clean slate for the next Start). Planner's call.

3. **Should Restart be a main-composed `pipeline:restart` or renderer-sequenced stop+start?**
   - Recommendation: main-composed for robustness against renderer reload mid-restart; either is acceptable.

## Sources

### Primary (HIGH confidence — read in this session)
- `C:\tmp\autopilot\run.ps1` — `-StartAt` param (`[int]$StartAt=1`, L23), step filter (L131-132), 1-based loop (L175), blocking `cmd /c claude` (L253), git reset-before-retry (L240-244), no between-steps sentinel check (whole file), exit/complete (L300-301).
- `C:\tmp\autopilot\steps.txt` — 27 executable steps; launch invocation `-WorkDir D:\coding\claude-session-manager -GitCommit` (L6-7).
- `src/main/process-manager.ts` — `buildArgs` (15-22), spawn+PID+double-start guard (49-68), `taskkill /T /F` race-safe stop (70-88).
- `src/main/index.ts` — `pipeline:start` validation (100-117), `pipeline:stop` (119), send→tracker/queue wiring (12-25), before-quit stop (123-125).
- `src/shared/ipc.ts` — `IpcChannels`, `PipelineStartOpts`, `PipelineStatus`/`PipelineState`, `Api` (whole file).
- `src/shared/pipeline-state.ts` — pure `reducePipeline` + cases incl. `stopping`/`exit` (whole file).
- `src/shared/stdout-parser.ts` — `ParseEvent` union, markers, `RE_STOPPING` last-checked ordering (whole file).
- `src/shared/steps-parser.ts` / `src/shared/queue-state.ts` — 1-based execIndex; `loaded{startAt}`→skipped (queue-state 49-61).
- `src/preload/index.ts` — narrow `window.api`, `sub<T>` helper.
- `src/renderer/src/App.tsx` — Phase-2 spike buttons + `startPipeline({dryRun:true})` to replace.
- `src/renderer/src/components/{StatusBar,QueuePanel}.tsx` — pull-on-mount+subscribe pattern; `execIndex` per row.
- `.../02-.../EMPIRICAL-FINDINGS.md` — pipe is UTF-8 no BOM, ANSI stripped, exit 0 on clean DryRun, per-`Write-Host` chunking.
- `.../03-.../CONTEXT.md`, `.../04-.../04-RESEARCH.md` — locked architecture (main SoT, pure reducers, no chokidar) + execIndex↔stdout N proof.
- `package.json`, `vitest.config.ts`, `.planning/config.json` — Vitest 3.2.6 node-env, nyquist enabled, no jsdom.

### Tertiary (LOW — flagged)
- Orphan-check command (A1) and ASVS mapping (A4) — standard knowledge, not executed/verified in this session.

## Metadata

**Confidence breakdown:**
- Current-state inventory (what's already built): **HIGH** — every claim grounded in read source + existing tests.
- START/STOP/RESTART wiring: **HIGH** — IPC + ProcessManager + buildArgs verified present and tested.
- PAUSE mechanism: **HIGH on the diagnosis** (run.ps1 has no sentinel; mid-step infeasible — both verified from source), **MEDIUM on the prescription** (Option A is the clear best choice but requires owner sign-off to edit run.ps1 — see A2/Q1).
- State-model deltas & tests: **HIGH** — additive, pure, mirror existing patterns.

**Research date:** 2026-06-22
**Valid until:** ~2026-07-22 (stable; tied to local run.ps1/source which only change via this project's own phases)
