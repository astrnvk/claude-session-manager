# Phase 2: ProcessManager + Stdout Passthrough Spike - Research

**Researched:** 2026-06-21
**Domain:** Electron-on-Windows child-process spawn + live stdout streaming over secure IPC; empirical encoding/granularity validation of `run.ps1`
**Confidence:** HIGH (spawn mechanics, IPC, kill, line-buffering — Electron/Node docs + direct `run.ps1` inspection); MEDIUM on the *exact* pipe-encoding outcome (that is precisely what this spike must measure, not assume)

## Summary

This phase is a deliberate validation spike. The entire downstream status model (Phase 3 parser) rests on two facts that **cannot be assumed and must be measured against real `run.ps1` output**: (1) which markers stream live vs. arrive as a step-end burst, and (2) what byte encoding actually reaches the Node `child_process` pipe when there is no console host. Reading `run.ps1` directly resolves the granularity question at the source-code level (see "Established Facts" below) but the encoding question genuinely requires running the process and inspecting raw bytes — `[Console]::OutputEncoding = UTF8` (run.ps1 lines 55-56) configures the *console host*, and a redirected pipe has no console host, so PowerShell 5.1's pipe encoding is not guaranteed UTF-8.

The deliverable is therefore twofold: (a) working spawn→stream→renderer plumbing built on a small reusable `ProcessManager` with tree-kill (`taskkill /PID <pid> /T /F`) and PID tracking designed in from the first spawn, and (b) a written `EMPIRICAL-FINDINGS.md` recording detected encoding, the live-vs-step-end marker timeline, and the recommended decoder — which Phase 3 treats as ground truth.

**Primary recommendation:** Spawn `powershell.exe -NoProfile -ExecutionPolicy Bypass -File <run.ps1> <args>` with `child_process.spawn` (argv array, never `shell:true`), `windowsHide:true`, `cwd: C:\tmp\autopilot`. Capture `child.pid` synchronously. Decode stdout/stderr with a held-over streaming `StringDecoder('utf8')` (built-in, no new dep) unless the empirical hex-dump proves a legacy/UTF-16 codepage, in which case add `iconv-lite`. Maintain a main-process line buffer that emits BOTH a raw passthrough stream (live pane) and complete lines (parser). Forward to the renderer via `webContents.send` on new typed channels added to `src/shared/ipc.ts`, bridged through a sandboxed preload that returns an unsubscribe function.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Spawn `powershell.exe` child, own handle/PID | Main (Node) | — | Only main has `child_process`; renderer is sandboxed (`sandbox:true`, `nodeIntegration:false`) |
| Decode bytes → text, line-buffer, BOM-strip | Main (Node) | — | Encoding logic + partial-multibyte carry-over must sit where the raw Buffer arrives |
| Tree-kill (`taskkill /T /F`) + PID lifecycle | Main (Node) | — | OS-level termination; renderer must never hold a PID or issue a kill command string |
| Forward stdout chunks/lines to UI | Main → Preload bridge | Renderer (display) | Main pushes via `webContents.send`; preload exposes typed `onStdout`; renderer renders text only |
| Render live streaming pane | Renderer (React) | — | Pure view; appends text to a `<pre>`/ring buffer, no Node access |
| Issue spawn/stop intent | Renderer → Main (invoke) | — | Renderer sends a *verb* (`start`/`stop`), main composes the actual command line (security boundary) |

## User Constraints (from project facts — no CONTEXT.md present for this phase)

> No `*-CONTEXT.md` exists in the phase directory. The following constraints are sourced verbatim from PROJECT.md, ROADMAP.md (Phase 2 + Decisions), STATE.md, and PITFALLS.md and are binding on the planner.

### Locked Decisions
- **Windows 11 only, PowerShell 5.1** — spawn `powershell.exe`, **NOT `pwsh`** (PROJECT.md line 43; PITFALLS.md Pitfall 7; STACK.md gotchas).
- **UI is a wrapper over `run.ps1`** — this phase spawns `run.ps1`, it must **NEVER** spawn `claude` directly (PROJECT.md line 51, 54; out-of-scope).
- **Live view uses the stdout pipe, NOT log files** — `logs/stepNN.log` tailing is reserved for Phase 8 / History (ROADMAP.md Decisions; STATE.md line 47; ARCHITECTURE.md Finding 1). Log-tailing/chokidar is explicitly out of scope for Phase 2.
- **Security posture from Phase 1 is locked and must be preserved**: `contextIsolation:true`, `sandbox:true`, `nodeIntegration:false`, typed `contextBridge` only, no remote module, no raw `ipcRenderer`/`fs`/`child_process` exposed (PITFALLS.md Pitfall 4; existing `src/main/index.ts` lines 22-27).
- **Tree-kill designed in from the FIRST spawn** — `taskkill /PID <pid> /T /F` + PID tracking, not retrofitted (ROADMAP.md Phase 2 success criterion 4; PITFALLS.md Pitfall 1; STATE.md decision line 45).
- **tsc gate**: `npx tsc --noEmit -p tsconfig.node.json` for main/preload (covers `src/main`, `src/preload`, `src/shared` per tsconfig.node.json `include`).

### Claude's Discretion (planner may decide)
- Whether `ProcessManager` lives in `src/main/index.ts` or a new module beside it (e.g. `src/main/process-manager.ts`) — recommend a separate module for Phase 5/7 reuse.
- Exact channel names for the new IPC events (recommendations below).
- Whether the live pane is a plain `<pre>` or a minimal ring-buffered component for the spike (a dumb `<pre>` is sufficient to satisfy criterion 1).
- The shape of the empirical-findings deliverable (standalone `EMPIRICAL-FINDINGS.md` vs. a section in a phase SUMMARY) — recommend a standalone file in the phase dir.

