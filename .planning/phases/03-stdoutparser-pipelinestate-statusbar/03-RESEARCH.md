# Phase 3: StdoutParser + PipelineState + StatusBar - Research

**Researched:** 2026-06-21
**Domain:** Pure line-parsing + main-owned state machine + React 19 status view over a locked Electron IPC contract
**Confidence:** HIGH

## Summary

Phase 3 turns the already-streaming `pipelineLine` event (one complete line per emit, plain UTF-8, ANSI already stripped on the pipe — `[VERIFIED: 02/EMPIRICAL-FINDINGS.md]`) into authoritative typed `PipelineState` owned by the **main process**, and renders it as a StatusBar (step + progress bar, status pill, rate-limit countdown). The work splits cleanly into three pure, separately unit-testable units plus thin glue:

1. **`stdout-parser.ts`** — a pure `parseLine(line: string): ParsedEvent | null`. Each `run.ps1` marker has a verified anchored regex. Input is a *complete line*, so the parser never deals with chunk boundaries — `splitLines` already did that upstream `[VERIFIED: src/main/process-manager.ts:99-104]`.
2. **`pipeline-state.ts`** — a pure reducer `reducePipeline(state, event, now): PipelineState`. The reducer owns the MONITOR-04 state machine and captures the absolute `resumeAt` epoch at parse time for MONITOR-05.
3. **`StatusBar.tsx`** — a pure React 19 view. Pulls state once on mount via a new `pipeline:state:get` invoke, subscribes to `pipeline:state:changed` deltas, and ticks a local `setInterval` computing `resumeAt - Date.now()` (no accumulator → no drift).

The IPC contract is extended additively: two new channels (`pipelineStateGet` invoke, `pipelineStateChanged` event), one new payload type (`PipelineState`), two new `Api` methods. Nothing existing changes, so the Phase 2 contract stays intact `[VERIFIED: src/shared/ipc.ts, 02-02-SUMMARY.md]`.

**Primary recommendation:** Put the parser and reducer in `src/shared/` (vitest `node` env already covers `src/shared/**` `[VERIFIED: vitest.config.ts]`), wire them in `src/main/` against the existing `send`-sink, extend `ipc.ts`/preload additively, and render a single `StatusBar.tsx`. Keep main as the single source of truth; the renderer is a pure view that survives `location.reload()` by pulling on mount.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Line → ParsedEvent (regex) | shared (pure) | — | No electron/node import needed; unit-tested under node vitest env, identical to `line-buffer.ts` |
| State machine / reducer | shared (pure) | main (host) | Pure `(state, event, now) => state`; main holds the live instance |
| PipelineState ownership (SoT) | **main** | — | Criterion 4: survives renderer reload because it lives outside the renderer |
| `resumeAt` capture (absolute) | main (at parse time) | — | Criterion 3: authoritative instant captured once when the limit line is parsed |
| Countdown tick (display) | renderer | — | Display-only; recomputes `resumeAt - Date.now()` each tick, never accumulates |
| Status pill / progress bar | renderer | — | Pure view of pulled+subscribed state |
| state:get / state:changed IPC | preload bridge | main (handler/emitter) | Additive channels on the locked contract |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| react | 19.2.1 | StatusBar view + hooks | `[VERIFIED: package.json]` already the renderer framework |
| react-dom | 19.2.1 | render | `[VERIFIED: package.json]` |
| electron | 39.2.6 | ipcMain.handle / webContents.send | `[VERIFIED: package.json]` IPC already used in Phase 2 |
| vitest | 3.2.6 | unit tests (node env) | `[VERIFIED: package.json + vitest.config.ts]` covers `src/shared/**` + `src/main/**` |
| typescript | bundled | types | `[VERIFIED: tsconfig.web.json / tsconfig.node.json]` |

**No new dependencies.** Phase 3 is pure logic + one React component + two IPC channels. `[VERIFIED: package.json — react^19.2.1, react-dom^19.2.1, @types/react^19.2.7, electron^39.2.6, vitest^3.2.6, electron-vite^5.0.0]`

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Hand-rolled reducer | useReducer in renderer | REJECTED — state must live in main (criterion 4); a renderer reducer dies on reload |
| Re-pushing full snapshot each line | Compute deltas | Full-snapshot push is simpler and the payload is tiny (~8 fields); **recommend pushing the full `PipelineState` on every change** — "delta" here just means "an event fires per change", not a diff object |
| `useSyncExternalStore` for subscription | `useEffect` subscribe | `useEffect` + the existing `sub<T>` unsubscribe helper matches App.tsx conventions `[VERIFIED: src/renderer/src/App.tsx:17-29]`; `useSyncExternalStore` is overkill for a single window |

## Architecture Patterns

### System Architecture Diagram

