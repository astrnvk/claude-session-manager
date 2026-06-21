# Architecture Patterns

**Domain:** Electron desktop control panel wrapping a Windows PowerShell orchestrator (`run.ps1`)
**Researched:** 2026-06-21
**Overall confidence:** HIGH (verified against Electron docs via Context7, chokidar docs, and direct inspection of the actual `C:\tmp\autopilot\run.ps1` + state/log layout)

---

## Critical Reality Check (read this first)

Two findings from inspecting the *actual* `run.ps1` reshape the whole architecture. The requirements in PROJECT.md assume a streaming, machine-readable pipeline. It is neither today. Confront this before drawing boxes.

### Finding 1 — Per-step log files are written ATOMICALLY at step end, not streamed

In `run.ps1` (lines 215-221) each claude step runs as:

```powershell
$out = cmd /c "claude -p ... < prompt.txt" 2>&1   # blocks until step DONE
$outStr = ($out | Out-String)
Write-Host $outStr                                  # console gets it all at once
$outStr | Out-File -FilePath $logFile -Encoding utf8 # log written once, at end
```

The output is buffered in memory for the *entire* claude session, then `Write-Host`'d and written to `stepNN.log` in one shot. **There is no incremental log file to tail during a step.** `logs/exec16.log` materializes only after step 16 finishes. Tailing log files therefore gives you *completed* steps, not the *running* one.

Implication: the live stream the UI needs comes from the **child process stdout of `run.ps1` itself** (which prints `Write-Host` banners, the rate-limit waits, and — once a step ends — its whole output), NOT from tailing per-step `.log` files. Log-file tailing is the right tool for the **History panel** (re-reading finished runs), not for the live view.

There are two ways forward; pick one in roadmap:
- **(A) Wrap-and-tail-stdout (recommended for v1, zero changes to run.ps1):** Spawn `run.ps1`, parse its stdout line-stream. You get live banners + countdown + completed step bodies. You do NOT get token-by-token streaming of an in-flight claude turn (run.ps1 buffers it).
- **(B) Patch run.ps1 to stream (recommended fast-follow):** Replace `cmd /c ... | Out-String` with a streamed invocation (`Start-Process -RedirectStandardOutput`, or `claude ... | Tee-Object -FilePath $logFile`) so the log file grows live AND stdout streams live. Then both stdout-tail and file-tail show in-flight output. This is a ~10-line change but it touches the production orchestrator, so gate it behind validation.

**Recommendation:** Build v1 on (A). It satisfies "real-time streaming of log output" at step granularity with no risk to the production pipeline. Schedule (B) as a follow-up once the UI is trusted, to get sub-step (token-level) streaming.

### Finding 2 — Rich status lives in console text, not a machine-readable state file

State on disk is coarse: `state/NN.DONE` marker files containing `ok` (see `state/16.DONE`...`29.DONE`). That tells you which steps completed, nothing about *running*, *error*, or *rate-limit countdown*. The interesting status — `"=== [3/7] @opus /gsd-plan ==="`, `"Usage limit hit ... Waiting 47 min, resume ~14:30"`, `"claude exited 1 ... Stopping"` — exists ONLY as colored `Write-Host` lines on stdout.

Implication: the UI's status model (Waiting / Running / Limit Hit / Done / Error, the "step 3 of 7" progress, the countdown) must be **derived by parsing run.ps1's stdout lines** against known markers. This parser is a load-bearing component, not an afterthought. The markers to anchor on (all stable strings in run.ps1):

| UI state | stdout marker (regex anchor) |
|----------|------------------------------|
| Step started + progress | `^=== \[(\d+)/(\d+)\] (.+) ===$` |
| Model routing | `^\s*\[model: (opus\|sonnet\|haiku)\]` |
| Shell passthrough step | `^\s*\[shell\] (.+)$` |
| Rate-limit hit + resume time | `Usage limit hit at step (\d+).*Waiting (\d+) min, resume ~(\d+:\d+)` |
| Hard error (pipeline stops) | `claude exited (\d+) at step (\d+) \(not a limit\)` |
| Step committed (done signal) | `^\s*Committed step (\d+)\.` + presence of `state/NN.DONE` |
| Pipeline loaded | `^Loaded (\d+) step\(s\)` |