### Deferred Ideas (OUT OF SCOPE for Phase 2)
- StdoutParser / marker regex → typed `PipelineState` (Phase 3).
- StatusBar, progress bar, rate-limit countdown UI (Phase 3).
- Start/Pause/Stop *user-facing controls* and `-StartAt` restart (Phase 5) — this phase only builds the *spawn/stop plumbing* the controls will later call; it designs the `ProcessManager` interface but does not build the full control UI.
- chokidar log-tailing, `state/*.DONE` watching, History (Phases 4/8).
- Patching `run.ps1` for true token-level streaming (Finding 1B / v2, gated).
- Persistence/orphan-detection on launch (Phase 7) — but PID tracking that Phase 7 *reuses* is built here.

## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| MONITOR-02 | Live log output of the running Claude session streams in real-time (sourced from run.ps1 stdout pipe, not log files) | Spawn mechanics (§1), stdout→IPC→renderer (§2), encoding/decoding (§3), partial-line reassembly (§4) below — the full streaming path. Tree-kill (§5) and the empirical methodology (§6) satisfy success criteria 3 & 4 that gate MONITOR-02's trustworthiness. |

## Established Facts (verified against `C:\tmp\autopilot\run.ps1` — cite before building)

These are confirmed by direct file inspection. The planner must treat the granularity findings as code-level certainties and the encoding finding as a hypothesis to measure.

| Fact | Evidence (run.ps1 line) | Implication for Phase 2 |
|------|-------------------------|--------------------------|
| Forces UTF-8 on the **console host** | `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8` (line 55); `$OutputEncoding = ...UTF8` (line 56) | Affects console only. A redirected Node pipe has **no console host** → pipe encoding NOT guaranteed UTF-8. **MUST measure** (criterion 2/3). `$OutputEncoding` governs what PS sends to *native command stdin/pipeline*, not the byte encoding of redirected child stdout. |
| Loads steps, prints count | `Write-Host "Loaded $($steps.Count) step(s)..."` (line 98) | First live line; a cheap "stream is alive" smoke signal. |
| Step banner — **streams live** | `Write-Host "=== [$i/$($steps.Count)] $task ===" -ForegroundColor Green` (line 141) | Live, line-buffered. The progress anchor Phase 3 will parse. |
| DryRun no-op marker | `Write-Host "  (dry run - not invoking claude)"` (line 143) | `-DryRun` produces ONLY banners, never calls claude → safe spawn smoke test. |
| Shell-passthrough marker — **streams live** | `Write-Host "  [shell] $task" -ForegroundColor DarkMagenta` (line 152) | Live banner before a `cmd /c` body. |
| Model routing marker — **streams live** | `Write-Host "  [model: $($Matches[1])]" -ForegroundColor DarkCyan` (line 188) | Live. |
| Claude body — **captured to a variable, NOT live** | `$out = cmd /c "claude -p ... < ""$promptFileWin""" 2>&1` (line 215) | The whole claude session is buffered in `$out`. **Nothing streams during the claude turn.** This is THE granularity finding. |
| Claude body echoed — **one burst at STEP-END** | `$outStr = ($out \| Out-String)` (line 218); `Write-Host $outStr` (line 219) | The entire step body arrives at once when the step finishes, NOT token-by-token. Phase 3 parser must rely on step-granularity, not sub-step streaming. |
| Rate-limit wait — **streams live BEFORE the sleep** | `Write-Host "  Usage limit hit at step $i ... Waiting $waitMin min, resume ~$(...HH:mm)."` (line 241), then `Start-Sleep` (line 243) | The countdown line is emitted live, then the process goes quiet for the sleep. Critical: the UI sees the wait announcement, then silence. |
| Hard error — **streams live** | `Write-Host "claude exited $exit at step $i (not a limit). Stopping."` (line 227) | Live; precedes `exit $exit` (line 229). |
| Commit marker — **streams live** | `Write-Host "  Committed step $i." -ForegroundColor DarkCyan` (line 255 / line 175 shell path) | Live. |
| Pipeline done — **streams live** | `Write-Host "Pipeline complete." -ForegroundColor Cyan` (line 263) | Live; last line before normal exit 0. |
| Log files written **atomically at step-end**, not incrementally | `$outStr \| Out-File -FilePath $logFile -Encoding utf8` (line 220); shell path line 160 | Confirms log-tailing is useless for live view (reinforces the stdout-pipe decision). Note `Out-File -Encoding utf8` in PS 5.1 writes a **UTF-8 BOM** — relevant to Phase 8, noted here for completeness. |
| `-DryRun`, `-StartAt N`, `-WorkDir`, `-GitCommit`, `-At` params exist | `param(...)` lines 22-29 | The spawn must pass these as argv array items. `-DryRun` is the safe smoke-test entry. |

**Granularity verdict (for Phase 3, established now):** `run.ps1` stdout is a **line-buffered stream of live banner/status lines**, punctuated by a **single large block** (the claude body) at each step's end. There is no token-level streaming in v1. The parser anchors on the live banner lines; the body block is opaque text to display, not parse.

## Standard Stack

### Core (all built-in — no new runtime dependencies required for the happy path)
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `child_process.spawn` (Node built-in, bundled with Electron 39.8.10) | bundled | Spawn `powershell.exe`, stream stdout/stderr as `'data'` Buffers | `[VERIFIED: node -e require + ARCHITECTURE.md/STACK.md]` Streaming (not buffered) is the requirement; `spawn` is the documented Electron pattern for external binaries. `utilityProcess`/`exec` are wrong tools here (exec buffers; utilityProcess is for forking Node). |
| `string_decoder.StringDecoder` (Node built-in) | bundled | UTF-8 streaming decode that holds partial multibyte sequences across chunk boundaries | `[VERIFIED: node -e require('string_decoder') → builtin OK]` Prevents the classic "multibyte char split across two `'data'` chunks → mojibake even when encoding is correct" bug. No dependency to add. |
| Electron `ipcMain.handle` / `webContents.send` / `contextBridge` (Electron 39.8.10) | bundled | Renderer→main commands (invoke) + main→renderer stream push | `[VERIFIED: Context7 /websites/electronjs]` The Phase-1 IPC contract already uses `ipcMain.handle`/`contextBridge`; this phase extends it. |

