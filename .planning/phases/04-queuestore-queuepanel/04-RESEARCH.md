# Phase 4: QueueStore + QueuePanel (read-only) - Research

**Researched:** 2026-06-21
**Domain:** Lossless `steps.txt` parsing + per-step status reducer + main-owned queue store, mirroring the Phase 3 parser/reducer/tracker split over the same locked Electron IPC contract
**Confidence:** HIGH

## Summary

Phase 4 adds a **whole-pipeline view**: every line of `steps.txt` listed in execution order, each carrying a live per-step status (pending / running / done / error / skipped). It introduces exactly three pure, separately unit-testable units plus thin glue, exactly mirroring Phase 3's anatomy:

1. **`parseSteps(text) → QueueStep[]`** (pure, `src/shared/`) — lossless: preserves every physical line, its raw text, and its kind; assigns a 1-based `execIndex` **only** to executable lines, applying the **same** filter run.ps1 uses (`Get-Content … | Where-Object { $_.Trim() -ne "" -and -not $_.TrimStart().StartsWith("#") }` `[VERIFIED: C:\tmp\autopilot\run.ps1:93-94]`). This is what Phase 6 will round-trip and write back.
2. **`reduceQueue(state, event) → QueueState`** (pure, `src/shared/`) — consumes the **same** `ParseEvent` stream Phase 3's reducer consumes (no second live parser), and maps `committed`/`noChanges`/`step`/`loaded`/`stopping`/`exit` to per-`execIndex` status with precedence `error > done > running > skipped > pending`.
3. **`QueueStore`** (main, `src/main/`) — mirrors `PipelineTracker` exactly: fed by the existing `send`-sink for `pipelineLine` (stdout-only) and `pipelineExit`, calls `parseLine`, feeds `reduceQueue`, emits `queue:changed`, dedupes by reference-equality. **Plus** one thing the PipelineTracker doesn't do: it reads `steps.txt` from disk (in MAIN, via `node:fs`) on pipeline start to seed the queue list, degrading gracefully to an empty queue if the file is missing/unreadable.

The IPC contract is extended **additively**: two new channels (`queueGet` invoke, `queueChanged` event), two new payload types (`QueueStep`, `QueueState`), two new `Api` methods (`getQueue()`, `onQueue(cb)`). Nothing in Phase 3's contract changes `[VERIFIED: src/shared/ipc.ts:4-83]`.

**The single highest-risk correctness fact, now verified empirically:** the real `C:\tmp\autopilot\steps.txt` has **27 executable lines** (after the run.ps1 filter), 135 physical lines, a UTF-8 BOM, and LF (not CRLF) endings. The Nth executable line is exactly what stdout `=== [N/27] ===` and `Committed step N.` refer to — proven below. The `# ── PHASE … ──` section-header comments and blank lines get **no** execIndex.

**Primary recommendation:** Put `parseSteps` + `reduceQueue` in `src/shared/` (vitest `node` env already covers `src/shared/**` `[VERIFIED: vitest.config.ts:6]`), reuse `stripBom` from `line-buffer.ts` for the BOM, wire `QueueStore` into the existing `send` sink in `src/main/index.ts` alongside `PipelineTracker`, extend `ipc.ts`/preload additively, and render a single read-only `QueuePanel.tsx`. Keep main as the single source of truth so the panel survives `location.reload()`.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| `steps.txt` text → `QueueStep[]` (lossless, classify, execIndex) | shared (pure `parseSteps`) | — | No electron/node import; unit-tested under node vitest env, same shape as `line-buffer.ts`/`stdout-parser.ts` |
| Per-step status machine | shared (pure `reduceQueue`) | main (host) | Pure `(state, event) => state`; main holds the live instance |
| Reading `steps.txt` from disk | **main** (`node:fs`) | — | Renderer is sandboxed (`sandbox:true`, `nodeIntegration:false` `[VERIFIED: index.ts:39-41]`); only main can touch fs |
| QueueState ownership (SoT) | **main** (`QueueStore`) | — | Criterion: survives renderer reload because it lives outside the renderer (same as PipelineTracker `[VERIFIED: index.ts:21,89]`) |
| Reuse of `parseLine` for live markers | shared | main (caller) | Criterion 3 + CONTEXT: no second live-marker parser |
| `queue:get` / `queue:changed` IPC | preload bridge | main (handler/emitter) | Additive channels on the locked contract |
| Queue list + status chips render | renderer (`QueuePanel.tsx`) | — | Display-only; read-only this phase |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| react | 19.2.1 | QueuePanel view + hooks | `[VERIFIED: package.json — react ^19.2.1]` already the renderer framework |
| react-dom | 19.2.1 | render | `[VERIFIED: package.json — react-dom ^19.2.1]` |
| electron | 39.2.6 | ipcMain.handle / webContents.send | `[VERIFIED: package.json — electron ^39.2.6]` IPC already used Phase 2/3 |
| node:fs | bundled (Node 20+, Electron 39 main) | read `steps.txt` in main | Built-in; first fs use in this project `[VERIFIED: grep found no existing fs import in src/main]` |
| vitest | 3.2.6 | unit tests (node env) | `[VERIFIED: package.json — vitest ^3.2.6 + vitest.config.ts include src/shared/** + src/main/**]` |
| typescript | bundled | types | `[VERIFIED: tsconfig.node.json / tsconfig.web.json]` |

**No new dependencies.** Phase 4 is pure logic + one React component + two IPC channels + one `node:fs.readFileSync`. **No chokidar / fs.watch** — confirmed absent from `package.json` and forbidden by CONTEXT criterion 3. `[VERIFIED: grep -E 'chokidar' package.json → no match]`

### Supporting (reuse, no install)
| Module | Purpose | When to Use |
|--------|---------|-------------|
| `stripBom` from `src/shared/line-buffer.ts:10-12` | strip the UTF-8 BOM off line 1 | `parseSteps` must call this on the first line (or strip once on the whole text) — the real file has a BOM `[VERIFIED: head -c 8 steps.txt → ef bb bf]` |
| `parseLine` from `src/shared/stdout-parser.ts:27` | the SAME live marker parser | `QueueStore.onLine` — do NOT write a second parser |
| `sub<T>` from `src/preload/index.ts:14-18` | subscribe + unsubscribe helper | `onQueue` in preload |
| `IpcChannels` enum `src/shared/ipc.ts:4-13` | channel-name SoT | new `queueGet`/`queueChanged` entries |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `fs.readFileSync` in QueueStore | `fs.promises.readFile` (async) | REJECTED for simplicity — the file is tiny (~3 KB) and read once on start; sync read inside the start handler is fine and keeps the seed deterministic before the first stdout line arrives. Async would race the first `loaded`/`step` event. **Recommend sync read.** |
| chokidar / `fs.watch` on `state/*.DONE` | — | **FORBIDDEN** (criterion 3): run.ps1 writes no `state/*.DONE` files (it creates only `logs/` and an unused `out/` `[VERIFIED: run.ps1:60-62]`); done signals are STDOUT ONLY (`Committed step N.` / `Step N made no file changes` `[VERIFIED: run.ps1:175,255,257]`). Nothing to watch. Do not implement. |
| Re-deriving total from `parseSteps` length | trust `loaded{total}` from stdout | Use BOTH but reconcile: `parseSteps` gives the static list/length offline; `loaded{total}` confirms it at runtime. They MUST agree (27). If they disagree, prefer the parsed list for display order and log a warning (Pitfall 6). |
| `useSyncExternalStore` | `useEffect` + `sub<T>` | `useEffect` + the existing `sub<T>` matches `StatusBar.tsx`/`App.tsx` conventions `[VERIFIED: App.tsx:18-30]`; `useSyncExternalStore` is overkill for one window |

**Installation:** none.

**Version verification:** All versions read from `package.json` in-repo (`react ^19.2.1`, `react-dom ^19.2.1`, `electron ^39.2.6`, `vitest ^3.2.6`) `[VERIFIED: package.json]`. No registry fetch needed — nothing is being added; `node:fs` ships with the Electron 39 main runtime.