Cross-check the stdout parse against `state/*.DONE` files (authoritative for "done") and `steps.txt` (authoritative for the queue). Treat stdout as the *event stream*, state files as the *source of truth for completion*.

---

## Recommended Architecture

Three-layer Electron app. The dividing principle: **anything touching the OS (spawn, fs, taskkill, suspend, native toast) lives in main; the renderer is a pure view over a typed state object pushed from main.**

```
┌──────────────────────────────────────────────────────────────────┐
│ RENDERER (Chromium, React)            contextIsolation: true       │
│  - Components: StatusBar, QueuePanel, LiveLog, HistoryPanel,        │
│    AddStepForm, Controls(Start/Pause/Stop/RestartAt)               │
│  - Zustand store: mirrors PipelineState pushed from main           │
│  - NO node access. Talks only through window.api (preload bridge)  │
└──────────────────────────────────────────────────────────────────┘
            ▲  events (main→renderer)         │  commands (renderer→main)
            │  pipeline:state, log:chunk,      │  pipeline:start/pause/stop,
            │  step:event, toast (optional)    │  queue:add/delete/reorder,
            │                                   │  history:list/read
┌───────────┴───────────────────────────────────┴───────────────────┐
│ PRELOAD (contextBridge)  — the ONLY surface the renderer sees       │
│  window.api = { startPipeline(opts), pause(), stop(), restartAt(n), │
│    onState(cb), onLogChunk(cb), addStep(s), reorder(...), ... }     │
└────────────────────────────────────────────────────────────────────┘
                                   │ ipcMain.handle / webContents.send
┌──────────────────────────────────┴─────────────────────────────────┐
│ MAIN (Node.js)                                                       │
│  ┌────────────────┐  ┌──────────────┐  ┌────────────────────────┐   │
│  │ ProcessManager │  │ StdoutParser │  │ QueueStore (steps.txt)  │   │
│  │ spawn run.ps1  │─▶│ lines→events │─▶│ read/write/reorder      │   │
│  │ pause/resume   │  │ →PipelineState│  └────────────────────────┘   │
│  │ stop (taskkill)│  └──────────────┘  ┌────────────────────────┐   │
│  └───────┬────────┘                    │ StateWatcher (chokidar) │   │
│          │ child.stdout 'data'         │ watch state/*.DONE      │   │
│          ▼                             │ + logs/ for History     │   │
│   line buffer (split on \n)            └────────────────────────┘   │
│  ┌─────────────────────────────────────────────────────────────┐    │
│  │ AppState (single source of truth) → debounced push to renderer│   │
│  │ persisted to userData/session.json on every change           │    │
│  └─────────────────────────────────────────────────────────────┘    │
│   NativeToast (Electron Notification, main process)                 │
└─────────────────────────────────────────────────────────────────────┘
        │ child_process.spawn                  │ reads/writes
        ▼                                       ▼
  powershell.exe -File run.ps1          C:\tmp\autopilot\{steps.txt,
   └─ cmd /c claude -p ...               state\*.DONE, logs\*.log}
       └─ node (claude CLI)
```

### Component Boundaries

| Component | Process | Responsibility | Talks to |
|-----------|---------|----------------|----------|
| **ProcessManager** | main | `spawn('powershell.exe', ['-NoProfile','-File','run.ps1', ...])`; own the child handle; pause/resume/stop; track PID for taskkill | StdoutParser, AppState |
| **StdoutParser** | main | Line-buffer child stdout; match markers → typed events; compute PipelineState (current step, total, status, countdown) | ProcessManager, QueueStore, AppState |
| **QueueStore** | main | Parse `steps.txt` into structured steps (model marker, prompt, type); serialize back on add/delete/reorder; preserve comments/format | filesystem, IPC handlers |
| **StateWatcher** | main | chokidar-watch `state/` for `*.DONE` (authoritative completion) and `logs/` for History | AppState |
| **AppState** | main | Single in-memory `PipelineState`; debounced `webContents.send('pipeline:state', ...)`; persist to `session.json` | everything; renderer |
| **NativeToast** | main | Windows toast on rate-limit resume (Electron `Notification`) | AppState |
| **Preload bridge** | preload | Expose typed `window.api`; the security boundary | renderer ↔ ipcMain |
| **Renderer store** | renderer | Zustand store mirroring PipelineState; components subscribe | preload only |