### Supporting (add ONLY if the empirical hex-dump proves a non-UTF-8 pipe)
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `iconv-lite` | `^0.6.3` | Decode a legacy OEM codepage (cp437/cp866/cp1251) or UTF-16LE stream to JS strings, with a stateful streaming decoder | `[VERIFIED: not currently installed — ls node_modules/iconv-lite → NOT installed]` Adopt **only** if §6 measurement shows the pipe is not UTF-8. Pure-JS, no native build, asar-safe (no `asarUnpack` needed). For UTF-16LE specifically, Node's built-in `Buffer.toString('utf16le')` / `TextDecoder('utf-16le')` can also work, but `iconv-lite` gives one stateful path for any codepage. |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `child_process.spawn` | `child_process.exec` | exec **buffers the whole output** and returns at process end — defeats live streaming entirely. Wrong tool. |
| `child_process.spawn` | `utilityProcess.fork` | For forking **Node** scripts, not external binaries like `powershell.exe`. `[VERIFIED: STACK.md alternatives + Electron utilityProcess docs]` |
| `webContents.send` push | `MessageChannelMain`/`MessagePort` streaming | `[CITED: electronjs.org/docs/.../message-ports]` Higher-throughput, but heavier. run.ps1's burst-then-idle pattern (live banners, then a quiet wait, then a block) does NOT need it. Reserve for the v2 true-token-streaming fast-follow. For Phase 2, `webContents.send` is simpler and sufficient. |
| `StringDecoder('utf8')` | naive `buf.toString('utf8')` per chunk | Naive per-chunk decode corrupts any multibyte char that straddles a chunk boundary → intermittent mojibake that looks like an encoding bug but isn't. **Anti-pattern.** |
| `taskkill /T /F` | `child.kill()` | `child.kill()` on Windows kills only `powershell.exe`, orphaning `cmd`/`claude`/node grandchildren that keep burning the paid rate limit (PITFALLS.md Pitfall 1). **Anti-pattern.** |
| `taskkill /T /F` | Windows Job Object (native addon) | `[CITED: PITFALLS.md]` Job Object survives even a crash/kill-9 of Electron, but needs a native addon (build-chain + asar friction). Deferred; `taskkill` is the documented pure-JS path and sufficient for v1. |

**Installation:** No install required for the happy path (all built-ins). Conditional, only if §6 proves a non-UTF-8 pipe:
```bash
npm install iconv-lite@^0.6.3
```

**Version verification:**
- `[VERIFIED: node -e]` Electron `39.8.10` installed locally (bundles Node ~20.x; `string_decoder` + `child_process` present).
- `[VERIFIED: node -e require('string_decoder')]` built-in OK.
- `[VERIFIED: ls node_modules/iconv-lite]` NOT currently installed — would be a *new* dependency, gated on empirical need.
- `[ASSUMED]` `iconv-lite@^0.6.3` is the current stable line (not re-checked against npm this session — verify with `npm view iconv-lite version` before adding if needed).

## Architecture Patterns

### System Architecture Diagram (data flow for the live stream)

```
 USER clicks "Spawn (DryRun)"  ─────────────────────────────────┐
   in renderer                                                  │ window.api.startPipeline(opts)
                                                                 ▼
 ┌───────────────────────────── PRELOAD (sandbox:true) ──────────────────────────┐
 │ contextBridge: startPipeline(opts) → ipcRenderer.invoke('pipeline:start',opts)│
 │                stopPipeline()      → ipcRenderer.invoke('pipeline:stop')        │
 │                onStdout(cb)        → ipcRenderer.on('pipeline:stdout', ...)      │  returns unsubscribe()
 └──────────────────────────────────────┬─────────────────────────────────────────┘
                       invoke (cmd)      │           webContents.send (stream up)
                                         ▼                         ▲
 ┌───────────────────────────────── MAIN (Node) ──────────────────┴────────────────┐
 │  ipcMain.handle('pipeline:start')                                                │
 │        │ composes argv (renderer NEVER supplies the command string)              │
 │        ▼                                                                          │
 │  ProcessManager.start(opts)                                                       │
 │     child = spawn('powershell.exe',                                               │
 │       ['-NoProfile','-ExecutionPolicy','Bypass','-File', RUN_PS1, ...flags],      │
 │       { cwd:'C:\\tmp\\autopilot', windowsHide:true, stdio:['ignore','pipe','pipe']})│
 │     this.pid = child.pid            ◀── captured SYNCHRONOUSLY (criterion 4)      │
 │        │                                                                          │
 │   child.stdout ─'data'(Buffer)─▶ decoder.write(buf) ─▶ text                       │
 │   child.stderr ─'data'(Buffer)─▶ decoder.write(buf) ─▶ text  (tagged stderr)      │
 │        │                                                                          │
 │        ├─▶ emit RAW text  ──▶ webContents.send('pipeline:stdout',{stream,text})   │ (live pane)
 │        └─▶ lineBuffer += text; split /\r?\n/; keep trailing partial               │
 │                 └─ each COMPLETE line ─▶ webContents.send('pipeline:line',{line}) │ (parser-ready)
 │                                                                                   │
 │   child.on('close', code) ─▶ flush decoder.end() + trailing partial line          │
 │                              ─▶ webContents.send('pipeline:exit',{code})           │
 │   STOP: taskkill /PID <pid> /T /F  (spawned as its own child)                      │
 └───────────────────────────────────────────────────────────────────────────────────┘
        │ spawns
        ▼
   powershell.exe -NoProfile -File run.ps1  ──▶ cmd /c claude -p ...  ──▶ node (claude CLI)
   (the tree taskkill /T must reach)
```

File-to-implementation mapping is in the Component Responsibilities table below — the diagram shows data flow only.

### Recommended Project Structure (additions only — Phase 1 scaffold stays)
```
src/
├── main/
│   ├── index.ts            # existing entry; register new ipcMain.handle + wire ProcessManager to mainWindow.webContents
│   └── process-manager.ts  # NEW: ProcessManager class (spawn/stop/PID), decoder + line-buffer
├── preload/
│   └── index.ts            # existing; extend `api` with startPipeline/stopPipeline/onStdout/onLine/onExit
└── shared/
    └── ipc.ts              # existing single source of truth; ADD channel constants + extend Api interface
```