```
run.ps1 stdout (plain UTF-8, ANSI stripped on pipe)
        │  child.stdout 'data' (2-3 pipe writes per Write-Host)
        ▼
ProcessManager.attach → StreamDecoder (StringDecoder + splitLines carry-over)
        │  emits per COMPLETE line
        ▼
  send(IpcChannels.pipelineLine, { stream:'stdout', line })   ◄── existing seam
        │
        ├──────────────────────────► (existing) renderer live pane via pipelineStdout (raw)
        │
        ▼  NEW: same send-sink path also feeds the parser in MAIN
  parseLine(line) ──► ParsedEvent | null
        │                     │ (null = ignore line)
        ▼                     ▼
  reducePipeline(state, event, Date.now())  ──► new PipelineState
        │
        ├─ if changed: send(IpcChannels.pipelineStateChanged, state)   (push)
        └─ cached as `currentState` in main, returned by:
              ipcMain.handle(IpcChannels.pipelineStateGet) ──► state   (pull)
        │
        ▼ IPC boundary (contextBridge, sandbox:true)
  StatusBar.tsx
    mount: window.api.getPipelineState() ──► seed state  (survives reload)
    subscribe: window.api.onPipelineState(setState)
    setInterval 1s while status==='waiting': now = Date.now(); remaining = resumeAt - now
        │
        ▼
  [ step 3 of 27 ][███████░░░] [● Running] [resume in 46:12]
```

Exit handling: `pipelineExit` `{ code }` also feeds the reducer (an exit event) so exit-code disambiguates Done/Error.

### Recommended Project Structure
```
src/
├── shared/
│   ├── stdout-parser.ts        # NEW pure parseLine() — regexes + marker→event
│   ├── stdout-parser.test.ts   # NEW node-env unit tests (one per marker + tolerance cases)
│   ├── pipeline-state.ts       # NEW PipelineState type + reducePipeline() + initialState
│   ├── pipeline-state.test.ts  # NEW node-env state-machine tests
│   └── ipc.ts                  # EDIT additively: 2 channels, 1 payload, 2 Api methods
├── main/
│   ├── index.ts                # EDIT: instantiate PipelineTracker, wire send-sink + state:get handle
│   └── pipeline-tracker.ts     # NEW thin host: holds currentState, onLine()/onExit(), pushes changed
├── preload/
│   └── index.ts                # EDIT additively: getPipelineState + onPipelineState
└── renderer/src/
    ├── App.tsx                 # EDIT: mount <StatusBar/> above the live pane
    └── components/
        └── StatusBar.tsx       # NEW pure view (pull on mount, subscribe, countdown tick)
```

### Pattern 1: Pure parser consuming complete lines
**What:** `parseLine(line) → ParsedEvent | null`. No state, no electron import, no chunk handling.
**When to use:** every `pipelineLine` payload where `stream === 'stdout'`.
**Example:**
```typescript
// src/shared/stdout-parser.ts
// Source: regexes derived from C:\tmp\autopilot\run.ps1 lines 98,141,152,175,188,227,241,257,263
//         + 02/EMPIRICAL-FINDINGS.md (ANSI already stripped; lines are complete)

// Defensive ANSI strip even though the pipe already strips them [VERIFIED: 02 findings].
// eslint-disable-next-line no-control-regex
const ANSI = /\[[0-9;]*m/g

export type ParsedEvent =
  | { kind: 'loaded'; total: number; startAt: number }
  | { kind: 'step'; current: number; total: number; task: string }
  | { kind: 'model'; model: string }
  | { kind: 'shell'; task: string }
  | { kind: 'committed'; step: number }
  | { kind: 'noChanges'; step: number }
  | { kind: 'limit'; step: number; attempt: number; waitMin: number; resumeHHmm: string }
  | { kind: 'stopping'; raw: string }
  | { kind: 'complete' }

// Anchored, ^\s*-tolerant (run.ps1 indents most sub-step markers with two spaces).
const RE_LOADED    = /^Loaded (\d+) step\(s\)\. Starting at (\d+)\./
const RE_STEP      = /^=== \[(\d+)\/(\d+)\] (.*) ===$/
const RE_MODEL     = /^\s*\[model: (.+?)\]\s*$/
const RE_SHELL     = /^\s*\[shell\] (.*)$/
const RE_COMMITTED = /^\s*Committed step (\d+)\./
const RE_NOCHANGE  = /^\s*Step (\d+) made no file changes/
const RE_LIMIT     = /^\s*Usage limit hit at step (\d+) \(attempt (\d+)\)\. Waiting (\d+) min, resume ~(\d{2}:\d{2})\./
const RE_STOPPING  = /Stopping\.$/
const RE_COMPLETE  = /^Pipeline complete\.$/

export function parseLine(rawLine: string): ParsedEvent | null {
  const line = rawLine.replace(ANSI, '')
  let m: RegExpMatchArray | null

  if ((m = line.match(RE_LOADED)))    return { kind: 'loaded', total: +m[1], startAt: +m[2] }
  if ((m = line.match(RE_STEP)))      return { kind: 'step', current: +m[1], total: +m[2], task: m[3].trim() }
  if ((m = line.match(RE_MODEL)))     return { kind: 'model', model: m[1].trim() }
  if ((m = line.match(RE_SHELL)))     return { kind: 'shell', task: m[1] }
  if ((m = line.match(RE_COMMITTED))) return { kind: 'committed', step: +m[1] }
  if ((m = line.match(RE_NOCHANGE)))  return { kind: 'noChanges', step: +m[1] }
  if ((m = line.match(RE_LIMIT)))
    return { kind: 'limit', step: +m[1], attempt: +m[2], waitMin: +m[3], resumeHHmm: m[4] }
  if ((m = line.match(RE_COMPLETE)))  return { kind: 'complete' }
  // RE_STOPPING is checked LAST and is unanchored at start — it must not shadow others.
  if ((m = line.match(RE_STOPPING)))  return { kind: 'stopping', raw: line.trim() }
  return null
}
```