### Data Flow Direction

- **Commands flow down** (renderer → preload → `ipcMain.handle` → ProcessManager/QueueStore). Use `ipcRenderer.invoke`/`ipcMain.handle` for request/response (start returns ok/err, addStep returns new queue).
- **State and logs flow up** (main → `webContents.send` → `ipcRenderer.on` → preload callback → Zustand). One-way push for the live stream.
- **The renderer never reads the filesystem or spawns anything.** It cannot, with `contextIsolation: true` and `nodeIntegration: false` — which is the correct, secure default (HIGH confidence, Electron security docs).

---

## Answers to the Seven Architectural Questions

### 1. Main vs renderer split — what goes where

**Main (Node):** ALL of it that matters — child process spawn/control, fs (steps.txt, state, logs), chokidar watchers, stdout parsing, the canonical state object, native toasts, persistence. **Renderer (React):** rendering and user input only. Rule of thumb: if it imports `child_process`, `fs`, `chokidar`, or a native addon, it is main. The renderer gets a typed, already-computed `PipelineState` and emits intent ("start", "addStep"). This keeps the security boundary clean and means the UI can crash/reload without losing the pipeline (the child is owned by main).

### 2. IPC pattern for streaming stdout → renderer

Use **`webContents.send` + `ipcRenderer.on`** for the log stream, exposed via `contextBridge` (Context7-verified pattern). The classic idiom:

```js
// preload.js
contextBridge.exposeInMainWorld('api', {
  onLogChunk: (cb) => ipcRenderer.on('log:chunk', (_e, chunk) => cb(chunk)),
  onState:    (cb) => ipcRenderer.on('pipeline:state', (_e, s) => cb(s)),
  start: (opts) => ipcRenderer.invoke('pipeline:start', opts),
  // ...
});
// main.js
child.stdout.on('data', (buf) => {
  const text = buf.toString();
  win.webContents.send('log:chunk', text);   // raw stream for LiveLog
  parser.feed(text);                          // → may webContents.send('pipeline:state', ...)
});
```

For commands that need a reply (start/stop/addStep/reorder), use **`ipcRenderer.invoke` ↔ `ipcMain.handle`** (promise-based, returns success/error).

**Backpressure / volume caveat (MEDIUM):** claude output arrives in a burst when a step ends (Finding 1), then nothing during the wait. Bursts of many lines at once can flood IPC and the React render loop. Mitigations: (a) send raw chunks to the LiveLog as-is but **batch/debounce the `pipeline:state` recompute** (e.g. 50-100ms) so the status UI doesn't thrash; (b) cap the in-memory LiveLog buffer in the renderer (ring buffer, e.g. last 5-10k lines) and virtualize the scroll list. `MessageChannelMain`/`MessagePort` (also Context7-documented) is the heavier-duty option for true high-throughput streaming, but for this app's burst-then-idle pattern, `webContents.send` with debounced state is simpler and sufficient. Reserve MessagePort for if/when you patch run.ps1 to true token streaming (Finding 1B).

### 3. Tailing log files — fs.watch vs chokidar vs polling

**Use chokidar** (HIGH confidence). `fs.watch` on Windows is notoriously flaky (missed events, duplicate events, no recursive on some setups); chokidar normalizes this and is the de-facto standard. But note the scope from Finding 1:

- **Live view does NOT tail log files** — it tails `run.ps1`'s stdout. Don't build live streaming on file-watching; the files don't grow incrementally per-step.
- **chokidar is for:** (a) watching `state/*.DONE` to confirm completion authoritatively, and (b) the **History panel** — list and read finished `logs/*.log`.
- **Config that matters here:** set `awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 }` because run.ps1 writes each log in one `Out-File` then appends a `[exit ...]` line — awaitWriteFinish coalesces these into one stable event. Default `usePolling: false` is correct for local disk; only flip to polling for network drives (not your case). (chokidar docs, HIGH.)
- If you go with Finding 1B (patched run.ps1 streaming to log via Tee-Object), then file-tailing the *current* log becomes viable as a redundant live source — but stdout-tail is still simpler. Don't build both for v1.