### Component Responsibilities
| Component | File | Responsibility |
|-----------|------|----------------|
| ProcessManager | `src/main/process-manager.ts` (NEW) | Own a single "current child" handle + PID; `start(opts)` spawns; `stop()` tree-kills; owns decoder + line buffer; emits raw text, complete lines, and exit via an injected `send(channel, payload)` (or EventEmitter) so it stays testable and reusable in Phase 5/7. |
| IPC handlers | `src/main/index.ts` | `ipcMain.handle('pipeline:start'/'pipeline:stop')` → calls ProcessManager; wires ProcessManager output to `mainWindow.webContents.send(...)`. |
| IPC contract | `src/shared/ipc.ts` | Add `IpcChannels` entries + extend `Api`; imported by both main and preload (single source of truth — already the established pattern). |
| Preload bridge | `src/preload/index.ts` | Expose typed `startPipeline/stopPipeline/onStdout/onLine/onExit`; the `on*` methods return an **unsubscribe** function. |
| Live pane | `src/renderer/src/...` | Dumb `<pre>`/ring buffer appending received text; subscribes via `window.api.onStdout`, cleans up on unmount. |

### Pattern 1: Typed IPC contract extension (single source of truth)
**What:** Extend the existing `src/shared/ipc.ts` (currently only `ping`) so main + preload share channel names and types.
**When:** First, before any handler — everything else imports it.
```typescript
// src/shared/ipc.ts  — EXTEND the existing file (do not replace ping)
export const IpcChannels = {
  ping: 'ping',
  // renderer → main (invoke/handle)
  pipelineStart: 'pipeline:start',
  pipelineStop: 'pipeline:stop',
  // main → renderer (webContents.send)
  pipelineStdout: 'pipeline:stdout', // raw passthrough for the live pane
  pipelineLine: 'pipeline:line',     // complete reassembled lines (parser-ready, Phase 3 consumes)
  pipelineExit: 'pipeline:exit'
} as const

export type StreamKind = 'stdout' | 'stderr'
export interface StdoutPayload { stream: StreamKind; text: string }
export interface LinePayload { stream: StreamKind; line: string }
export interface ExitPayload { code: number | null; signal: string | null }
export interface StartOpts { dryRun?: boolean; startAt?: number; workDir?: string; gitCommit?: boolean }

export interface Api {
  ping: () => Promise<string>
  startPipeline: (opts: StartOpts) => Promise<{ ok: boolean; pid?: number; error?: string }>
  stopPipeline: () => Promise<{ ok: boolean; error?: string }>
  onStdout: (cb: (p: StdoutPayload) => void) => () => void  // returns unsubscribe
  onLine: (cb: (p: LinePayload) => void) => () => void
  onExit: (cb: (p: ExitPayload) => void) => () => void
}
```