## Architecture Patterns

### System Architecture Diagram

```
                          ┌─────────────────────────────────────────────┐
                          │  PIPELINE START (ipcMain pipelineStart)      │
                          │  index.ts handler: tracker.reset()           │
                          │                  + queueStore.reset()  ◄NEW  │
                          └───────────────┬─────────────────────────────┘
                                          │
   C:\tmp\autopilot\steps.txt            │ (main only, node:fs)
   (135 physical lines, BOM, LF) ────────▼
            fs.readFileSync ──► parseSteps(text) ──► QueueStep[]   (lossless, execIndex on 27 exec lines)
                                          │
                                          ▼  queueStore seeds steps[] all 'pending'
                                  ┌───────────────┐
run.ps1 stdout ──► ProcessManager │  QueueStore   │  ◄── SAME send-sink as PipelineTracker
  (ANSI-stripped, per complete    │   (main, SoT) │      index.ts send(): if pipelineLine+stdout → onLine
   line via splitLines/StreamDec) │               │                       if pipelineExit         → onExit
        │  send(pipelineLine,{stream,line})        │
        ▼                          │  onLine(line) │
  parseLine(line) ──► ParseEvent ─►│  parseLine    │──► reduceQueue(state, event) ──► new QueueState
        │ (null = ignore)          │  reduceQueue  │           │ per-execIndex status
        │                          └───────┬───────┘           │ precedence error>done>running>skipped>pending
        │                                  │ if changed (ref ≠):
        │                                  ├─► send(queueChanged, state)        (push)
        │                                  └─► cached; ipcMain.handle(queueGet) (pull)
        ▼ IPC boundary (contextBridge, sandbox:true)
  QueuePanel.tsx
     mount:  window.api.getQueue()  ──► seed (survives reload)
     subscribe: window.api.onQueue(setState)
        ▼
  ┌ Queue (27 steps) ─────────────────────────┐
  │ ✓  1  @sonnet /gsd-execute-phase 1   done  │
  │ ✓  2  @opus   /gsd-plan-phase 2      done  │
  │ ▶  3  @sonnet /gsd-execute-phase 3 running │
  │    4  [shell] cd … npx tsc --noEmit pending│
  │ ─ # ── PHASE 3 … ──  (comment, no index)   │
  └────────────────────────────────────────────┘
```

The two main-owned consumers (`PipelineTracker`, `QueueStore`) are **parallel siblings** fed by the one `send` function in `index.ts:11-19`. Phase 3 already routes `pipelineLine`(stdout) → `tracker.onLine` and `pipelineExit` → `tracker.onExit` `[VERIFIED: index.ts:13-18]`; Phase 4 adds the same two calls for `queueStore`.

### Recommended Project Structure
```
src/
├── shared/
│   ├── steps-parser.ts        # NEW pure parseSteps() → QueueStep[] + QueueStep type (or re-export from ipc)
│   ├── steps-parser.test.ts   # NEW node-env: lossless round-trip, execIndex skips comments/blanks, classify
│   ├── queue-state.ts         # NEW QueueState type + reduceQueue() + initialQueueState + seedQueue()
│   ├── queue-state.test.ts     # NEW node-env: status machine, precedence, skipped-before-startAt, re-run reset
│   ├── stdout-parser.ts        # REUSE unchanged — parseLine + ParseEvent
│   ├── line-buffer.ts          # REUSE stripBom
│   ├── ipc.ts                  # EDIT additively: 2 channels, QueueStep+QueueState types, 2 Api methods
│   └── ipc.test.ts             # EDIT: add queue channel-name + Api signature assertions
├── main/
│   ├── index.ts                # EDIT: instantiate QueueStore; feed send-sink; reset+seed on start; handle(queueGet)
│   ├── queue-store.ts          # NEW host: reads steps.txt (fs), holds QueueState, onLine/onExit/reset, pushes changed
│   └── queue-store.test.ts     # NEW (optional): fake-send feed test + missing-file degradation
├── preload/
│   └── index.ts                # EDIT additively: getQueue + onQueue via existing sub<T>
└── renderer/src/
    ├── App.tsx                 # EDIT: mount <QueuePanel/> below StatusBar
    └── components/
        ├── QueuePanel.tsx      # NEW pure read-only view (pull on mount, subscribe)
        └── QueuePanel.css      # NEW (optional, mirror StatusBar.css convention)
```

> Naming note: Phase 3 used `pipeline-state.ts` for its reducer; Phase 4's reducer file is `queue-state.ts` and the parser is `steps-parser.ts` (distinct from `stdout-parser.ts`, which is the live-marker parser, NOT the file parser). Keeping them separate makes it unambiguous that `steps-parser` reads the *file* and `stdout-parser` reads the *stream*.

### Pattern 1: Lossless `parseSteps` (the file parser)

**What:** `parseSteps(text) → QueueStep[]`. Pure. Preserves every physical line + its raw text + a `kind`; assigns `execIndex` (1-based) ONLY to executable lines. Classification of executable lines (model / shell / plain) is **display-only** — all executable kinds are "a step".

**`QueueStep` shape (proposed):**
```typescript
// src/shared/ipc.ts  (or steps-parser.ts, re-exported via ipc — recommend ipc so all tiers share it)
export type QueueStepKind = 'comment' | 'blank' | 'model' | 'shell' | 'plain'
export type QueueStepStatus = 'pending' | 'running' | 'done' | 'error' | 'skipped'

export interface QueueStep {
  lineNo: number              // 1-based PHYSICAL line index (for round-trip + stable React key)
  raw: string                 // EXACT original line text, BOM already stripped, no trailing newline (lossless source for Phase 6)
  kind: QueueStepKind         // comment | blank are non-executable; model | shell | plain are executable
  execIndex: number | null    // 1-based among executable lines ONLY; null for comment/blank
  model: string | null        // 'opus'|'sonnet'|'haiku' if kind==='model' (the routed model); else null
  display: string             // the task text to show: for model → the stripped task; for shell/plain → raw.trim(); for comment/blank → raw
  status: QueueStepStatus     // mutated by reduceQueue; parseSteps seeds 'pending' for executable, n/a for comment/blank
}
```

**Classification algorithm (mirror run.ps1 EXACTLY):**
```typescript
// src/shared/steps-parser.ts
// Source filter: run.ps1:93-94  Get-Content | Where { $_.Trim() -ne "" -and -not $_.TrimStart().StartsWith("#") }
// Source classify: run.ps1:150 (^(npm |bash |sh |cd )) and run.ps1:185 (^@(opus|sonnet|haiku)\s+(.*)$)
import { stripBom } from './line-buffer'
import type { QueueStep } from './ipc'

const RE_MODEL = /^@(opus|sonnet|haiku)\s+(.*)$/     // run.ps1:185 — \s+ then (.*)
const RE_SHELL = /^(npm |bash |sh |cd )/             // run.ps1:150 — note the trailing space in each alternative

export function parseSteps(text: string): QueueStep[] {
  // Split on \r?\n so CRLF and LF both work (Pitfall 1). Drop a single trailing empty
  // element caused by a terminating newline so we don't invent a phantom blank line.
  const stripped = stripBom(text)                    // BOM is only ever at offset 0
  const physical = stripped.split(/\r?\n/)
  if (physical.length > 0 && physical[physical.length - 1] === '') physical.pop()  // trailing newline (Pitfall 2)

  let exec = 0
  return physical.map((raw, i): QueueStep => {
    const lineNo = i + 1
    const trimmedStart = raw.replace(/^\s+/, '')     // PowerShell TrimStart()
    const isBlank = raw.trim() === ''
    const isComment = !isBlank && trimmedStart.startsWith('#')

    if (isBlank)   return { lineNo, raw, kind: 'blank',   execIndex: null, model: null, display: raw, status: 'pending' }
    if (isComment) return { lineNo, raw, kind: 'comment', execIndex: null, model: null, display: raw, status: 'pending' }

    // executable — assign execIndex, then classify for display
    exec += 1
    const task = raw.trim()                          // run.ps1:138 $steps[$i-1].Trim()
    const mModel = task.match(RE_MODEL)
    if (mModel) return { lineNo, raw, kind: 'model', execIndex: exec, model: mModel[1], display: mModel[2].trim(), status: 'pending' }
    if (RE_SHELL.test(task)) return { lineNo, raw, kind: 'shell', execIndex: exec, model: null, display: task, status: 'pending' }
    return { lineNo, raw, kind: 'plain', execIndex: exec, model: null, display: task, status: 'pending' }
  })
}
```