### 4. Pause / resume / stop the PowerShell child

This is the hardest Windows-specific problem and deserves explicit design (HIGH confidence on the constraints).

- **Windows has no SIGSTOP/SIGCONT.** Unix-style pause doesn't exist. `child.kill('SIGSTOP')` is a no-op/incorrect on Windows.
- **The process is a tree:** `powershell.exe` → `cmd /c` → `claude` (node) → possibly more. Acting on the run.ps1 PID alone won't touch the in-flight claude. Any control action must target the **tree**.

**Stop (supported, recommended):**
```js
const { exec } = require('child_process');
exec(`taskkill /PID ${child.pid} /T /F`);  // /T = tree, /F = force
```
`child.kill()` alone leaves the `cmd`/`claude` grandchildren orphaned. Always `taskkill /T /F` (verified pattern). After stop, the partially-done step's log won't be written (run.ps1 writes at step end), so mark that step `stopped` in your own state and rely on `state/*.DONE` for what actually completed.

**Pause / resume — three honest options, in order of preference:**

1. **Pause-at-step-boundary (recommended for v1, robust):** Don't suspend mid-claude. Instead, intercept the pipeline *between* steps. Cleanest implementation: the UI's "Pause" stops the current run gracefully after the in-flight step, then "Resume" relaunches `run.ps1 -StartAt N` (N = first step without a `state/NN.DONE`). This reuses run.ps1's own `-StartAt` recovery (Finding: `-StartAt` is the supported resume mechanism) and never relies on undocumented APIs. Downside: you can't freeze a step mid-execution; you can only stop-after-current. For a rate-limited, long-step pipeline this is usually fine and is what a human would do anyway.

2. **True suspend via `ntsuspend` (optional, fragile):** The `ntsuspend` npm package wraps undocumented `NtSuspendProcess`/`NtResumeProcess`. Caveats (verified): it's a **native addon requiring node-gyp/build tools** (no prebuilt binaries — adds Electron rebuild friction via `electron-rebuild`), it suspends **a single PID** (you'd have to enumerate and suspend the whole tree yourself), and the underlying calls are **undocumented and not future-guaranteed**. PsSuspend (Sysinternals) via `exec` is the same idea without a native build but adds an external-exe dependency. **Recommendation: do not adopt for v1.** Only consider if true mid-step freeze becomes a validated requirement.

3. **Cooperative pause (best long-term, needs run.ps1 change):** Have run.ps1 check for a `state/PAUSE` flag file at each loop boundary and `Start-Sleep` until it's cleared. The UI creates/deletes the flag. Clean, no native code, no tree-killing — but it modifies the orchestrator and still only pauses between steps. Schedule as a fast-follow if (1) proves insufficient.

**Verdict:** v1 = stop via `taskkill /T /F`; pause = stop-after-current + `-StartAt` resume. Defer ntsuspend.

### 5. Persisting queue state across restarts

Two distinct things to persist; keep them separate:

- **The queue itself** is already persisted — it IS `steps.txt`. Don't duplicate it. QueueStore reads/writes `steps.txt` as the source of truth (constraint from PROJECT.md: "no new pipeline format"). On restart, re-parse `steps.txt`. Completion comes from `state/*.DONE`. This means the UI is naturally crash-resilient: kill the app, reopen, and the queue + done-state reconstruct from disk.
- **UI/session metadata** (which run is "current", last selected history entry, window position, in-flight-but-not-yet-DONE step index, accumulated live log if you want it to survive reload) → persist to `app.getPath('userData')/session.json`. Write it from AppState on every meaningful change (debounced). Use a tiny atomic-write helper (write tmp + rename) to avoid corruption. **Do not use `localStorage`** — it lives in the renderer, which is exactly the layer that can be wiped on reload; main-owned JSON is correct. (MEDIUM — standard Electron practice.) Avoid heavyweight DBs; a single JSON file is right for this scale. `electron-store` is an acceptable convenience wrapper if you want schema/migrations, but plain `fs` + JSON is enough.