### Pattern 2: Spawn with argv array (never `shell:true`)
**What:** Pass arguments as a real argv array so PowerShell flags and paths are never shell-interpolated.
**When:** Always — `shell:true` reintroduces quoting/injection risk (PITFALLS.md Pitfall 4/7).
```typescript
// src/main/process-manager.ts
import { spawn, exec, ChildProcessWithoutNullStreams } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'

const RUN_PS1 = 'C:\\tmp\\autopilot\\run.ps1'
const WORK_DIR = 'C:\\tmp\\autopilot'
// Absolute path avoids PATH/pwsh ambiguity (PROJECT.md: PS 5.1 only)
const POWERSHELL = `${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`

function buildArgs(o: StartOpts): string[] {
  const a = ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-File', RUN_PS1]
  if (o.dryRun) a.push('-DryRun')
  if (o.startAt) a.push('-StartAt', String(o.startAt))
  if (o.workDir) a.push('-WorkDir', o.workDir)
  if (o.gitCommit) a.push('-GitCommit')
  return a
}

start(o: StartOpts) {
  const child = spawn(POWERSHELL, buildArgs(o), {
    cwd: WORK_DIR,
    windowsHide: true,                  // no console window flash
    stdio: ['ignore', 'pipe', 'pipe'],  // we don't write stdin; run.ps1 uses temp-file stdin internally
    // NO shell:true, NO detached:true (detached+PowerShell is buggy on Windows — PITFALLS.md Pitfall 7)
  }) as ChildProcessWithoutNullStreams
  this.pid = child.pid ?? null          // capture SYNCHRONOUSLY for taskkill (criterion 4)
  // ... attach decoders below ...
}
```

### Pattern 3: Held-over streaming decoder + dual emit (raw + lines)
**What:** One `StringDecoder` per stream holds partial multibyte bytes; a line buffer holds the trailing partial line. Emit raw text live AND complete lines for the parser.
**When:** Always — satisfies criterion 1 (live raw) and criterion 2 (whole lines, no mojibake) simultaneously.
```typescript
private attach(stream: NodeJS.ReadableStream, kind: StreamKind) {
  const decoder = new StringDecoder('utf8') // swap to iconv-lite stream if §6 proves non-UTF-8
  let lineBuf = ''
  stream.on('data', (buf: Buffer) => {
    const text = decoder.write(buf)        // holds partial multibyte across chunks
    if (!text) return
    this.send(IpcChannels.pipelineStdout, { stream: kind, text }) // raw live pane
    lineBuf += text
    let nl: number
    // split on \r?\n; keep the trailing partial fragment for the next chunk
    const parts = lineBuf.split(/\r?\n/)
    lineBuf = parts.pop() ?? ''
    for (const line of parts) {
      this.send(IpcChannels.pipelineLine, { stream: kind, line: line.replace(/^﻿/, '') })
    }
  })
  stream.on('end', () => {
    const tail = decoder.end()             // flush any held bytes
    const last = (lineBuf + tail)
    if (last) this.send(IpcChannels.pipelineLine, { stream: kind, line: last.replace(/^﻿/, '') })
  })
}
```
> `﻿` strip handles a leading UTF-8 BOM if the pipe ever carries one. `[CITED: ARCHITECTURE.md line 215-216]` notes `state/*.DONE` files carry a BOM; whether the *pipe* does is a §6 measurement.

### Pattern 4: Tree-kill from the first spawn (criterion 4)
```typescript
stop(): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    if (this.pid == null) return resolve({ ok: true })           // nothing running
    // /T = whole tree (cmd/claude/node grandchildren), /F = force
    exec(`taskkill /PID ${this.pid} /T /F`, (err) => {
      // taskkill exit 128 = "process not found" (already exited) → treat as success (race-safe)
      if (err && !/not found|128/i.test(String(err.message))) {
        return resolve({ ok: false, error: err.message })
      }
      this.pid = null
      resolve({ ok: true })
    })
  })
}
```
Also call `stop()` on app `before-quit`/`window-all-closed` as **best-effort** cleanup (PITFALLS.md: these events do NOT fire on OS shutdown/Task Manager kill — Phase 7 adds launch-time orphan detection using the persisted PID; this phase just makes sure PID is captured and a stop path exists).

### Pattern 5: Sandboxed preload bridge with unsubscribe
**What:** The preload (running with `sandbox:true`) may only use `electron` + Node built-ins; it must return a cleanup function so the renderer can remove listeners and avoid leaking `IpcRenderer` callbacks.
```typescript
// src/preload/index.ts — extend existing `api`
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IpcChannels, type Api } from '../shared/ipc'

function sub<T>(channel: string, cb: (p: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T) => cb(payload) // never pass the raw event to renderer
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)          // unsubscribe
}

const api: Api = {
  ping: () => ipcRenderer.invoke(IpcChannels.ping),
  startPipeline: (opts) => ipcRenderer.invoke(IpcChannels.pipelineStart, opts),
  stopPipeline: () => ipcRenderer.invoke(IpcChannels.pipelineStop),
  onStdout: (cb) => sub(IpcChannels.pipelineStdout, cb),
  onLine: (cb) => sub(IpcChannels.pipelineLine, cb),
  onExit: (cb) => sub(IpcChannels.pipelineExit, cb)
}
```
> `[VERIFIED: Context7 /websites/electronjs context-bridge + ipc-renderer]` — wrap the listener so the renderer callback never receives the raw `IpcRendererEvent`; expose via `contextBridge.exposeInMainWorld`. `[CONSTRAINT: existing preload index.ts]` already exposes `api` through `contextBridge` under `sandbox:true`; only Node built-ins + `electron` are importable in a sandboxed preload — no `fs`/`child_process` here (they belong in main).

### Anti-Patterns to Avoid
- **`shell:true` on spawn** — quoting/injection surface; pass argv array (PITFALLS.md Pitfall 4/7).
- **`buf.toString('utf8')` per chunk** — splits multibyte chars → intermittent mojibake. Use `StringDecoder`.
- **`chunk.split('\n')` and IPC each chunk as a "line"** — chunks aren't line-aligned; drops/merges lines (PITFALLS.md Pitfall 3).
- **`child.kill()` to stop** — orphans the claude/node tree. Use `taskkill /T /F`.
- **`detached:true` with PowerShell** — documented Windows misbehavior (PITFALLS.md Pitfall 7).
- **Renderer supplying the command line** — renderer sends a verb/opts; main composes argv (security boundary, PITFALLS.md Pitfall 4).
- **Spawning `pwsh`** — PROJECT.md mandates PS 5.1 `powershell.exe`.
- **Writing to a dead child's stdin** → EPIPE. This spike uses `stdio[0]='ignore'` so there is no stdin write path — sidesteps EPIPE entirely.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Holding a partial multibyte char across `'data'` chunks | A custom byte-accumulator that guesses char boundaries | `string_decoder.StringDecoder` (built-in) | Correctly buffers incomplete UTF-8 sequences; battle-tested; zero deps. |
| Decoding a legacy/UTF-16 codepage | A hand-written codepage table | `iconv-lite` (only if §6 requires) | Stateful streaming decoders for every Windows codepage; pure JS, asar-safe. |
| Killing the process **tree** on Windows | Recursively enumerating `tasklist` + `process.kill` per PID | `taskkill /PID <pid> /T /F` | `/T` walks the descendant tree at the OS level; the manual version races against new grandchildren. |
| Request/response IPC | A hand-rolled correlation-id message protocol over `send`/`on` | `ipcMain.handle` + `ipcRenderer.invoke` | Promise-based, typed, already the Phase-1 pattern. |

**Key insight:** Everything this phase needs (spawn, stream, decode UTF-8, line-split, tree-kill, typed IPC) is either a Node/Electron built-in or a single documented CLI (`taskkill`). The only *conditional* dependency is `iconv-lite`, and only if measurement forces it. Resist adding `tail`, `tree-kill`, `cross-spawn`, or terminal libraries for this spike.

## Runtime State Inventory

> This is a greenfield feature phase (new module + new IPC channels), not a rename/refactor/migration. No stored data keys, live-service config, OS-registered state, secrets, or build artifacts are being renamed or migrated.
>
> **Stored data:** None — verified; no datastore touched, the only persistence in scope is reading `run.ps1` from a fixed path.
> **Live service config:** None — verified; no external service registration.
> **OS-registered state:** None — verified; Phase 2 spawns a child but registers nothing with the OS (Task Scheduler/pm2 untouched). Note: it *creates* a transient process tree at runtime, which is why tree-kill is in scope, but it registers no persistent OS state.
> **Secrets/env vars:** None — verified; spawn passes through `process.env` unchanged (no new secret read/write). Recommend NOT stripping env so `claude` on PATH still resolves.
> **Build artifacts:** New TS files compile via electron-vite; no stale-artifact risk from a rename. Verified: only additive files.

## Common Pitfalls

### Pitfall 1: Assuming the pipe is UTF-8 because run.ps1 sets `[Console]::OutputEncoding`
**What goes wrong:** Output renders as `тАФ`/`�`/UTF-16 "every other byte is null" in the live pane and history.
**Why it happens:** `[Console]::OutputEncoding` (run.ps1 line 55) configures the **console host**, which doesn't exist when stdout is redirected to a Node pipe. PS 5.1's redirected-pipe byte encoding is independent and defaults toward the OEM code page; `cmd /c` subprocess output (the claude body) can carry yet another codepage. `$OutputEncoding` (line 56) controls bytes PS sends *into* a native command's stdin/pipeline, not the bytes of redirected child stdout.
**How to avoid:** **Measure** (§6): hex-dump the first raw chunk, sniff for a BOM (`EF BB BF` = UTF-8; `FF FE` = UTF-16LE), check for the null-byte-interleave UTF-16 signature, compare a known non-ASCII glyph (em-dash, Cyrillic) against expected bytes. Pick the decoder from evidence. Optionally have *our* spawn set the codepage defensively (`chcp 65001` via a `-Command` wrapper, or rely on run.ps1) — but only after measuring, and document the choice for Phase 3.
**Warning signs:** Mojibake; UTF-16 null interleave; non-ASCII glyphs corrupting while ASCII is fine.

### Pitfall 2: Multibyte char split across chunk boundaries (mojibake even when encoding is correct)
**What goes wrong:** Occasional corrupted characters even though the codepage is right.
**Why it happens:** `'data'` chunk boundaries are pipe-buffer artifacts; a 2-3 byte UTF-8 char can land half in chunk N, half in N+1. `buf.toString('utf8')` per chunk corrupts the split char.
**How to avoid:** `StringDecoder` (Pattern 3) holds the incomplete tail until the next chunk.
**Warning signs:** Rare, position-dependent corruption that disappears if you concatenate everything first.

### Pitfall 3: Treating chunks as lines
**What goes wrong:** Dropped or merged status lines → the Phase-3 parser silently never matches markers.
**Why it happens:** Naive `chunk.split('\n')`; chunks aren't line-aligned.
**How to avoid:** Carry-over line buffer (Pattern 3); flush remainder on `end`/`close`.

### Pitfall 4: Orphaned process tree (the big one)
**What goes wrong:** Stop kills `powershell.exe` only; `cmd`/`claude`/node keep running invisibly, burning paid rate limit.
**Why it happens:** Windows has no POSIX process groups; `child.kill()` doesn't reach grandchildren.
**How to avoid:** `taskkill /T /F` from the first spawn; capture PID synchronously; best-effort stop on quit; persist PID for Phase 7 orphan detection.
**Warning signs:** `claude.exe`/`node.exe`/`powershell.exe` lingering in Task Manager after Stop or app close.

### Pitfall 5: Block-buffered assumption for the claude body
**What goes wrong:** Building a live "tokens appearing" UX, then seeing nothing for minutes followed by a wall of text.
**Why it happens:** run.ps1 captures the claude body into `$out` (line 215) and only `Write-Host`s it at step-end (line 219). This is by design in v1.
**How to avoid:** Display the live pane as "banners stream, then the step body lands as a block." Document this precisely for Phase 3 (it's the granularity ground truth). True token streaming is the gated v2 run.ps1 patch — out of scope.

### Pitfall 6: `taskkill` race when the process already exited
**What goes wrong:** Stop throws "process not found" / exit 128 and surfaces as a UI error.
**How to avoid:** Treat exit 128 / "not found" as success (Pattern 4).

### Pitfall 7: stderr treated as fatal / dropped
**What goes wrong:** run.ps1 merges claude stderr via `2>&1` *internally* (line 215), but the PowerShell engine itself can still write to its own stderr. Dropping it loses real errors; flipping status to "error" on any stderr produces false errors (Phase 3 concern).
**How to avoid:** Capture both `child.stdout` and `child.stderr`; tag the stream kind; display interleaved. Do NOT treat stderr presence as error in this phase — exit code is the error signal (PITFALLS.md Pitfall 9).

### Pitfall 8: Backpressure on the step-end burst
**What goes wrong:** The claude body block (potentially tens of KB) arrives as one burst; `webContents.send` per tiny fragment + React re-render can jank.
**How to avoid:** For the spike a dumb `<pre>` append is fine, but cap the in-memory buffer (ring buffer) and, if needed, coalesce raw chunks per animation frame. Note the burst size during §6 so Phase 3 can tune debounce.

## Code Examples

### Wiring ProcessManager output to the renderer (main/index.ts)
```typescript
// src/main/index.ts — inside app.whenReady(), after mainWindow is created
import { ProcessManager } from './process-manager'

const pm = new ProcessManager((channel, payload) => {
  mainWindow?.webContents.send(channel, payload) // single send sink, testable
})

ipcMain.handle(IpcChannels.pipelineStart, (_e, opts) => pm.start(opts))
ipcMain.handle(IpcChannels.pipelineStop, () => pm.stop())

app.on('before-quit', () => { void pm.stop() }) // best-effort; Phase 7 adds launch-time orphan detection
```

### Renderer subscription with cleanup (App.tsx)
```typescript
// src/renderer/src/App.tsx
useEffect(() => {
  const off = window.api.onStdout(({ text }) => appendToPane(text))
  const offExit = window.api.onExit(({ code }) => appendToPane(`\n[process exited: ${code}]\n`))
  return () => { off(); offExit() } // unsubscribe — no leaked IpcRenderer listeners
}, [])
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Tail log files for live view | Tail the spawned `run.ps1` **stdout pipe** | Established by project ARCHITECTURE Finding 1 (run.ps1 writes logs atomically at step-end) | Log-tailing is History-only (Phase 8); live = stdout. |
| `nodeIntegration:true` + raw `ipcRenderer` in renderer | `contextIsolation:true` + `sandbox:true` + typed `contextBridge` | Electron secure defaults (locked in Phase 1) | All Node access stays in main; preload exposes narrow verbs. |
| `child.kill()` | `taskkill /PID <pid> /T /F` | Windows process-tree reality | Prevents orphaned paid claude sessions. |

**Deprecated/outdated:**
- Per-chunk `toString()` decoding — superseded by `StringDecoder`/`TextDecoder` streaming decode.
- `remote` module / exposing `fs`/`child_process` to renderer — removed/forbidden under the locked security posture.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The redirected pipe encoding is *unknown until measured* (could be UTF-8, OEM cp, or UTF-16LE) | §3 / Pitfall 1 | This is the whole point of the spike — A1 is a hypothesis the phase resolves, not a claim to trust. If skipped, Phase 3 parser regexes may silently never match. |
| A2 | `iconv-lite@^0.6.3` is the current stable line | Standard Stack | Low — verify with `npm view` only if a non-UTF-8 pipe forces adding it. |
| A3 | run.ps1 itself (the PowerShell engine, not claude) writes little/nothing to its own stderr in normal runs | §2 / Pitfall 7 | Low — capturing stderr regardless makes this safe; only affects display volume. |
| A4 | `windowsHide:true` fully suppresses any console flash for the PS child | §1 | Low — cosmetic; verify visually during the spike. |
| A5 | A `-DryRun` spawn exercises the full stdout path enough to validate plumbing (banners only, no claude body) | §6 | Medium — DryRun validates spawn+stream+kill+banner-encoding but NOT the step-end body burst or body encoding; a real/limited run is required for full granularity+encoding evidence (see §6). |

## Open Questions

1. **Exact pipe encoding of the claude body block**
   - What we know: run.ps1 sets console UTF-8 (lines 55-56); the body comes from `cmd /c claude ... 2>&1` (line 215) through `Out-String` (line 218) then `Write-Host` (line 219).
   - What's unclear: whether the redirected pipe delivers that block as UTF-8, an OEM codepage, or UTF-16LE — and whether the `cmd /c` layer re-encodes.
   - Recommendation: resolve empirically in §6 with a real (or `-LimitWaitMinutes`-bounded) run that produces at least one claude body; hex-dump the first body bytes specifically, not just the banner bytes.

2. **Whether to set the codepage ourselves vs. rely on run.ps1**
   - What we know: run.ps1 already sets console encoding; we can additionally wrap with `chcp 65001` or set child `[Console]::OutputEncoding` via a `-Command` prelude.
   - What's unclear: whether our intervention helps or double-encodes once the pipe (not console) is the sink.
   - Recommendation: measure first with the plain `-File` invocation; only add a codepage prelude if measurement shows corruption, and re-measure. Document the final decision for Phase 3.

3. **Burst size of the step-end body (backpressure tuning input)**
   - Recommendation: record the largest single-step body byte count during §6 so Phase 3 can size the ring buffer and debounce.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| `powershell.exe` (Windows PowerShell 5.1) | Spawning run.ps1 | ✓ (Windows 11 system) | 5.1 (system) | None — hard requirement (project is Windows-only) |
| `C:\tmp\autopilot\run.ps1` | The artifact under test | ✓ | read 2026-06-21 (264 lines) | None — spike target |
| `taskkill` | Tree-kill | ✓ (Windows built-in) | system | None needed |
| `child_process` / `string_decoder` (Node built-ins) | spawn + decode | ✓ | bundled w/ Electron 39.8.10 | None needed |
| `claude` CLI on PATH | Real (non-DryRun) run only | `[ASSUMED ✓]` (used by the autopilot daily per MEMORY) | — | `-DryRun` spawn validates plumbing without claude |
| `iconv-lite` | Decode IF pipe is non-UTF-8 | ✗ (not installed) | — | Built-in `TextDecoder('utf-16le')` covers the UTF-16 case without a dep |

**Missing dependencies with no fallback:** None — the happy path uses only built-ins + system tools.
**Missing dependencies with fallback:** `iconv-lite` (add only if §6 proves a legacy codepage; UTF-16LE has a built-in fallback).

## Validation Architecture

> Nyquist validation is enabled (no `workflow.nyquist_validation:false` found). This is a **spike**, so the central question is: which criteria are *empirically observable* (must be confirmed by running real `run.ps1`, not asserted) vs *code-structural* (verifiable by `tsc`/reading code). This section drives creation of a VALIDATION.md and the `EMPIRICAL-FINDINGS.md` deliverable.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest (scaffolded in Phase 1 per ROADMAP 01-PLAN-01) |
| Config file | `[ASSUMED]` vitest config from electron-vite react-ts template (verify in Wave 0; Phase 1 added Vitest) |
| Quick run command | `npx vitest run` (unit) |
| Full suite command | `npx vitest run` + `npx tsc --noEmit -p tsconfig.node.json` (the locked gate) |

### Success Criterion → Observability classification
| Criterion | Type | Observable signal that proves it | Sampling fidelity |
|-----------|------|----------------------------------|-------------------|
| 1. Spawn run.ps1 and see stdout live in a streaming pane | **Empirical** | Banner lines (`Loaded N step(s)`, `=== [i/N] ... ===`) appear in the renderer pane **while the process is still alive**, timestamped before exit | Must be observed against **real `run.ps1`** (a `-DryRun` spawn suffices for banners); a synthetic `echo` does NOT prove run.ps1's buffering behavior |
| 2. Correct decoding (no mojibake) + partial-line reassembly into whole lines | **Empirical (encoding) + code-structural (line buffer)** | (a) A known non-ASCII glyph from real output renders correctly in the pane; (b) unit test feeds split-mid-multibyte Buffers to the decoder/line-buffer and asserts whole correct lines | Encoding MUST be verified on **real run.ps1 output bytes** (hex-dump of first chunk), NOT a synthetic UTF-8 echo. Line-buffer reassembly is unit-testable with crafted chunk splits. |
| 3. Empirical streaming granularity documented (live banners/waits vs step-end body) | **Empirical (the core deliverable)** | A timestamped transcript across **at least one full step including a claude body**, showing banner lines arriving live, then the body block arriving in one burst at step-end; written into `EMPIRICAL-FINDINGS.md` | MUST cover a real claude body (one full step). DryRun is insufficient for granularity because it never invokes claude. Requires a real/limited run. |
| 4. Tree-kill + PID tracking designed in from first spawn | **Code-structural + empirical** | (a) `tsc` + code review confirm `child.pid` captured synchronously and `taskkill /T /F` path exists in ProcessManager from the start; (b) empirical: after Stop during a real run, `tasklist` shows no lingering `powershell.exe`/`claude.exe`/`node.exe` from this tree | Structural is `tsc`/review. Orphan-absence MUST be checked against a real spawned tree (tasklist before/after), not a DryRun (DryRun spawns no grandchildren). |

### Sampling Rate
- **Per task commit:** `npx tsc --noEmit -p tsconfig.node.json` + `npx vitest run` (line-buffer/decoder unit tests).
- **Per wave merge:** full suite + a manual `-DryRun` spawn smoke (criterion 1 banners + criterion 4 clean exit).
- **Phase gate:** one real/limited `run.ps1` run capturing the §6 transcript (criteria 2 encoding, 3 granularity, 4 orphan-absence) recorded in `EMPIRICAL-FINDINGS.md`; full suite green before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `src/main/process-manager.ts` — the unit under test (NEW).
- [ ] `tests/process-manager.test.ts` (or co-located) — decoder + line-buffer split-mid-multibyte tests, taskkill-race (exit 128 → ok) test with mocked `exec`, argv-builder test. Covers REQ MONITOR-02 structurally.
- [ ] Confirm Vitest config/runner from Phase 1 scaffold (electron-vite template); if absent: `npm install -D vitest`.
- [ ] `EMPIRICAL-FINDINGS.md` (phase dir) — the empirical deliverable template (encoding + granularity timeline + recommended decoder + surprises). This is NOT an automated test but IS a gating artifact; VALIDATION.md should require its existence and completeness.

*(Empirical criteria 1-3 and the orphan-absence half of 4 cannot be reduced to a headless unit test — they require running real `run.ps1`. The VALIDATION.md must therefore include a manual/observed validation step, not only `vitest`/`tsc`.)*

## §6 Empirical Validation Methodology (criterion 3 deliverable — how to actually observe & record)

This is the heart of the spike. Recommended sequence:

1. **Safe smoke (DryRun):** `startPipeline({ dryRun:true })` → confirm banners stream live to the pane and the process exits 0. Validates spawn + stream + line-buffer + clean exit with zero risk (no claude invoked; run.ps1 line 143 path).
2. **Raw byte capture:** In `attach()`, before decoding, log `buf.subarray(0, 32).toString('hex')` of the **first** stdout chunk (and the first chunk of a claude body block specifically). Record: BOM present? (`efbbbf`/`fffe`), null-byte interleave? (UTF-16 signature), a known glyph's bytes.
3. **Real/limited run:** `startPipeline({})` (optionally a steps.txt with one cheap step, or rely on `-LimitWaitMinutes` semantics) → capture a **timestamped transcript** of: which lines arrive while alive vs. the step-end burst, the time gap during a claude turn (silence), and the rate-limit-wait line if hit.
4. **Stop/orphan check:** During the real run, call `stopPipeline()`, then `tasklist | findstr /i "powershell claude node"` → confirm no lingering tree (criterion 4 empirical).
5. **Write `EMPIRICAL-FINDINGS.md`** in the phase dir capturing, as Phase-3 ground truth:
   - Detected encoding + exactly how detected (hex evidence).
   - Recommended decoder (`StringDecoder('utf8')` vs `iconv-lite`/`TextDecoder('utf-16le')`).
   - Marker timeline: each marker (lines 98/141/152/188/219/241/255/263) tagged live vs step-end, with observed timing.
   - Largest single-burst body size (backpressure input).
   - Any surprises (BOM on pipe, `cmd /c` re-encoding, stderr noise, console flash).

## Sources

### Primary (HIGH confidence)
- `C:\tmp\autopilot\run.ps1` (264 lines, read in full 2026-06-21) — encoding lines 55-56, marker lines 98/141/143/152/188/215/218-220/241/255/263, params 22-29 — `[VERIFIED]`
- `.planning/research/ARCHITECTURE.md` — Finding 1 (atomic step-end logs), Finding 2 (console-only status), stdout marker table, taskkill pattern, decode/BOM notes — `[CITED]`
- `.planning/research/PITFALLS.md` — Pitfalls 1 (orphan tree), 2 (encoding), 3 (backpressure/partial-line), 4 (insecure renderer), 7 (PowerShell spawn), 9 (stderr) — `[CITED]`
- `.planning/research/STACK.md` — spawn vs exec vs utilityProcess, chokidar-for-history-only, child_process built-in — `[CITED]`
- Existing `src/main/index.ts`, `src/preload/index.ts`, `src/shared/ipc.ts`, `tsconfig.node.json` — current IPC contract + security posture to extend — `[VERIFIED]`
- Electron docs via Context7 `/websites/electronjs` — `contextBridge` listener exposure, `ipcRenderer.on` event-hiding, MessagePort streaming, child stdout `'data'` — `[VERIFIED: Context7]`
- Local `node -e` checks — `string_decoder` built-in OK; `iconv-lite` not installed; Electron 39.8.10 — `[VERIFIED]`

### Secondary (MEDIUM confidence)
- PITFALLS.md cited GitHub issues (electron #16317/#6120/#9862; node detached-PowerShell #8795) and MS Learn `about_PowerShell_exe` (PS 5.1) — process lifecycle, `-NoProfile`/`-ExecutionPolicy Bypass`/`-File`, taskkill `/T /F` — `[CITED via PITFALLS.md]`

### Tertiary (LOW confidence)
- `iconv-lite` version line — `[ASSUMED]`, re-verify before adding.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — built-ins verified locally; alternatives reasoned from project research.
- Architecture/patterns: HIGH — extends an existing verified Phase-1 contract; Electron idioms Context7-verified.
- Granularity finding: HIGH — read directly from run.ps1 source (lines cited).
- Encoding finding: MEDIUM by design — the spike exists to measure it; do not assume.
- Pitfalls: HIGH — sourced from project PITFALLS.md (official-docs-backed) + run.ps1 facts.

**Research date:** 2026-06-21
**Valid until:** ~2026-07-21 (stable; Electron/Node built-ins and run.ps1 unlikely to churn in 30 days)