**Lossless round-trip for Phase 6 (proof it works):** the array of `raw` strings, re-joined with `'\n'` (and a trailing `'\n'` re-added), reproduces the original byte-for-byte (modulo the BOM, which Phase 6 can re-prepend if it chooses; recommend Phase 6 preserves whatever EOL/BOM it read). Because every physical line — comments, blanks, exact spacing inside `raw` — is preserved in order with its original `lineNo`, Phase 6 can edit `display`/`raw` of one entry and write the whole list back without losing the `# ── PHASE … ──` headers or the double-blank-line spacing. **Phase 4 never writes** — this structure exists only to enable Phase 6.

**`kind === 'comment' | 'blank'` are display-only.** The renderer may show comment lines as dim section dividers (nice UX, matches the `# ── PHASE … ──` structure) or hide blanks; either way they carry no `execIndex` and `reduceQueue` never touches them.

### Pattern 2: The execIndex ↔ stdout-step-N alignment proof (HIGHEST-RISK POINT — concrete)

run.ps1 builds its executable list with the identical filter `parseSteps` reproduces:
```powershell
$steps = Get-Content $stepsF | Where-Object { $_.Trim() -ne "" -and -not $_.TrimStart().StartsWith("#") }   # L93-94
...
for ($i = $StartAt; $i -le $steps.Count; $i++) {
    $task = $steps[$i - 1].Trim()                    # L138 — the i-th executable line (1-based)
    Write-Host "=== [$i/$($steps.Count)] $task ==="  # L141 — stdout step marker uses i
    ...
    Write-Host "  Committed step $i."                # L175/L255 — done marker uses the SAME i
}
```
So stdout `=== [N/total] ===`, `Committed step N.`, and `Step N made no file changes` ALL refer to `$steps[N-1]` = **the Nth element of the filtered (executable-only) list** = the `QueueStep` whose `execIndex === N`. `[VERIFIED: run.ps1:93-94, 137-141, 175, 255, 257]`

**Empirical proof on the REAL file** `[VERIFIED: C:\tmp\autopilot\steps.txt via awk reproduction of the L93-94 filter]`:

| execIndex (stdout step N) | physical lineNo | kind | display |
|---:|---:|---|---|
| 1 | 56 | model (sonnet) | `/gsd-execute-phase 1` |
| 2 | 61 | model (opus) | `/gsd-plan-phase 2` |
| 3 | 63 | model (sonnet) | `/gsd-execute-phase 2` |
| 4 | 65 | shell | `cd /d D:\…\ && npx tsc --noEmit -p tsconfig.node.json` |
| 5 | 70 | model (opus) | `/gsd-plan-phase 3` |
| 6 | 72 | model (sonnet) | `/gsd-execute-phase 3` |
| 7 | 74 | shell | `cd /d D:\…\ && npx tsc --noEmit` |
| **8** | **79** | model (opus) | **`/gsd-plan-phase 4`** ← THIS phase's PLAN step |
| **9** | **81** | model (sonnet) | **`/gsd-execute-phase 4`** ← THIS phase's EXEC step |
| 10 | 83 | shell | `cd /d D:\…\ && npx tsc --noEmit` |
| … | … | … | (pattern repeats per phase: plan / exec / tsc-gate) |
| 26 | 133 | model (opus) | `/gsd-plan-phase 10` |
| 27 | 135 | model (sonnet) | `/gsd-execute-phase 10` |

**Total: 27 executable lines** out of 135 physical lines. This matches the `# STEPS SUMMARY` block in steps.txt (which enumerates steps 1–27 `[VERIFIED: steps.txt:23-50]`) and the runtime `Loaded 27 step(s).` that run.ps1 will print `[VERIFIED: run.ps1:98 uses $steps.Count]`. The mapping is REAL: comments (the 50-line header block + the nine `# ── PHASE … ──` dividers) and blank lines consume physical line numbers but receive **no** execIndex, so physical lineNo ≠ execIndex (e.g. exec step 8 lives on physical line 79).

> **The BOM gotcha that makes this non-trivial (Pitfall 3):** the file starts with bytes `EF BB BF` `[VERIFIED: head -c 8 → ef bb bf 23 …]`. A naive filter that does NOT strip the BOM sees line 1 as `﻿#  ===…` whose first non-whitespace char is the BOM, not `#` — so `startsWith('#')` is FALSE and the header comment wrongly counts as executable, yielding **28** instead of 27 and shifting every execIndex by one. PowerShell's `Get-Content` strips the BOM (so run.ps1 correctly gets 27); `parseSteps` MUST do the same via `stripBom` `[VERIFIED: line-buffer.ts:10-12 already exists for exactly this]`. An awk run that did NOT strip the BOM produced 28; stripping it produced 27 — confirming both the hazard and the fix.

### Pattern 3: Pure `reduceQueue` (the per-step status machine)

**What:** `reduceQueue(state, event) → QueueState`. Pure, no `Date.now()` needed (queue status is timeless — unlike `reducePipeline` which captures `resumeAt`). Returns the **same reference** when nothing changes (so `QueueStore` can dedupe exactly like `PipelineTracker` `[VERIFIED: pipeline-tracker.ts:32-36]`).

**`QueueState` shape:**
```typescript
// src/shared/ipc.ts
export interface QueueState {
  steps: QueueStep[]          // full lossless list (comments+blanks+executables), status mutated per execIndex
  total: number | null        // executable count; from parseSteps length, reconciled with loaded{total}
  startAt: number | null      // from loaded{startAt}; steps with execIndex < startAt are 'skipped'
}
```

**Reducer (proposed):**
```typescript
// src/shared/queue-state.ts
import type { QueueState, QueueStep, QueueStepStatus } from './ipc'
import type { ParseEvent } from './stdout-parser'

export const initialQueueState: QueueState = { steps: [], total: null, startAt: null }

// Seed from the parsed file (called by QueueStore after fs read). Executable lines start 'pending'.
export function seedQueue(steps: QueueStep[]): QueueState {
  const execCount = steps.filter((s) => s.execIndex != null).length
  return { steps, total: execCount, startAt: null }
}

const RANK: Record<QueueStepStatus, number> = { pending: 0, skipped: 1, running: 2, done: 3, error: 4 }
// precedence error > done > running > skipped > pending  — a step never regresses to a LOWER rank,
// EXCEPT a fresh run (loaded/step 1) which resets (handled by QueueStore.reset()/seed, see Pitfall 7).

function setStatus(state: QueueState, execIndex: number, next: QueueStepStatus): QueueState {
  const idx = state.steps.findIndex((s) => s.execIndex === execIndex)
  if (idx === -1) return state                                  // unknown step number → no-op
  const cur = state.steps[idx].status
  if (RANK[next] <= RANK[cur] && next !== 'running') return state // don't regress (running handled below)
  // 'running' may overwrite pending/skipped but NOT done/error:
  if (next === 'running' && (cur === 'done' || cur === 'error')) return state
  if (cur === next) return state
  const steps = state.steps.slice()
  steps[idx] = { ...steps[idx], status: next }
  return { ...state, steps }
}

export function reduceQueue(state: QueueState, event: ParseEvent): QueueState {
  switch (event.kind) {
    case 'loaded': {
      // total confirmed; mark every executable step with execIndex < startAt as 'skipped'.
      let next = { ...state, total: event.total, startAt: event.startAt }
      if (event.startAt > 1) {
        const steps = next.steps.map((s) =>
          s.execIndex != null && s.execIndex < event.startAt && s.status === 'pending'
            ? { ...s, status: 'skipped' as QueueStepStatus }
            : s
        )
        next = { ...next, steps }
      }
      return next
    }
    case 'step':       return setStatus(state, event.current, 'running')
    case 'committed':  return setStatus(state, event.step, 'done')
    case 'noChanges':  return setStatus(state, event.step, 'done')
    case 'stopping':   return markCurrentRunningError(state)
    case 'exit':       return event.code === 0 ? state : markCurrentRunningError(state)
    // model/shell/limit/complete: no per-step status change in the queue.
    //   - model/shell only refine display (already in parseSteps); queue ignores them for status.
    //   - limit keeps the step running (waiting is a PIPELINE concept owned by Phase 3).
    //   - complete: no per-step change (done stay done, unreached stay pending) — see Pitfall 8.
    default:           return state
  }
}

// 'stopping' / non-zero exit → the step currently 'running' becomes 'error'.
function markCurrentRunningError(state: QueueState): QueueState {
  const idx = state.steps.findIndex((s) => s.status === 'running')
  if (idx === -1) return state
  const steps = state.steps.slice()
  steps[idx] = { ...steps[idx], status: 'error' }
  return { ...state, steps }
}
```