A subtlety: if the app restarts *while run.ps1 is running*, main loses the child handle. On startup, detect an orphaned run.ps1 (e.g. a `state/RUNNING.pid` file run.ps1 could write, or scan tasklist) and either re-attach by tailing its log/state or offer to stop it. For v1, simplest: persist the spawned PID to `session.json`; on startup, if that PID is still alive, surface "a pipeline is still running outside the UI — [Reattach via state] / [Stop]". Full re-attach to a live stdout stream is impossible after the parent dies (you can't recover a dead process's pipe), so reattach = resume tailing `state/*.DONE` + last log files, not the live stdout. Flag this as a known v1 limitation.

### 6. Renderer state management

**Use Zustand** (HIGH confidence for this scale). Rationale:
- The app has real shared state (PipelineState consumed by StatusBar, QueuePanel, LiveLog, Controls simultaneously) pushed from outside React via IPC — exactly the case where prop-drilling `useState` hurts and Context causes broad re-renders.
- Zustand is ~3KB, near-zero boilerplate, and lets you `store.setState(...)` from the IPC callback in a top-level effect without wrapping the tree in providers. Selective subscriptions avoid re-rendering the whole UI on every log chunk.
- Redux Toolkit is overkill here (no complex reducers/middleware/time-travel need). Plain `useState` + Context would work but degrades as panels multiply and the high-frequency log stream would re-render too much through Context.

Pattern: one `useStore` with slices `{ pipeline, queue, log, history }`. A single mount-level effect wires `window.api.onState(s => useStore.getState().setPipeline(s))` and `onLogChunk(...)`. Keep the live-log as a bounded array in the store (ring buffer) and virtualize the list component.

### 7. Windows-specific aspects (toast, PowerShell spawn)

**Toast notifications:** Use Electron's built-in **`Notification`** module from the **main process** (HIGH). It maps to native Windows toasts and requires no extra dependency. The HTML5 `Notification` API works only in the renderer; since your trigger ("pipeline resumes after rate-limit wait") is detected in main (StdoutParser sees the resume), firing from main is the natural fit:
```js
new Notification({ title: 'Autopilot resumed', body: `Step ${n} retrying after limit` }).show();
```
Requirement for Windows toasts to persist/identify correctly: set an **AppUserModelID** (`app.setAppUserModelId(...)`) and ensure the app is installed/has a shortcut (Squirrel installer handles this). Without it, toasts may not show in dev. **`node-powertoast`** is the heavier alternative — only reach for it if you need buttons, inputs, or images in the toast; it shells out to PowerShell (slow VM start) or needs NodeRT for WinRT. For a simple "resumed" notification, the built-in module wins. (Verified: powertoast README + Electron notifications docs.)

**PowerShell spawn specifics (HIGH):**
- Spawn `powershell.exe` (NOT `pwsh` — PROJECT.md confirms PS 5.1, no pwsh) with `['-NoProfile','-ExecutionPolicy','Bypass','-File', runPs1Path, '-WorkDir', wd, ...]`. `-NoProfile` matches how run.ps1 is launched today and avoids profile slowdowns.
- **Do NOT use `detached: true`** — documented to misbehave when spawning PowerShell on Windows (multiple Node issues). Keep the child attached so main owns it and can `taskkill /T` the tree.
- Capture stdout AND stderr (`child.stdout`, `child.stderr`); run.ps1 routes errors and `2>&1` merges, but stderr can still carry PS engine errors.
- Set `windowsHide: true` so no console window flashes.
- Output encoding: run.ps1 writes UTF-8 (`-Encoding utf8`). Decode child stdout as UTF-8; watch for a BOM (`﻿`) at stream start (the `state/*.DONE` files show a BOM) and strip it in the parser.
- Line-buffer stdout yourself: `'data'` chunks don't align to lines. Accumulate and split on `\n`, keep the trailing partial line for the next chunk. The StdoutParser depends on whole lines to match markers.