**Marker source verification** `[VERIFIED: C:\tmp\autopilot\run.ps1]`:
- L98 `Write-Host "Loaded $($steps.Count) step(s). Starting at $StartAt."` → no leading space → `^Loaded`.
- L141 `Write-Host "=== [$i/$($steps.Count)] $task ==="` → no leading space; `$task` may contain `===`-like text but the trailing ` ===$` anchor + greedy `(.*)` handles it (greedy `.*` eats inner ` === ` and stops at the final ` ===`).
- L152 `Write-Host "  [shell] $task"` → two-space indent → `^\s*`.
- L175/L255 `Write-Host "  Committed step $i."` → two-space indent.
- L257 `Write-Host "  Step $i made no file changes; nothing to commit."` → two-space indent.
- L188 `Write-Host "  [model: $($Matches[1])]"` → two-space indent.
- L241 `Write-Host "  Usage limit hit at step $i (attempt $attempt). Waiting $waitMin min, resume ~$($resumeAt.ToString('HH:mm'))."` → **two-space indent** → `^\s*` (CONTEXT.md table omitted the indent; the actual source has it `[VERIFIED: run.ps1:241]`).
- L227 `claude exited $exit at step $i (not a limit). Stopping.` and L163 `Shell step $i failed (exit $shellExit). Stopping.` → both end `Stopping.` → `Stopping\.$`.
- L263 `Write-Host "Pipeline complete."` → no leading space.

### Pattern 2: Pure reducer owning the state machine
**What:** `reducePipeline(state, event, now) → PipelineState`. `now` is injected (testability — no `Date.now()` inside the pure fn).
**Example:**
```typescript
// src/shared/pipeline-state.ts
import type { ParsedEvent } from './stdout-parser'

export type PipelineStatus = 'idle' | 'running' | 'waiting' | 'done' | 'error'

export interface PipelineState {
  status: PipelineStatus
  currentStep: number     // 0 when unknown
  totalSteps: number      // 0 until 'loaded' or first 'step'
  currentTask: string | null
  model: string | null
  attempt: number         // current retry attempt for the active step (0 until first limit)
  resumeAt: number | null // ABSOLUTE epoch ms; null unless status==='waiting'
  lastError: string | null
}

export const initialState: PipelineState = {
  status: 'idle', currentStep: 0, totalSteps: 0, currentTask: null,
  model: null, attempt: 0, resumeAt: null, lastError: null,
}

// Pure. `now` injected so tests are deterministic. Returns a NEW object on change.
export function reducePipeline(s: PipelineState, e: ParsedEvent | { kind: 'exit'; code: number | null }, now: number): PipelineState {
  switch (e.kind) {
    case 'loaded':
      return { ...s, status: 'running', totalSteps: e.total }
    case 'step':
      // A 'step' after 'waiting' is the resume → back to running, clear countdown.
      return { ...s, status: 'running', currentStep: e.current, totalSteps: e.total,
               currentTask: e.task, model: null, resumeAt: null }
    case 'model':
      return { ...s, model: e.model }
    case 'shell':
      return { ...s, currentTask: e.task, model: null }
    case 'committed':
    case 'noChanges':
      return s // step-done markers; no status change (next 'step' advances)
    case 'limit':
      return { ...s, status: 'waiting', attempt: e.attempt,
               resumeAt: now + e.waitMin * 60_000 }       // ABSOLUTE instant captured here
    case 'stopping':
      return { ...s, status: 'error', resumeAt: null, lastError: e.raw }
    case 'complete':
      return { ...s, status: 'done', resumeAt: null }
    case 'exit': {
      // Exit-code disambiguation: only act if not already terminal.
      if (s.status === 'done' || s.status === 'error') return s
      return e.code === 0
        ? { ...s, status: 'done', resumeAt: null }
        : { ...s, status: 'error', resumeAt: null,
            lastError: s.lastError ?? `process exited ${e.code}` }
    }
    default:
      return s
  }
}
```

**State machine (MONITOR-04)** `[VERIFIED: CONTEXT.md state machine + run.ps1 control flow]`:
`idle` → (`loaded` or first `step`) → `running` → (`limit`) → `waiting` → (next `step`) → `running` → … → (`complete` / `exit 0`) → `done`; (`stopping` / `exit ≠0`) → `error`. Terminal states (`done`/`error`) are sticky — a late `exit` event cannot override them (the exit-vs-Stopping race, Pitfall below).