**Events consumed vs ignored (per CONTEXT.md marker→status table):**

| ParseEvent | Consumed for status? | Effect |
|---|---|---|
| `loaded{total,startAt}` | **yes** | set `total`/`startAt`; execIndex `< startAt` → skipped |
| `step{current}` | **yes** | step `current` → running |
| `committed{step}` | **yes** | step `step` → done |
| `noChanges{step}` | **yes** | step `step` → done |
| `stopping` | **yes** | current running step → error |
| `exit{code}` (code ≠ 0) | **yes** | current running step → error (if any) |
| `exit{code}` (code = 0) | no-op | unreached stay pending; done stay done |
| `complete` | no-op | (same as exit 0) |
| `model{model}` | **ignored** | display already set by `parseSteps`; no status meaning |
| `shell{task}` | **ignored** | display already set by `parseSteps`; no status meaning |
| `limit{…}` | **ignored** | step stays running; waiting is Phase 3's pipeline-level concern |

`[VERIFIED: CONTEXT.md "run.ps1 stdout markers → per-step status mapping" table; cross-checked against run.ps1:98,141,175,255,257,163,227,263 and stdout-parser.ts:2-12 ParseEvent union]`

### Pattern 4: `QueueStore` (main-owned host — mirror PipelineTracker)

```typescript
// src/main/queue-store.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IpcChannels, type QueueState } from '../shared/ipc'
import { parseLine } from '../shared/stdout-parser'
import { parseSteps } from '../shared/steps-parser'
import { reduceQueue, initialQueueState, seedQueue } from '../shared/queue-state'

type SendFn = (channel: string, payload: unknown) => void
const STEPS_TXT = join('C:\\tmp\\autopilot', 'steps.txt')   // same dir family as RUN_PS1/WORK_DIR (process-manager.ts:11-12)

export class QueueStore {
  private state: QueueState = initialQueueState
  constructor(private readonly send: SendFn) {}

  get(): QueueState { return this.state }

  /** Read steps.txt fresh and seed all-pending. Called on pipeline start. Degrades to empty on error. */
  reset(): void {
    try {
      const text = readFileSync(STEPS_TXT, 'utf8')   // tiny file, read once; sync so seed precedes first stdout line
      this.state = seedQueue(parseSteps(text))
    } catch {
      this.state = initialQueueState                 // missing/unreadable → empty queue, DO NOT crash
    }
    this.send(IpcChannels.queueChanged, this.state)  // push the seed so the panel shows the list immediately
  }

  onLine(line: string): void {
    const event = parseLine(line)
    if (!event) return
    this.apply(reduceQueue(this.state, event))
  }

  onExit(code: number | null): void {
    this.apply(reduceQueue(this.state, { kind: 'exit', code }))
  }

  private apply(next: QueueState): void {
    if (next === this.state) return                  // reducer returns same ref when unchanged → dedupe
    this.state = next
    this.send(IpcChannels.queueChanged, next)
  }
}
```

**Wiring in `src/main/index.ts` (additive to the existing `send` + handlers):**
```typescript
// EDIT index.ts — instantiate alongside the existing tracker (index.ts:21-22)
const queueStore = new QueueStore(send)            // same send callback

// EDIT the existing send() (index.ts:11-19) — feed queueStore the SAME way tracker is fed:
function send(channel: string, payload: unknown): void {
  mainWindow?.webContents.send(channel, payload)
  if (channel === IpcChannels.pipelineLine) {
    const p = payload as PipelineLinePayload
    if (p.stream === 'stdout') { tracker.onLine(p.line); queueStore.onLine(p.line) }   // ADD queueStore.onLine
  } else if (channel === IpcChannels.pipelineExit) {
    const code = (payload as PipelineExitPayload).code
    tracker.onExit(code); queueStore.onExit(code)                                       // ADD queueStore.onExit
  }
}

// EDIT pipelineStart handler (index.ts:91-107) — reset+seed queue before pm.start, mirroring tracker.reset():
tracker.reset()
queueStore.reset()        // ADD — re-reads steps.txt and pushes the fresh all-pending list
return pm.start({ … })

// ADD a handler next to the existing pipelineStateGet (index.ts:89):
ipcMain.handle(IpcChannels.queueGet, () => queueStore.get())
```
This keeps `ProcessManager` untouched (it already takes the `send` sink `[VERIFIED: process-manager.ts:47]`) and routes both consumers through the one `send` function — exactly the seam Phase 3 established `[VERIFIED: index.ts:11-22]`.

> **Why read on `reset()` (pipeline start), not at construction:** the user may edit `steps.txt` between app launch and pressing start (and definitely will once Phase 6 lands). Reading on each start guarantees the queue matches what run.ps1 is about to execute. Reading is in MAIN only (renderer is sandboxed `[VERIFIED: index.ts:39-41]`).

### Anti-Patterns to Avoid
- **A second live parser for done-markers.** Reuse `parseLine` `[VERIFIED: stdout-parser.ts:27 already emits committed/noChanges]`. CONTEXT criterion 3.
- **Watching the filesystem (chokidar/fs.watch) for `state/*.DONE`.** Those files do not exist `[VERIFIED: run.ps1:60-62 creates only logs/ + out/]`. FORBIDDEN.
- **Reading `steps.txt` in the renderer.** Renderer is sandboxed, no Node fs `[VERIFIED: index.ts:39-41 sandbox:true,nodeIntegration:false]`. Read in main only.
- **Using physical `lineNo` as the step number.** stdout `step N` is execIndex, not lineNo (proven above: exec 8 = physical line 79). Map by `execIndex`.
- **Async file read that races the first stdout line.** Use `readFileSync` so the seed is in place before any `loaded`/`step` event.
- **Storing queue state only in the renderer.** Dies on `location.reload()`. Main owns it (mirror PipelineTracker `[VERIFIED: index.ts:21,89]`).
- **Letting `done` regress to `running`.** A late/duplicate `step N` after `Committed step N` must not flip done→running (precedence + the `running` guard in `setStatus`).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| BOM stripping | a custom `﻿` slice | `stripBom` from `line-buffer.ts:10-12` | Already exists, already used by `splitLines`; the file HAS a BOM `[VERIFIED]` |
| Live done-marker parsing | a second parser | `parseLine` `stdout-parser.ts:27` | Phase 3 already emits `committed`/`noChanges`/`step`/`loaded`/`stopping` |
| Chunk → line reassembly | a buffering reader | already done upstream in `StreamDecoder`/`splitLines` | `QueueStore.onLine` receives complete lines `[VERIFIED: process-manager.ts:99-104]` |
| IPC subscribe/unsubscribe | new listener plumbing | `sub<T>` `preload/index.ts:14-18` | Returns unsubscribe; matches StatusBar/App |
| Channel-name constants | string literals | `IpcChannels` enum `ipc.ts:4-13` | Single source of truth (project convention `[VERIFIED: ipc.test.ts asserts each]`) |
| Filesystem watching | chokidar | nothing — read once on start | No `state/*.DONE` exists; done = stdout (criterion 3) |
| Per-step status dedupe / reference equality | manual diffing | reducer returns same ref unchanged + `next === this.state` guard | Mirror `pipeline-tracker.ts:32-36` |