---

## Patterns to Follow

### Pattern: Stdout line-parser as a state machine
**What:** A small class that feeds raw chunks, buffers partial lines, and emits typed events against the marker table above; it also owns the derived PipelineState (currentStep, totalSteps, status, resumeAt).
**When:** Always — it is the bridge between run.ps1's human-oriented console and the UI's typed model.
```js
class StdoutParser {
  feed(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      this.handleLine(this.buf.slice(0, i).replace(/^﻿/, ''));
      this.buf = this.buf.slice(i + 1);
    }
  }
  handleLine(line) {
    let m;
    if ((m = /^=== \[(\d+)\/(\d+)\] (.+) ===$/.exec(line))) { /* set Running, step m[1]/m[2] */ }
    else if ((m = /Usage limit hit at step (\d+).*Waiting (\d+) min, resume ~(\d+:\d+)/.exec(line))) { /* LimitHit + countdown */ }
    else if (/exited \d+ at step \d+ \(not a limit\)/.test(line)) { /* Error */ }
    this.emitLog(line);
  }
}
```

### Pattern: state/*.DONE as authoritative completion oracle
**What:** Trust chokidar events on `state/NN.DONE` for "this step truly finished," cross-checked with the parser's optimistic "Committed step N" line.
**Why:** stdout can be ambiguous (a "Committed" line could scroll past in a burst); the marker file is written deliberately by run.ps1's success path.

### Pattern: Single source of truth in main, mirror in renderer
**What:** Main owns `PipelineState`; renderer's Zustand store is a read-mostly mirror updated only via `onState`. The renderer never computes status itself.
**Why:** Avoids two divergent state models; survives renderer reloads.

## Anti-Patterns to Avoid

### Anti-Pattern: Tailing per-step log files for the LIVE view
**Why bad:** Finding 1 — those files appear atomically at step end. You'd show nothing during the (long) running step, then everything at once. Use stdout-tail for live; file-tail only for History.

### Anti-Pattern: `child.kill()` to stop the pipeline
**Why bad:** Leaves `cmd`/`claude` grandchildren orphaned and still consuming the rate limit. Use `taskkill /PID <pid> /T /F`.

### Anti-Pattern: `nodeIntegration: true` / disabling `contextIsolation` to "make IPC easier"
**Why bad:** Opens RCE surface; unnecessary. The contextBridge preload pattern (Context7-verified) gives you everything with the secure defaults intact.

### Anti-Pattern: Storing queue/session in renderer `localStorage`
**Why bad:** Renderer is the volatile layer. Persist in main (steps.txt is already the queue; session.json for UI metadata).

### Anti-Pattern: Adopting `ntsuspend`/native addons in v1 for pause
**Why bad:** Native build chain + Electron rebuild friction + undocumented Win APIs, to solve a problem better handled by stop-after-current + `-StartAt` resume.

### Anti-Pattern: Editing steps.txt as raw text round-trip that loses comments
**Why bad:** steps.txt has meaningful `#` header comments and the CLI workflow depends on the format. QueueStore must preserve non-step lines when rewriting (parse → mutate step lines only → reserialize), satisfying PROJECT.md's "no new pipeline format" constraint.

---

## Scalability Considerations

This is a single-user, single-pipeline desktop tool; "scale" means stream volume and run history, not users.

| Concern | Small (typical run) | Large (long pipeline / verbose claude) |
|---------|---------------------|-----------------------------------------|
| Live log volume | Plain array in store | Ring buffer (cap ~10k lines) + virtualized list; debounce state recompute 50-100ms |
| Stdout burst at step end | Direct `webContents.send` | Batch chunks per animation frame; consider MessagePort if patched to true streaming (1B) |
| History size | Read logs/ on demand | Lazy-list filenames, read body only on selection; never load all logs into memory |
| state/ watching | chokidar default | awaitWriteFinish to coalesce write+append |

Multi-pipeline (the deferred requirement) cleanly extends this: ProcessManager becomes a map keyed by pipeline id, PipelineState becomes a list. The main/renderer split and IPC shape don't change — which is a good sign the boundaries are right.