### Pattern 3: Main-owned tracker (host for the pure reducer)
```typescript
// src/main/pipeline-tracker.ts
import { parseLine } from '../shared/stdout-parser'
import { initialState, reducePipeline, type PipelineState } from '../shared/pipeline-state'
import { IpcChannels, type PipelineLinePayload, type PipelineExitPayload } from '../shared/ipc'

type SendFn = (channel: string, payload: unknown) => void

export class PipelineTracker {
  private state: PipelineState = initialState
  constructor(private readonly send: SendFn) {}

  get(): PipelineState { return this.state }

  onLine({ stream, line }: PipelineLinePayload): void {
    if (stream !== 'stdout') return
    const event = parseLine(line)
    if (!event) return
    this.commit(reducePipeline(this.state, event, Date.now()))
  }

  onExit({ code }: PipelineExitPayload): void {
    this.commit(reducePipeline(this.state, { kind: 'exit', code }, Date.now()))
  }

  /** Reset to idle on a fresh start so a new run doesn't inherit done/error. */
  reset(): void { this.commit(initialState) }

  private commit(next: PipelineState): void {
    if (next === this.state) return            // reducer returns same ref when unchanged
    this.state = next
    this.send(IpcChannels.pipelineStateChanged, next)
  }
}
```

Wiring in `src/main/index.ts`: instantiate `tracker = new PipelineTracker(send)` with the **same** `send` callback; in the existing `pm` send-sink, also feed the tracker. Cleanest seam — wrap the send callback:
```typescript
// src/main/index.ts (sketch)
let tracker: PipelineTracker
const send = (channel: string, payload: unknown): void => {
  mainWindow?.webContents.send(channel, payload)
  if (channel === IpcChannels.pipelineLine) tracker.onLine(payload as PipelineLinePayload)
  else if (channel === IpcChannels.pipelineExit) tracker.onExit(payload as PipelineExitPayload)
}
tracker = new PipelineTracker(send)            // tracker also uses send to push state:changed
const pm = new ProcessManager(send)
// in pipelineStart handler, call tracker.reset() before pm.start(...)
ipcMain.handle(IpcChannels.pipelineStateGet, () => tracker.get())
```
This keeps `ProcessManager` untouched (it already takes a `send` sink `[VERIFIED: process-manager.ts:47]`) and routes both renderer push and tracker feed through one function.

### Pattern 4: React 19 countdown without drift
**What:** local `setInterval`, recompute from absolute `resumeAt` each tick — never accumulate.
**Example:**
```typescript
// inside StatusBar.tsx
const [nowMs, setNowMs] = useState(() => Date.now())
useEffect(() => {
  if (state.status !== 'waiting' || state.resumeAt == null) return
  const id = setInterval(() => setNowMs(Date.now()), 1000)  // tick sets fresh Date.now()
  return () => clearInterval(id)                              // cleanup on status change/unmount
}, [state.status, state.resumeAt])
const remainingMs = state.resumeAt != null ? Math.max(0, state.resumeAt - nowMs) : 0
```
This avoids stale-closure drift: the interval callback reads nothing from a closure except `setNowMs` (stable), and `remainingMs` is derived during render from the *current* `resumeAt` and `nowMs`. `[CITED: react.dev/learn/removing-effect-dependencies — the "increment by 1" stale-closure bug is avoided by not reading mutable values inside the interval]` `[CITED: react.dev/reference/react/StrictMode — effect cleanup returns clearInterval]`. No `useEffectEvent` needed because the tick is value-free (just `Date.now()`).

### Anti-Patterns to Avoid
- **Parsing raw `pipelineStdout` chunks:** raw chunks are 2–3 fragments per `Write-Host` `[VERIFIED: 02 findings]`; regexes would miss split markers. Always parse `pipelineLine`.
- **`Date.now()` inside the pure reducer/parser:** breaks deterministic tests; inject `now`.
- **Accumulating `remaining -= 1000` each tick:** drifts when the tab is backgrounded/throttled. Recompute from `resumeAt`.
- **Storing state only in the renderer:** dies on `location.reload()` (criterion 4). Main owns it.
- **Trusting `resume ~HH:mm` for the countdown:** it's display-only and ambiguous across midnight; `waitMin` is authoritative `[VERIFIED: run.ps1:241-243 — Start-Sleep uses $waitMin*60, HH:mm is a formatted echo]`.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Chunk → line reassembly | A buffering parser | existing `splitLines` carry-over | Already done in `StreamDecoder` `[VERIFIED: process-manager.ts:25-42]` |
| IPC subscribe/unsubscribe | New listener plumbing | existing `sub<T>` helper | Returns unsubscribe; matches App.tsx `[VERIFIED: preload/index.ts:13-17]` |
| Channel name constants | String literals | `IpcChannels` enum | Single source of truth `[VERIFIED: ipc.ts:4-11]` |
| ANSI stripping | Full ANSI parser | one regex (defensive) | Pipe already strips them `[VERIFIED: 02 findings]` |