**Key insight:** Phase 4 is Phase 3's anatomy applied to a *list* instead of a *cursor*. Phase 3 split pure parser/reducer (`src/shared`) from a side-effect host (`src/main`); Phase 4 adds one more pure parser (`parseSteps`, the only new I/O concern being a single `readFileSync` in the host). Everything reuses the Phase 2/3 seams — no new dependency, no new IPC pattern, no new wiring shape.

## Common Pitfalls

### Pitfall 1: CRLF vs LF in steps.txt on Windows
**What goes wrong:** `text.split('\n')` on a CRLF file leaves a trailing `\r` on every `raw`, corrupting both display and any future round-trip; a `cd` line becomes `cd …\r` and might not match `RE_SHELL` after a naive trim.
**Why it happens:** the file is authored on Windows; today's real file is LF `[VERIFIED: grep -c $'\r' steps.txt → 0]`, but a future edit could introduce CRLF (Phase 6 risk especially).
**How to avoid:** split on `/\r?\n/` (exactly what `splitLines` does `[VERIFIED: line-buffer.ts:4]`). Then `raw` is `\r`-free. Tolerate both endings; do not assume LF.
**Warning signs:** trailing `\r` visible in `display`; shell steps misclassified as plain.

### Pitfall 2: Trailing-newline preservation (phantom blank line)
**What goes wrong:** the real file ends with `…-phase 10\n` (a terminating newline `[VERIFIED: tail -c 20 → …phase 10\x0a`]). `split(/\r?\n/)` yields a final empty-string element, which would become a phantom `kind:'blank'` `QueueStep` with `lineNo:136` that wasn't really there — breaking lossless round-trip (Phase 6 would write an extra blank line, and counts drift).
**Why it happens:** `"a\n".split("\n") === ["a",""]`.
**How to avoid:** pop a single trailing empty element after splitting (the `parseSteps` snippet does this). Phase 6 re-adds one terminating `\n` on write. Document that a file with NO trailing newline still parses (last line non-empty → kept).
**Warning signs:** `steps.length` is one more than expected; an empty divider appears at the bottom of the panel.

### Pitfall 3: UTF-8 BOM shifts every execIndex (THE big one)
**What goes wrong:** the file starts with `EF BB BF` `[VERIFIED]`. Without stripping it, line 1 (`# ===…`) is seen as starting with the BOM char, not `#`, so it fails the comment test and counts as executable → **28** executable lines, every execIndex off by one, and `Committed step 8` marks the wrong row.
**Why it happens:** PowerShell `Get-Content` silently strips the BOM (so run.ps1 sees 27); a naive JS read does not.
**How to avoid:** call `stripBom` once on the text (or on line 1) before classifying `[VERIFIED: line-buffer.ts:10-12 exists]`. Add a test asserting `parseSteps(bomText)` yields 27 executables and that step 1 is the `@sonnet /gsd-execute-phase 1` line, not the header comment.
**Warning signs:** total = 28 not 27; first executable step's display is `# ===…`.

### Pitfall 4: A step line that itself contains `===`
**What goes wrong:** if a future task line literally contains ` === ` (e.g. a prompt with separators), the *stdout* marker `=== [N/total] task ===` printed by run.ps1 could be mis-split. But for the QUEUE, `parseSteps` never parses `===`; it stores the line verbatim. Risk is only in `parseLine`'s `RE_STEP` (`/^=== \[(\d+)\/(\d+)\] (.*) ===$/` `[VERIFIED: stdout-parser.ts:18]`), whose greedy `(.*)` correctly eats inner ` === ` and stops at the final ` ===` — already handled by Phase 3.
**Why it happens:** task text is arbitrary.
**How to avoid:** nothing new in Phase 4 — the queue keys on `step{current}` (a number from the `\d+` group), not the task text, so even a mangled `task` substring doesn't affect which `execIndex` gets marked. Today's file has no such line `[VERIFIED: no executable line contains '==='`].
**Warning signs:** none expected; the number is what matters.

### Pitfall 5: Multiple `Committed step N` lines for the same N
**What goes wrong:** a retry path or a duplicated marker fires `Committed step 5` twice; a naive "advance cursor" would over-advance.
**Why it happens:** run.ps1's retry loop resets and re-runs the same step; in the `-GitCommit` shell branch and the claude branch both emit `Committed step $i` `[VERIFIED: run.ps1:175 (shell) + 255 (claude)]`.
**How to avoid:** `reduceQueue` is idempotent — `setStatus(…, N, 'done')` on an already-`done` step returns the SAME reference (`cur === next` guard), so duplicates are no-ops and `QueueStore` skips the push. There is no cursor to over-advance (status is per-execIndex, not a moving pointer).
**Warning signs:** redundant `queue:changed` pushes (would indicate the idempotency guard is missing).

### Pitfall 6: parsed total (27) disagreeing with `loaded{total}`
**What goes wrong:** if `parseSteps` and run.ps1's filter ever diverge (e.g. a BOM bug, a classification mismatch), the static list length ≠ `loaded{total}`, and rows won't line up with stdout step numbers.
**Why it happens:** two implementations of "which lines are executable" must stay identical.
**How to avoid:** `parseSteps` reproduces L93-94 byte-for-byte (trim-empty + TrimStart-`#`), verified to yield 27. The reducer takes `total` from `loaded` at runtime but keeps the parsed `steps[]` for order; a divergence is a bug to surface (log/assert in tests), not to paper over. A unit test pins `parseSteps(realFile).filter(execIndex!=null).length === 27`.
**Warning signs:** `loaded 27` but the panel shows 28 rows with execIndex.

### Pitfall 7: Re-run must reset statuses
**What goes wrong:** user runs the pipeline, it finishes (steps done), then starts again — the panel still shows stale `done`/`error` from the previous run.
**Why it happens:** state lives in main and persists across runs by design (so reload survives).
**How to avoid:** `QueueStore.reset()` is called in the `pipelineStart` handler (mirroring `tracker.reset()` `[VERIFIED: index.ts:105]`), which re-reads `steps.txt` and re-seeds every executable step to `pending` before `pm.start`. A fresh `loaded{startAt}` then re-applies skipped. Additionally, a fresh `loaded` mid-stream (if run.ps1 ever re-emitted it) should be treated as authoritative; but the primary reset is the start handler. Test: feed done-events, then `reset()`, assert all-pending.
**Warning signs:** second run shows previous run's done/error rows.

### Pitfall 8: exit 0 / `complete` must NOT mark unreached steps done
**What goes wrong:** treating `Pipeline complete.` or exit 0 as "everything done" would flip still-`pending` later steps to `done`, lying about what ran (especially with `-StartAt`, where earlier steps are `skipped`, or a partial run).
**Why it happens:** intuition that completion = all done.
**How to avoid:** `reduceQueue` makes `complete` and `exit 0` **no-ops** for per-step status (only `committed`/`noChanges` mark a specific step done; only `step` marks running; only `stopping`/non-zero-exit mark error) `[VERIFIED: CONTEXT.md mapping table — "exit code=0 / complete → no per-step change"]`. Unreached stay `pending`; done stay `done`. Test: 27 steps, only steps 1–3 committed, then exit 0 → steps 4–27 remain `pending`, not `done`.
**Warning signs:** every row turns green at the end regardless of whether it ran.