---

## Suggested Build Order (what must exist before what)

Dependencies drive this ordering. Each stage is independently demonstrable.

1. **Electron shell + secure IPC skeleton.** Window with `contextIsolation: true`, `nodeIntegration: false`, a preload `window.api`, one round-trip (`invoke('ping')`). Nothing else works without this spine. *Validates: the security boundary and IPC plumbing.*

2. **ProcessManager + raw stdout passthrough.** Spawn `powershell.exe -File run.ps1` (use `-DryRun` first), stream raw stdout to a dumb `<pre>` in the renderer via `webContents.send`/`onLogChunk`. *Validates Finding 1 empirically — confirm what actually streams live vs. arrives at step end before building parsing on assumptions.*

3. **StdoutParser + PipelineState + StatusBar.** Turn raw lines into typed state (current step, total, status, countdown). Render StatusBar + progress bar. *Now the "what is Claude doing right now" core value exists.*

4. **QueueStore + QueuePanel (read-only) + StateWatcher.** Parse steps.txt into the panel; chokidar `state/*.DONE` drives done badges. Read-only first. *Validates steps.txt parsing and completion oracle.*

5. **Controls: Start / Stop / Restart-at-N.** Wire start (spawn), stop (`taskkill /T /F`), restartAt (`-StartAt N`). Pause = stop-after-current + resume-from-first-not-DONE (built on restartAt). *Process control without the fragile suspend path.*

6. **Queue editing: AddStepForm + delete + reorder.** Form with @model dropdown → QueueStore writes steps.txt preserving comments. *Depends on QueueStore (4) being solid.*

7. **Persistence: session.json + orphan detection.** Persist UI/session metadata in main; on startup detect a still-running orphaned run.ps1 and offer reattach(state-tail)/stop. *Depends on ProcessManager (2/5) for PID tracking.*

8. **History panel.** chokidar/list `logs/*.log`, lazy-read on select. *Depends on StateWatcher (4) and log layout knowledge.*

9. **Native toast on rate-limit resume.** `app.setAppUserModelId` + main-process `Notification` fired from the parser's LimitHit→resume transition. *Depends on StdoutParser (3) detecting the transition.*

10. **(Fast-follow, gated) Patch run.ps1 for true live streaming (Finding 1B)** and optionally MessagePort streaming. Only after the UI is trusted; touches the production orchestrator.

**Hard ordering constraints:** 1 → everything. 2 → 3 (need a stream to parse). 3 → 9 (toast trigger comes from parser). 4 → 6, 8 (queue/history need the store/watcher). 2/5 → 7 (persistence needs the PID/handle).

---

## Sources

- Electron IPC (`contextBridge`, `webContents.send`/`ipcRenderer.on`, `ipcMain.handle`/`invoke`), MessagePort streaming, `utilityProcess` stdout, `Notification` module — Context7 `/websites/electronjs` (HIGH)
- chokidar options (`awaitWriteFinish`, `usePolling`, `interval`, atomic writes) — Context7 `/paulmillr/chokidar` (HIGH)
- Windows lacks SIGSTOP/SIGCONT; `ntsuspend`/PsSuspend caveats (native build, single-PID, undocumented NtSuspendProcess) — github.com/federicocarboni/node-ntsuspend, learn.microsoft.com Sysinternals PsSuspend (MEDIUM, multi-source)
- `taskkill /T /F` for process-tree termination; `detached:true` PowerShell spawn issues on Windows — nodejs/node issues #51018, #8795; krasimirtsonev.com child-process guide (MEDIUM, multi-source)
- node-powertoast vs built-in Notification — github.com/xan105/node-powertoast, electronjs.org notifications docs (HIGH)
- Zustand vs Redux vs useState for small apps — multiple 2026 comparisons (Better Stack, Syncfusion, DEV) (MEDIUM)
- **`run.ps1` atomic-log + console-only-status behavior, state/*.DONE markers, steps.txt format, `-StartAt` resume** — direct inspection of `C:\tmp\autopilot\run.ps1` (lines 60-90, 137-249), `state/`, `logs/`, `steps.txt` (HIGH — primary source)