**Key insight:** Phase 2 deliberately split pure logic (`line-buffer.ts`, `StreamDecoder`) from side-effects (`ProcessManager`). Phase 3 mirrors that exactly: pure `parseLine` + `reducePipeline` in `src/shared`, side-effect host `PipelineTracker` in `src/main`.

## Common Pitfalls

### Pitfall 1: `total` only appears on `Loaded` and `=== [i/N] ===` lines
**What goes wrong:** progress bar shows `step 3 of 0` if you read total from a line that lacks it.
**How to avoid:** reducer only updates `totalSteps` on `loaded`/`step` events (both carry N). Render guards `totalSteps > 0` before drawing the bar. `[VERIFIED: run.ps1:98,141]`

### Pitfall 2: Waiting → Running transition detection
**What goes wrong:** after a `limit` line, the script `Start-Sleep`s then retries the SAME step; status stays `waiting` forever if you wait for a *new* step number.
**How to avoid:** any subsequent `step` event (even the same `current`, because run.ps1 re-prints `=== [i/N] ===`? — NO: on retry it loops *inside* the `while` and does NOT re-print the header). The reliable resume signal is the **next `model`/`shell`/`committed`/`step` marker, or `exit`**. Recommend: treat the **next non-null parsed event of any kind after `limit`** as resume → set `running` (the reducer already does this for `step`; extend to also clear `waiting` on `model`/`shell`/`committed`/`complete`). `[VERIFIED: run.ps1:197-245 — retry loops without reprinting the `===` header]` This is the Phase 9 hook point.

> Implementation note for the planner: in `reducePipeline`, when `s.status === 'waiting'`, treat `model`/`shell`/`committed`/`noChanges`/`complete` events as also setting `status:'running'` (clearing `resumeAt`) before applying their own effect. A dedicated test must cover "limit → committed clears waiting".

### Pitfall 3: exit-vs-`Stopping.` race for Done/Error
**What goes wrong:** `Stopping.` (error) is printed, *then* the process exits non-zero — two events both want to set status. Or `Pipeline complete.` then exit 0 — redundant.
**How to avoid:** terminal states are sticky in the reducer (`if status is done|error, exit event is a no-op`). `stopping` sets `error` with the real message; a following non-zero `exit` is absorbed. `complete` sets `done`; following `exit 0` absorbed. `[VERIFIED: reducer 'exit' case guards terminal status]`

### Pitfall 4: Duplicate / partial markers
**What goes wrong:** `Committed step 3.` fires for step 3 but you treat it as advancing to a new step.
**How to avoid:** `committed`/`noChanges` are **no-ops for step advancement** — only `step` advances `currentStep`. Partial lines can't occur (parser eats complete lines only). `[VERIFIED: process-manager.ts emits per complete line]`

### Pitfall 5: Renderer reload loses state
**What goes wrong:** user reloads (Ctrl+R) mid-run, StatusBar shows idle.
**How to avoid:** main holds `currentState`; StatusBar `getPipelineState()` on mount seeds it, then subscribes. (Criterion 4.) `[VERIFIED: CONTEXT.md architectural constraints]`

### Pitfall 6: Parser greedily matching `Stopping.`
**What goes wrong:** `RE_STOPPING` is unanchored at the start (`Stopping\.$`), so it could match a benign line ending in "Stopping." 
**How to avoid:** check `RE_STOPPING` **last** (after all anchored markers) so specific markers win. Only `... Stopping.` error lines reach it in practice `[VERIFIED: run.ps1:163,227 are the only `Stopping.` emitters]`.

### Pitfall 7: `currentStep` on `loaded` with `StartAt > 1`
**What goes wrong:** resume run (`-StartAt 4`) prints `Loaded 27 step(s). Starting at 4.` — `currentStep` would be 0 until the first `step` line.
**How to avoid:** acceptable — the first `=== [4/27] ===` arrives immediately after and sets `currentStep`. Optionally seed `currentStep = startAt` on `loaded` for a cleaner first frame. Recommend seeding. `[VERIFIED: run.ps1:98,137]`

## Code Examples