## Code Examples

### `QueuePanel.tsx` (read-only, pull-on-mount + subscribe — mirror StatusBar)
```tsx
// src/renderer/src/components/QueuePanel.tsx
import { useEffect, useState } from 'react'
import type { QueueState, QueueStep, QueueStepStatus } from '../../../shared/ipc'

const GLYPH: Record<QueueStepStatus, string> = {
  pending: '○', running: '▶', done: '✓', error: '✗', skipped: '–',
}
const COLOR: Record<QueueStepStatus, string> = {
  pending: '#888', running: '#3b82f6', done: '#22c55e', error: '#ef4444', skipped: '#aaa',
}

function Row({ s }: { s: QueueStep }): React.JSX.Element | null {
  if (s.kind === 'blank') return null                       // hide blank lines (still preserved in model)
  if (s.kind === 'comment')                                  // dim section divider
    return <div style={{ fontSize: 11, color: '#bbb', padding: '4px 0' }}>{s.display}</div>
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, padding: '2px 0' }}>
      <span style={{ color: COLOR[s.status], width: 14 }}>{GLYPH[s.status]}</span>
      <span style={{ color: '#999', width: 22, textAlign: 'right' }}>{s.execIndex}</span>
      {s.model && <span style={{ fontSize: 10, color: '#a855f7' }}>[{s.model}]</span>}
      {s.kind === 'shell' && <span style={{ fontSize: 10, color: '#d946a0' }}>[shell]</span>}
      <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.display}</span>
    </div>
  )
}

export default function QueuePanel(): React.JSX.Element {
  const [state, setState] = useState<QueueState | null>(null)
  useEffect(() => {
    window.api.getQueue().then(setState).catch(() => {})     // pull on mount (survives reload)
    const off = window.api.onQueue(setState)                 // subscribe to pushes
    return off
  }, [])
  if (!state || state.steps.length === 0)
    return <div style={{ fontSize: 12, color: '#888' }}>Queue: (no steps.txt loaded)</div>
  const total = state.total ?? state.steps.filter((s) => s.execIndex != null).length
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Queue ({total} steps)</div>
      <div style={{ maxHeight: 240, overflow: 'auto' }}>
        {state.steps.map((s) => <Row key={s.lineNo} s={s} />)}
      </div>
    </div>
  )
}
```
Mount in `App.tsx` below `<StatusBar />` (App already imports/renders StatusBar there `[VERIFIED: App.tsx:3,66]`): `import QueuePanel from './components/QueuePanel'` then `<QueuePanel />`. The type-only import of `QueueState`/`QueueStep` from `../../../shared/ipc` is fine (types erase) — and putting the types in `ipc.ts` keeps the import renderer-reachable, exactly as Phase 3 did for `PipelineState` `[VERIFIED: StatusBar.tsx imports PipelineState from shared/ipc per 03 research; ipc.ts:59 holds it]`.

### `ipc.ts` additions (additive — nothing existing changes)
```typescript
// src/shared/ipc.ts — ADD to IpcChannels (match the existing 'x:y:z' naming style, ipc.ts:11-12):
  queueGet: 'queue:get',
  queueChanged: 'queue:changed',

// ADD payload/types (single source of truth, shared across main+preload+renderer):
export type QueueStepKind = 'comment' | 'blank' | 'model' | 'shell' | 'plain'
export type QueueStepStatus = 'pending' | 'running' | 'done' | 'error' | 'skipped'
export interface QueueStep {
  lineNo: number; raw: string; kind: QueueStepKind
  execIndex: number | null; model: string | null; display: string; status: QueueStepStatus
}
export interface QueueState { steps: QueueStep[]; total: number | null; startAt: number | null }

// ADD to Api interface (mirror getPipelineState/onPipelineState, ipc.ts:81-82):
  getQueue: () => Promise<QueueState>
  onQueue: (cb: (state: QueueState) => void) => () => void
```

### preload additions (reuse `sub<T>`)
```typescript
// src/preload/index.ts — ADD to the api object (mirror lines 37-41):
  getQueue: () => ipcRenderer.invoke(IpcChannels.queueGet) as Promise<QueueState>,
  onQueue: (cb: (state: QueueState) => void) => sub<QueueState>(IpcChannels.queueChanged, cb),
```
Import `QueueState` alongside the existing `PipelineState` import `[VERIFIED: preload/index.ts:10 imports PipelineState the same way]`.