### StatusBar component (React 19)
```tsx
// src/renderer/src/components/StatusBar.tsx
import { useEffect, useState } from 'react'
import type { PipelineState, PipelineStatus } from '../../../shared/pipeline-state'

const COLORS: Record<PipelineStatus, string> = {
  idle:    '#888',
  running: '#3b82f6',
  waiting: '#f59e0b',
  done:    '#22c55e',
  error:   '#ef4444',
}
const LABEL: Record<PipelineStatus, string> = {
  idle: 'Idle', running: 'Running', waiting: 'Waiting', done: 'Done', error: 'Error',
}

function mmss(ms: number): string {
  const s = Math.floor(ms / 1000)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

export default function StatusBar(): React.JSX.Element {
  const [state, setState] = useState<PipelineState | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  // Pull current state on mount (survives reload), then subscribe to deltas.
  useEffect(() => {
    window.api.getPipelineState().then(setState).catch(() => {})
    const off = window.api.onPipelineState(setState)
    return off
  }, [])

  // Drift-free countdown: tick only while waiting; recompute from absolute resumeAt.
  useEffect(() => {
    if (state?.status !== 'waiting' || state.resumeAt == null) return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [state?.status, state?.resumeAt])

  if (!state) return <div style={{ fontSize: 12, color: '#888' }}>…</div>

  const pct = state.totalSteps > 0 ? Math.round((state.currentStep / state.totalSteps) * 100) : 0
  const remaining = state.resumeAt != null ? Math.max(0, state.resumeAt - nowMs) : 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{
          fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 10,
          color: '#fff', background: COLORS[state.status],
        }}>● {LABEL[state.status]}</span>
        <span style={{ fontSize: 12, color: '#555' }}>
          {state.totalSteps > 0 ? `step ${state.currentStep} of ${state.totalSteps}` : '—'}
        </span>
        {state.model && <span style={{ fontSize: 11, color: '#888' }}>[{state.model}]</span>}
        {state.status === 'waiting' && (
          <span style={{ fontSize: 12, color: COLORS.waiting, marginLeft: 'auto' }}>
            resume in {mmss(remaining)}
          </span>
        )}
      </div>
      <div style={{ height: 6, background: '#eee', borderRadius: 3, overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', background: COLORS[state.status],
                      transition: 'width 200ms' }} />
      </div>
      {state.currentTask && (
        <div style={{ fontSize: 11, color: '#666', whiteSpace: 'nowrap', overflow: 'hidden',
                      textOverflow: 'ellipsis' }}>{state.currentTask}</div>
      )}
      {state.lastError && state.status === 'error' && (
        <div style={{ fontSize: 11, color: COLORS.error }}>{state.lastError}</div>
      )}
    </div>
  )
}
```
Mount in `App.tsx` above the live `<pre>`: `import StatusBar from './components/StatusBar'` then `<StatusBar />`. `[VERIFIED: App.tsx structure — single <main>, component slot is trivial]`. The relative import `../../../shared/pipeline-state` for a *type-only* import is fine under `tsconfig.web.json` (it includes `src/renderer/src/**`; type imports of shared types cross-compile cleanly because they erase). If TS path resolution complains, the planner may copy `PipelineState`/`PipelineStatus` into `ipc.ts` (renderer already imports payloads from `../shared/ipc` via preload types) — **recommend defining `PipelineState` in `ipc.ts`** so both tiers share it without a cross-`src` relative import. See "Reuse vs new files".

### ipc.ts additions (additive — nothing existing changes)
```typescript
// src/shared/ipc.ts  (ADD to existing IpcChannels object)
  pipelineStateGet: 'pipeline:state:get',
  pipelineStateChanged: 'pipeline:state:changed',

// ADD payload type (the single source of truth for the state shape):
export type PipelineStatus = 'idle' | 'running' | 'waiting' | 'done' | 'error'
export interface PipelineState {
  status: PipelineStatus
  currentStep: number
  totalSteps: number
  currentTask: string | null
  model: string | null
  attempt: number
  resumeAt: number | null
  lastError: string | null
}

// ADD to Api interface:
  getPipelineState: () => Promise<PipelineState>
  onPipelineState: (cb: (state: PipelineState) => void) => () => void
```
> Recommendation: put `PipelineState`/`PipelineStatus` in `ipc.ts`, and have `pipeline-state.ts` `import type { PipelineState } from './ipc'` re-export it. This gives one shape across main+preload+renderer with no cross-`src` relative import from the renderer.

### preload additions
```typescript
// src/preload/index.ts (ADD to api object)
  getPipelineState: () => ipcRenderer.invoke(IpcChannels.pipelineStateGet),
  onPipelineState: (cb) => sub<PipelineState>(IpcChannels.pipelineStateChanged, cb),
```
`[CITED: Electron ipcRenderer.invoke/ipcMain.handle for request/response; webContents.send/ipcRenderer.on for push — same pattern Phase 2 already uses VERIFIED in preload/index.ts]`

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `useEffect` manual subscription | also `useSyncExternalStore` | React 18+ | For a single window, `useEffect`+`sub<T>` is idiomatic here and matches existing code; no change needed |
| class-component timers | hooks + `clearInterval` cleanup | React 16.8+ | StatusBar uses function component + effect cleanup `[CITED: react.dev StrictMode]` |
| `useEffectEvent` for timers reading state | only when interval reads changing values | React 19 | Not needed — our tick is value-free (`Date.now()` only) |