### `ipc.test.ts` additions (mirror the existing 16 assertions)
```typescript
it('exposes stable queue:get channel', () => expect(IpcChannels.queueGet).toBe('queue:get'))
it('exposes stable queue:changed channel', () => expect(IpcChannels.queueChanged).toBe('queue:changed'))
it('getQueue returns Promise<QueueState>', () =>
  expectTypeOf<Api['getQueue']>().toEqualTypeOf<() => Promise<QueueState>>())
it('onQueue takes a callback and returns an unsubscribe fn', () =>
  expectTypeOf<Api['onQueue']>().toEqualTypeOf<(cb: (s: QueueState) => void) => () => void>())
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Watch `state/*.DONE` via chokidar (ROADMAP premise) | Reuse stdout `committed`/`noChanges` markers via `parseLine` | superseded by CONTEXT.md criterion 3 | **No chokidar, no fs.watch, no new dep.** run.ps1 emits no such files `[VERIFIED: run.ps1:60-62]` |
| Per-renderer queue state | Main-owned `QueueStore` | Phase 3 pattern | Survives `location.reload()` `[VERIFIED: PipelineTracker pattern, index.ts:21,89]` |
| Re-implement done detection | Reuse Phase 3's `ParseEvent` stream | Phase 3 | One parser, two consumers (tracker + queue) |

**Deprecated/outdated:** the ROADMAP Phase 4 "state/*.DONE via chokidar" line — FALSE premise, explicitly superseded `[VERIFIED: CONTEXT.md criterion 3]`. Do not implement.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | run.ps1 never re-emits `Loaded …` mid-run, so the start-handler `reset()` is the sole re-seed point | Pitfall 7 | `[VERIFIED: run.ps1:98 — single Write-Host "Loaded …" outside the for-loop]`. Listed only because a future run.ps1 edit could change it; the reducer's `loaded` case already re-seeds skipped if it ever recurs. Low risk. |
| A2 | The model's own stdout never coincidentally prints a bare `Committed step N.` / `=== [N/M] ===` that mis-marks a queue row | reduceQueue | Inherited from Phase 3 (A2 there). Anchored regexes + run.ps1-specific phrasing; worst case is a transient wrong status that self-corrects on the next real marker. `UNMEASURED-PENDING-REAL-RUN`. Low risk. |
| A3 | `steps.txt` stays at `C:\tmp\autopilot\steps.txt` (same dir as RUN_PS1/WORK_DIR) | QueueStore | `[VERIFIED: process-manager.ts:11-12 RUN_PS1/WORK_DIR + run.ps1:57-58 $stepsF = Join-Path "C:\tmp\autopilot" "steps.txt"]`. If a `-WorkDir` ever relocated steps.txt it would break — but run.ps1 ALWAYS reads `C:\tmp\autopilot\steps.txt` regardless of `-WorkDir` `[VERIFIED: run.ps1:57-58 hard-codes $dir]`. So the hard-coded path is correct. |
| A4 | `model{model}`/`shell{task}` events carry no queue-status meaning (display already comes from `parseSteps`) | reduceQueue | If the planner wanted the live `[model: X]` to drive the chip instead of the parsed marker, this would change. But `parseSteps` already extracts `model` from the line, so the static value suffices. Low risk; cosmetic. |

## Open Questions

1. **Should comment lines (`# ── PHASE … ──`) render as visible section dividers or be hidden?**
   - What we know: they're preserved losslessly with `kind:'comment'`; they give nice phase grouping in the UI (9 dividers + a 50-line header block).
   - What's unclear: whether the 50-line top header block should show (noisy) vs the short `# ── PHASE … ──` dividers (useful).
   - Recommendation: render short `# ──`-style dividers dimmed; collapse/hide the leading multi-line header block (e.g. only show comment lines whose trimmed length < 80 and start with `# ─`). Cosmetic; planner's call. The MODEL keeps everything regardless.

2. **Reconcile `parseSteps` total vs `loaded{total}` when they differ.**
   - What we know: today both = 27 `[VERIFIED]`.
   - What's unclear: behaviour if a user edits steps.txt after start but before `loaded` (can't happen — run.ps1 reads it at spawn; the app reads it at the same start click).
   - Recommendation: trust `parseSteps` for the displayed list/order, accept `loaded{total}` into `state.total`, and add a dev-only console warning if they disagree. Pin both to 27 in tests.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| `C:\tmp\autopilot\steps.txt` | QueueStore seed | ✓ | 135 lines, 27 exec, UTF-8 BOM, LF | empty queue (degrade gracefully — `reset()` try/catch) |
| node:fs (main) | read steps.txt | ✓ | bundled | — |
| react / react-dom | QueuePanel | ✓ | 19.2.1 | — |
| electron ipcMain/webContents | queue channels | ✓ | 39.2.6 | — |
| vitest (node env) | parseSteps/reduceQueue tests | ✓ | 3.2.6 | — |

**Missing dependencies with no fallback:** none.
**Missing dependencies with fallback:** `steps.txt` may be absent at runtime on another machine → `QueueStore.reset()` catches and seeds an empty queue; the panel shows "(no steps.txt loaded)". No crash. `[VERIFIED: reset() try/catch in Pattern 4]`

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 3.2.6 |
| Config file | `vitest.config.ts` (include `src/shared/**/*.test.ts`, `src/main/**/*.test.ts`; env `node`) `[VERIFIED: vitest.config.ts]` |
| Quick run command | `node node_modules/vitest/vitest.mjs run src/shared/steps-parser.test.ts src/shared/queue-state.test.ts` |
| Full suite command | `npm test` (`vitest run`) `[VERIFIED: package.json "test":"vitest run"]` |

> `vitest.config.ts` does NOT include `src/renderer/**` and env is `node` `[VERIFIED]`. `QueuePanel.tsx` is therefore **not** unit-tested (no jsdom) — verified MANUALLY/visually, exactly as Phase 3's StatusBar was. All testable logic lives in the pure `parseSteps` + `reduceQueue`.

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| QUEUE-01 | `parseSteps(realFile)` → 27 executables, comments/blanks excluded | unit | `vitest run src/shared/steps-parser.test.ts -t "27 executable"` | ❌ Wave 0 |
| QUEUE-01 | lossless round-trip: `parseSteps(t).map(s=>s.raw).join('\n')+'\n' === t` (BOM-normalized) | unit | `vitest run src/shared/steps-parser.test.ts -t "round-trip"` | ❌ Wave 0 |
| QUEUE-01 | execIndex skips comments/blanks: exec 8 ⇒ `/gsd-plan-phase 4`, physical lineNo 79 | unit | `vitest run src/shared/steps-parser.test.ts -t "execIndex"` | ❌ Wave 0 |
| QUEUE-01 | classify model/shell/plain; `@opus X`→model 'opus' display 'X'; `cd …`→shell | unit | `vitest run src/shared/steps-parser.test.ts -t "classify"` | ❌ Wave 0 |
| QUEUE-01 | BOM: `﻿#…` line 1 is a comment, total stays 27 | unit | `vitest run src/shared/steps-parser.test.ts -t "BOM"` | ❌ Wave 0 |
| MONITOR-03 | `committed{step:3}` → step 3 done; idempotent on duplicate | unit | `vitest run src/shared/queue-state.test.ts -t "committed"` | ❌ Wave 0 |
| MONITOR-03 | `noChanges{step:4}` → step 4 done | unit | `vitest run src/shared/queue-state.test.ts -t "noChanges"` | ❌ Wave 0 |
| MONITOR-03 | `step{current:5}` → step 5 running; `loaded{startAt:4}` → steps 1-3 skipped | unit | `vitest run src/shared/queue-state.test.ts -t "skipped"` | ❌ Wave 0 |
| MONITOR-03 | `stopping` → current running step error; precedence error>done | unit | `vitest run src/shared/queue-state.test.ts -t "stopping"` | ❌ Wave 0 |
| MONITOR-03 | exit 0 / complete → unreached stay pending (NOT done) | unit | `vitest run src/shared/queue-state.test.ts -t "exit0"` | ❌ Wave 0 |
| MONITOR-03 | re-run: done-events then reset/seed → all pending | unit | `vitest run src/shared/queue-state.test.ts -t "reset"` | ❌ Wave 0 |
| MONITOR-03 | reference-equality: unchanged event returns same QueueState ref | unit | `vitest run src/shared/queue-state.test.ts -t "no-op ref"` | ❌ Wave 0 |

### Sampling Rate
- **Per task commit:** `node node_modules/vitest/vitest.mjs run src/shared/steps-parser.test.ts src/shared/queue-state.test.ts`
- **Per wave merge:** `npm test` (full `vitest run` across `src/shared` + `src/main`)
- **Phase gate:** full suite green + `npx tsc --noEmit` (the very tsc gate that is step 10 in steps.txt — `[VERIFIED: steps.txt:83]`) for both `tsconfig.node.json` and the web config.

### Wave 0 Gaps
- [ ] `src/shared/steps-parser.test.ts` — lossless round-trip, 27-executable count on the real file (fixture the exact bytes incl. BOM), execIndex↔lineNo mapping (exec 8 = line 79), classify model/shell/plain, BOM handling, CRLF tolerance, trailing-newline (no phantom blank)
- [ ] `src/shared/queue-state.test.ts` — committed→done, noChanges→done, step→running, loaded{startAt}→skipped, stopping→error, exit-nonzero→error, exit0/complete no-op, precedence (no done→running regress), duplicate-committed idempotent, re-run reset, same-ref-when-unchanged
- [ ] (optional) `src/main/queue-store.test.ts` — fake-send feed asserts pushed `queue:changed` payloads + `get()` snapshot; missing-file → empty queue + one seed push (no throw)
- [ ] Framework install: none — vitest already present `[VERIFIED: package.json]`

## Security Domain

> `security_enforcement` not explicitly false; Phase 1 locked the posture. Phase 4 adds two serializable data channels + one main-side `fs.readFileSync` of a known fixed path. No new powerful renderer surface.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V5 Input Validation | yes | `queueGet` takes no args; `queueChanged` is main→renderer push of plain data; `steps.txt` content is parsed in main and only serializable `QueueStep[]` crosses the bridge (no code eval) |
| V12 File Handling | yes | Main reads a single hard-coded path `C:\tmp\autopilot\steps.txt` (no renderer-supplied path, no traversal); read-only `[VERIFIED: path hard-coded in run.ps1:57-58 + process-manager.ts:11]` |
| V2 Auth / V3 Session / V4 Access | no | local single-window desktop app, no auth surface |
| V6 Cryptography | no | no secrets handled |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Renderer reads arbitrary file via queue API | Information disclosure | Path is hard-coded in MAIN; renderer cannot supply a path; `getQueue` is arg-less |
| Renderer injecting queue state | Tampering | State is main-owned; `queue:get` read-only invoke, `queue:changed` one-way main→renderer |
| Marker/line injection via claude output flipping a row | Tampering | Anchored `parseLine` regexes + `stream==='stdout'` guard `[VERIFIED: index.ts:15]`; worst case transient cosmetic status (A2) |
| contextIsolation bypass | Elevation | Unchanged: `sandbox:true, contextIsolation:true, nodeIntegration:false` `[VERIFIED: index.ts:39-41]` |
| Path traversal / write | Tampering | Phase 4 is READ-ONLY; never writes steps.txt (Phase 6) |

## Project Constraints (from CLAUDE.md)
Project `./CLAUDE.md` (workspace root) contains only placeholder `#test` lines — no actionable directives `[VERIFIED: read at session start]`. Governing conventions come from the existing code and CONTEXT.md:
- File header comment `// src/<path>` on every module `[VERIFIED: every src file, e.g. stdout-parser.ts:1, pipeline-tracker.ts:1]`
- Named exports for pure logic (`parseSteps`, `reduceQueue`, `initialQueueState`); default export for React components `[VERIFIED: stdout-parser.ts named; App.tsx/StatusBar.tsx default]`
- `IpcChannels` enum for all channel names — no string literals; mirror `'x:y:z'` naming `[VERIFIED: ipc.ts:4-13, ipc.test.ts asserts each]`
- Types shared across tiers live in `ipc.ts` so the renderer can import them without cross-`src` reaches (Phase 3 put `PipelineState` there `[VERIFIED: ipc.ts:57-68]`)
- Pure logic in `src/shared` (node-env testable, no electron import at top level); side-effects (fs, ipc) isolated in `src/main` host classes — mirror `StreamDecoder`/`ProcessManager` and `PipelineTracker` `[VERIFIED: process-manager.ts, pipeline-tracker.ts]`
- Main owns state; renderer pulls-on-mount-then-subscribes (`getX()` + `onX(cb)`) `[VERIFIED: ipc.ts:81-82, preload:37-41, App/StatusBar pattern]`
- **CONTEXT locks:** no chokidar/fs.watch/`state/*.DONE`/new dependency; reuse `parseLine`; read-only (no steps.txt writes); additive IPC only

## Reuse vs New Files (recommended exact paths)

| Action | Path | Notes |
|--------|------|-------|
| NEW | `src/shared/steps-parser.ts` | pure `parseSteps(text) → QueueStep[]`; reuses `stripBom`; named export |
| NEW | `src/shared/steps-parser.test.ts` | node-env: round-trip, count 27, execIndex, classify, BOM, CRLF, trailing-newline |
| NEW | `src/shared/queue-state.ts` | `reduceQueue` + `initialQueueState` + `seedQueue`; imports `QueueState`/`QueueStep`/`ParseEvent` from `./ipc` + `./stdout-parser` |
| NEW | `src/shared/queue-state.test.ts` | node-env: status machine, precedence, skipped, reset, idempotence, ref-equality |
| NEW | `src/main/queue-store.ts` | host: `readFileSync` seed, holds state, `onLine`/`onExit`/`reset`/`get`, pushes `queue:changed` |
| NEW (optional) | `src/main/queue-store.test.ts` | fake-send feed + missing-file degradation |
| NEW | `src/renderer/src/components/QueuePanel.tsx` | default export, read-only view, pull-on-mount + subscribe |
| NEW (optional) | `src/renderer/src/components/QueuePanel.css` | mirror `StatusBar.css` convention |
| EDIT | `src/shared/ipc.ts` | additive: `queueGet`/`queueChanged` channels; `QueueStepKind`/`QueueStepStatus`/`QueueStep`/`QueueState` types; `getQueue`/`onQueue` Api methods |
| EDIT | `src/shared/ipc.test.ts` | add 2 channel-name + 2 Api-signature assertions (mirror existing 16) |
| EDIT | `src/preload/index.ts` | additive: `getQueue`, `onQueue` via existing `sub<T>`; import `QueueState` |
| EDIT | `src/main/index.ts` | instantiate `QueueStore(send)`; feed `queueStore.onLine`/`onExit` in `send()`; `queueStore.reset()` in start handler; `handle(queueGet)` |
| EDIT | `src/renderer/src/App.tsx` | mount `<QueuePanel />` below `<StatusBar />` |
| REUSE | `src/shared/stdout-parser.ts` | UNCHANGED — `parseLine` emits all needed events |
| REUSE | `src/shared/line-buffer.ts` | UNCHANGED — `stripBom` for the BOM |
| REUSE | `src/main/process-manager.ts` | UNCHANGED — emits `pipelineLine`/`pipelineExit`; hard-codes steps.txt dir |
| REUSE | `src/main/pipeline-tracker.ts` | UNCHANGED — template for QueueStore; runs in parallel |
| REUSE | `src/preload` `sub<T>` | UNCHANGED helper |

## Sources

### Primary (HIGH confidence)
- `C:\tmp\autopilot\steps.txt` (135 physical lines, full read) — the real pipeline input; 27 executable lines, UTF-8 BOM (`ef bb bf`), LF endings, trailing newline — all measured empirically via awk/xxd/file
- `C:\tmp\autopilot\run.ps1` lines 57-62 (paths + creates only logs/+out/, NO state/*.DONE), 93-94 (the executable-line filter), 98 (`Loaded $($steps.Count)`), 137-141 (`$steps[$i-1]` + `=== [$i/N] ===`), 150 (shell regex), 175 & 255 (`Committed step $i`), 185 (`@(opus|sonnet|haiku)\s+(.*)`), 257 (no-changes), 163 & 227 (`Stopping.`), 263 (`Pipeline complete.`)
- `src/shared/stdout-parser.ts:2-60` — the `ParseEvent` union + `parseLine` (REUSED; note `exit` IS in the union, `stopping` carries no `raw`, `resumeHHMM`)
- `src/shared/pipeline-state.ts:1-69` — reducer template (`reducePipeline`, same-ref-when-unchanged)
- `src/main/pipeline-tracker.ts:1-37` — main-owned consumer template (onLine/onExit/reset/apply, ref dedupe)
- `src/main/index.ts:11-22,89,105` — the `send` sink wiring + start-handler reset + `handle(stateGet)` seam Phase 4 extends
- `src/main/process-manager.ts:11-12,99-104` — steps.txt dir family + per-complete-line emission
- `src/shared/ipc.ts:4-83` — locked channels/types/Api to extend additively
- `src/shared/line-buffer.ts:3-12` — `splitLines` (`/\r?\n/`) + `stripBom`
- `src/preload/index.ts:14-42` — `sub<T>` + pull-on-mount/subscribe pattern
- `src/renderer/src/App.tsx:3,66` + `StatusBar.tsx` (per 03 research) — component mount + pull/subscribe convention
- `vitest.config.ts`, `package.json`, `src/shared/ipc.test.ts` — test env (node, `src/shared/**`+`src/main/**`), versions, assertion style
- `.planning/phases/04-queuestore-queuepanel/CONTEXT.md` — locked decisions, marker→status mapping, line-classification grammar
- `.planning/phases/03-…/03-RESEARCH.md` — format template + parser/reducer/tracker anatomy

### Secondary (MEDIUM confidence)
- Electron `ipcMain.handle`/`webContents.send` request-response + push patterns — corroborated by existing Phase 2/3 usage in-repo

## Metadata
**Confidence breakdown:**
- Lossless `parseSteps` + execIndex alignment: HIGH — filter reproduced from run.ps1:93-94 and verified empirically (27 exec, BOM hazard found and resolved, exec 8 = line 79).
- `reduceQueue` status machine: HIGH — maps the CONTEXT marker table 1:1 against the verified `ParseEvent` union; precedence + idempotence + no-op cases all grounded in run.ps1 control flow.
- `QueueStore` host + wiring: HIGH — direct mirror of `PipelineTracker` + the existing `send` seam in `index.ts`.
- IPC additions: HIGH — additive, mirrors the locked Phase 3 contract and naming.
- QueuePanel React idioms: HIGH — same pull/subscribe pattern as StatusBar; component itself not unit-tested (no jsdom — by design).
- Real-run marker cadence (does claude output ever spoof a marker): MEDIUM — `UNMEASURED-PENDING-REAL-RUN`; anchored regexes + idempotent reducer make it self-correcting.

**Research date:** 2026-06-21
**Valid until:** 2026-07-21 (stable; no fast-moving deps; steps.txt content may grow but the parsing contract is fixed)