**Deprecated/outdated:** none relevant. No new libraries.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | On a rate-limit retry, run.ps1 does NOT re-print the `=== [i/N] ===` header (it loops inside `while`) | Pitfall 2 | If it DOES re-print, the `step`-event resume path already covers it — low risk either way. Verified by reading run.ps1:197-245 (loop body has no `Write-Host "==="`), so this is actually `[VERIFIED]`, listed here only because the live-run resume cadence is `UNMEASURED-PENDING-REAL-RUN` per 02 findings |
| A2 | `claude` session stdout (the model's own text) never coincidentally matches an anchored marker regex | Parser | A line like `Pipeline complete.` inside claude output would false-positive `done`. Mitigated: markers are run.ps1-specific and anchored; claude output is indented/prose. Low risk; a `stream==='stdout'` + exact-anchor guard is the defense |
| A3 | The renderer relative type-import of `PipelineState` resolves under tsconfig.web | StatusBar | Mitigated by recommending the type live in `ipc.ts` (already a renderer-reachable module) |

## Open Questions

1. **Does live claude output ever emit a bare line that matches `Pipeline complete.` or `=== [i/N] ===`?**
   - What we know: markers are anchored and run.ps1-specific; ANSI-free; claude prose is typically indented or sentence-form.
   - What's unclear: real-run cadence is `UNMEASURED-PENDING-REAL-RUN` `[VERIFIED: 02 findings]`.
   - Recommendation: ship the anchored regexes; add a real-run smoke test in a later phase. Risk is cosmetic (a transient wrong status), self-corrects on the next real marker.

2. **`attempt` display:** CONTEXT lists `attempt` in state but no criterion renders it.
   - Recommendation: keep it in `PipelineState` (cheap, Phase 9/notifications may want it), don't render it in Phase 3's StatusBar.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| react / react-dom | StatusBar | ✓ | 19.2.1 | — |
| electron ipcMain/webContents | state channels | ✓ | 39.2.6 | — |
| vitest (node env) | parser/reducer tests | ✓ | 3.2.6 | — |
| Context7 MCP | React 19 docs citation | ✓ | — | already used |

No missing dependencies. Phase 3 is code-only on an existing stack.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 3.2.6 |
| Config file | `vitest.config.ts` (include `src/shared/**/*.test.ts`, `src/main/**/*.test.ts`; env `node`) |
| Quick run command | `node node_modules/vitest/vitest.mjs run src/shared/stdout-parser.test.ts src/shared/pipeline-state.test.ts` |
| Full suite command | `node node_modules/vitest/vitest.mjs run src/main src/shared` |

> Note: `vitest.config.ts` does NOT include `src/renderer/**` and env is `node`. The StatusBar component is **not** unit-tested in Phase 3 (no jsdom configured); it's verified manually/visually. All testable logic lives in the pure parser + reducer, which is the point of the `src/shared` split. If the planner wants a renderer test, that requires adding a jsdom env project — recommend deferring (out of scope; criteria are met by pure-logic tests + manual UI check).

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| MONITOR-01 | `=== [3/27] ===` → currentStep=3,totalSteps=27,task | unit | `vitest run src/shared/stdout-parser.test.ts -t step` | ❌ Wave 0 |
| MONITOR-01 | `Loaded 27 step(s)` → total=27, status running | unit | `vitest run src/shared/pipeline-state.test.ts -t loaded` | ❌ Wave 0 |
| MONITOR-04 | idle→running→waiting→running→done/error transitions | unit | `vitest run src/shared/pipeline-state.test.ts -t machine` | ❌ Wave 0 |
| MONITOR-04 | `Stopping.`→error; `Pipeline complete.`→done; exit-code disambig | unit | `vitest run src/shared/pipeline-state.test.ts -t terminal` | ❌ Wave 0 |
| MONITOR-05 | `Waiting 47 min` → resumeAt = now+47*60000 (now injected) | unit | `vitest run src/shared/pipeline-state.test.ts -t limit` | ❌ Wave 0 |
| MONITOR-05 | parser extracts waitMin from indented limit line | unit | `vitest run src/shared/stdout-parser.test.ts -t limit` | ❌ Wave 0 |

### Sampling Rate
- **Per task commit:** `node node_modules/vitest/vitest.mjs run src/shared/stdout-parser.test.ts src/shared/pipeline-state.test.ts`
- **Per wave merge:** `node node_modules/vitest/vitest.mjs run src/main src/shared`
- **Phase gate:** full suite green + `npx tsc --noEmit -p tsconfig.node.json` + `npx tsc --noEmit -p tsconfig.web.json` (both gates Phase 2 already runs `[VERIFIED: 02-02-SUMMARY.md gates]`).

### Wave 0 Gaps
- [ ] `src/shared/stdout-parser.test.ts` — one case per marker (loaded, step, model, shell, committed, noChanges, limit, stopping, complete) + tolerance cases (leading whitespace, ANSI-prefixed defensive, non-matching claude prose → null, greedy `===` inside task)
- [ ] `src/shared/pipeline-state.test.ts` — full state machine, terminal stickiness, exit disambiguation, `resumeAt` capture with injected `now`, waiting→running on next event
- [ ] (optional) `src/main/pipeline-tracker.test.ts` — feed lines through a fake `send`, assert pushed `state:changed` payloads + `get()` snapshot
- [ ] Framework install: none — vitest already present

## Security Domain

> `security_enforcement` not explicitly false in this phase; Phase 1 locked the posture. Phase 3 adds only serializable data channels — no new powerful surface.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V5 Input Validation | yes | `pipelineStart` opts already validated at the ipcMain boundary `[VERIFIED: index.ts:79-94]`; new `pipelineStateGet` takes no args; `pipelineStateChanged` is main→renderer push of plain data |
| V2 Auth / V3 Session / V4 Access | no | local single-window desktop app, no auth surface |
| V6 Cryptography | no | no secrets handled |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Renderer injecting state | Tampering | State is main-owned; `state:get` is read-only invoke, `state:changed` is one-way main→renderer; renderer cannot push state |
| contextIsolation bypass | Elevation | Unchanged: `contextIsolation:true, sandbox:true, nodeIntegration:false`, narrow `window.api` `[VERIFIED: index.ts:27-32, preload uses contextBridge]` |
| Marker injection via claude output | Tampering | Anchored regexes + `stream==='stdout'` guard; worst case is a transient cosmetic status (A2) — no privilege impact |

## Project Constraints (from CLAUDE.md)
Project `./CLAUDE.md` at the project root contains only placeholder `#test` lines `[VERIFIED: read]` — no actionable directives. The governing conventions come from the existing code:
- File header comment `// src/<path>` on every module `[VERIFIED: all src files]`
- Named exports for pure logic; default export for React components `[VERIFIED: line-buffer.ts named, App.tsx default]`
- Bare import specifiers, `../shared/ipc` relative imports `[VERIFIED: process-manager.ts, preload/index.ts]`
- `IpcChannels` enum for all channel names — no string literals `[VERIFIED: 02-02-SUMMARY.md deviation note]`
- Pure logic in `src/shared` (or testable `src/main` classes), side-effects isolated — mirror `StreamDecoder`/`ProcessManager` split `[VERIFIED: process-manager.ts]`

## Reuse vs New Files (recommended exact paths)

| Action | Path | Notes |
|--------|------|-------|
| NEW | `src/shared/stdout-parser.ts` | pure `parseLine` + `ParsedEvent` union; named exports |
| NEW | `src/shared/stdout-parser.test.ts` | node-env, one per marker + tolerance |
| NEW | `src/shared/pipeline-state.ts` | `reducePipeline` + `initialState`; **import `PipelineState`/`PipelineStatus` type from `./ipc`** |
| NEW | `src/shared/pipeline-state.test.ts` | node-env state machine |
| NEW | `src/main/pipeline-tracker.ts` | host class; holds state, pushes `state:changed`, answers `get()` |
| NEW (optional) | `src/main/pipeline-tracker.test.ts` | fake-send feed test |
| NEW | `src/renderer/src/components/StatusBar.tsx` | default export, pure view |
| EDIT | `src/shared/ipc.ts` | additive: 2 channels, `PipelineStatus`+`PipelineState` types, 2 Api methods |
| EDIT | `src/shared/ipc.test.ts` | add channel-name + Api signature assertions (mirror existing 12 tests) |
| EDIT | `src/preload/index.ts` | additive: `getPipelineState`, `onPipelineState` via existing `sub<T>` |
| EDIT | `src/main/index.ts` | wrap `send` to feed tracker; `tracker.reset()` in start handler; `handle(pipelineStateGet)` |
| EDIT | `src/renderer/src/App.tsx` | mount `<StatusBar />` above live `<pre>` |
| REUSE | `src/main/process-manager.ts` | UNCHANGED — already emits `pipelineLine`/`pipelineExit` via `send` |
| REUSE | `src/preload` `sub<T>` | UNCHANGED helper |
| REUSE | `src/shared/line-buffer.ts` | UNCHANGED — chunk→line already handled upstream |

## Sources

### Primary (HIGH confidence)
- `C:\tmp\autopilot\run.ps1` lines 1-264 — authoritative marker grammar (Loaded/===/model/shell/Committed/no-changes/Usage limit/Stopping/Pipeline complete), verified leading-whitespace on indented markers
- `src/shared/ipc.ts`, `src/main/process-manager.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/App.tsx`, `src/shared/line-buffer.ts` — locked contract + send-sink + conventions
- `02/EMPIRICAL-FINDINGS.md`, `02/02-02-SUMMARY.md`, `CONTEXT.md` — encoding/ANSI ground truth, locked IPC, state machine
- Context7 `/reactjs/react.dev` — useEffect cleanup, setInterval stale-closure pitfall, effect cleanup with clearInterval, external-store subscription pattern
- `vitest.config.ts`, `tsconfig.web.json`, `package.json` — test env + versions

### Secondary (MEDIUM confidence)
- Electron invoke/handle + webContents.send/on request-response & push patterns (corroborated by existing Phase 2 usage)

## Metadata
**Confidence breakdown:**
- Parser regexes: HIGH — derived line-by-line from run.ps1 source.
- Reducer / state machine: HIGH — matches run.ps1 control flow + CONTEXT machine.
- IPC additions: HIGH — additive, mirrors locked Phase 2 contract.
- StatusBar React idioms: HIGH — Context7-cited React 19 patterns; component itself not unit-tested (no jsdom — by design).
- Real-run marker cadence: MEDIUM — `UNMEASURED-PENDING-REAL-RUN`; anchored regexes are robust regardless.

**Research date:** 2026-06-21
**Valid until:** 2026-07-21 (stable; no fast-moving deps)
