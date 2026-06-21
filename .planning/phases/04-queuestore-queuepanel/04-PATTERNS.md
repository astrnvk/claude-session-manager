# Phase 4: QueueStore + QueuePanel (read-only) - Pattern Map

**Mapped:** 2026-06-21
**Files analyzed:** 6 new (+2 test) + 4 modified
**Analogs found:** every new file has a direct in-repo twin — Phase 4 is the structural sibling of Phase 3, so each new file mirrors its Phase-3 counterpart almost 1:1.

Phase 3 already built the exact seams Phase 4 reuses: a pure `parseLine` (`stdout-parser.ts`), a pure reducer (`pipeline-state.ts`), a main-owned consumer with reference-equality dedupe (`pipeline-tracker.ts`), additive IPC (`ipc.ts`), and a pull-on-mount-then-subscribe React view (`StatusBar.tsx`). Phase 4 does the **per-step / whole-queue** version of each, consuming the **same** `ParseEvent` stream. Cite these files; do not invent new layouts. The one genuinely new thing is the **lossless `steps.txt` parse with execIndex alignment** — its grammar comes from `run.ps1` (cited below), its file *shape* from `stdout-parser.ts`.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog (real path) | Match Quality |
|-------------------|------|-----------|----------------------------|---------------|
| `src/shared/steps-parser.ts` (NEW) | utility (pure) | transform (text → `QueueStep[]`) | `src/shared/stdout-parser.ts` | exact (pure string→typed, node-env, no electron import) |
| `src/shared/steps-parser.test.ts` (NEW) | test | — | `src/shared/pipeline-state.test.ts` | exact |
| `src/shared/queue-state.ts` (NEW) | utility (pure reducer) | event-driven `(state, event) => state` | `src/shared/pipeline-state.ts` | exact (same reducer discipline) |
| `src/shared/queue-state.test.ts` (NEW) | test | — | `src/shared/pipeline-state.test.ts` | exact |
| `src/shared/ipc.ts` (MODIFIED — extend) | config / contract | request-response (invoke) + event-driven (send) | itself — the Phase-3 `pipeline:state:*` additions (`ipc.ts:11-12,57-68,81-82`) | exact (extend in place) |
| `src/shared/ipc.test.ts` (MODIFIED — extend) | test | — | itself (`ipc.test.ts:40-46,82-90`) | exact |
| `src/main/queue-store.ts` (NEW) | main-owned state consumer | event-driven (onLine/onExit → reduce → send) | `src/main/pipeline-tracker.ts` | exact (near-identical structural twin) |
| `src/main/queue-store.test.ts` (NEW) | test | — | `src/main/pipeline-tracker.test.ts` | exact |
| `src/main/index.ts` (MODIFIED) | main entry / IPC handlers + state owner | request-response (`queue:get`) + event-driven (`queue:changed`) | itself — `tracker` wiring (`index.ts:13-21,89`) | exact |
| `src/preload/index.ts` (MODIFIED) | preload bridge | request-response + event subscription | itself — `getPipelineState`/`onPipelineState` (`preload:37-41`) | exact |
| `src/preload/index.d.ts` | dts | — | itself (`index.d.ts:1-8`) | **no edit needed** (Api widening propagates) |
| `src/renderer/src/components/QueuePanel.tsx` (NEW) | React component | request-response (pull on mount) + event-driven (subscribe) | `src/renderer/src/components/StatusBar.tsx` | exact |
| `src/renderer/src/components/QueuePanel.css` (NEW) | styles | — | `src/renderer/src/components/StatusBar.css` | exact |
| `src/renderer/src/App.tsx` (MODIFIED — mount) | renderer entry | — | itself — `<StatusBar />` mount (`App.tsx:3,66`) | exact |

---

## Pattern Assignments

### `src/shared/steps-parser.ts` (NEW — pure utility, transform)

**Analog:** `src/shared/stdout-parser.ts` (a pure, electron-free, node-env-tested string→typed module in the SAME folder — the exact shape template).

**Conventions to copy (verbatim from `stdout-parser.ts`):**
- **File-header path comment** line 1: `// src/shared/steps-parser.ts` (every `src/` file opens with its own path — `stdout-parser.ts:1`, `pipeline-state.ts:1`, `ipc.ts:1`).
- **Named exports only**, no default. `export function parseSteps(text: string): QueueStep[]` mirrors `export function parseLine(raw: string): ParseEvent | null` (`stdout-parser.ts:27`). The `QueueStep` shape is an `export interface` (object shape → `interface`, see `ipc.ts:39`); any `kind` string union is an `export type` like `ParseEvent`'s discriminator style (`stdout-parser.ts:2-12`).
- **Module-scope `const RE_*` regexes**, declared above the function (`stdout-parser.ts:17-25`). For the executable-line classifier reuse the EXACT patterns `run.ps1` uses (see grammar table below).
- **Return plain serializable objects** so `QueueStep[]` crosses IPC unchanged (the whole `ParseEvent` union is plain objects — `stdout-parser.ts:2-12`).
- **No top-level electron import** — `stdout-parser.ts` imports nothing; `steps-parser.ts` should likewise import nothing (or only `import { type … } from './ipc'` for the `QueueStep` type, relative same-folder, mirroring `pipeline-state.ts:2`).

**Grammar source of truth — `run.ps1` (verified, real line numbers):**
- **Executable-line filter (THE alignment fact), `run.ps1:92-94`:**
  ```powershell
  $steps = Get-Content $stepsF |
      Where-Object { $_.Trim() -ne "" -and -not $_.TrimStart().StartsWith("#") }
  ```
  → blank lines and `#`-comment lines are SKIPPED and **never get an execIndex**. The loop runs `for ($i = $StartAt; $i -le $steps.Count; $i++)` over this filtered array (`run.ps1:137`), so stdout `step N` = the **Nth executable line**, not physical line N.
- **Per-executable-line classifier (display kind only — all are "a step"):**
  - model marker, `run.ps1:185` → `^@(opus|sonnet|haiku)\s+(.*)$` (strips marker, prints `[model: X]` at `:188`).
  - shell marker, `run.ps1:150` → `^(npm |bash |sh |cd )` (prints `[shell] …` at `:152`, runs via `cmd /c`).
  - anything else → plain claude task.
- **Lossless requirement (criterion 4):** keep EVERY physical line with its `kind` (`executable` | `comment` | `blank`) and its raw text so Phase 6 can round-trip-write. Only `executable` lines receive a 1-based `execIndex`. The parser is pure and deterministic — no `Date.now()`, no fs (the file is read in MAIN; the parser only takes the already-read `text`).

**No analog for the field schema** — `QueueStep` is new. The repo gives the *shape* (pure named fn, plain-object return, `// src/…` header, module-scope `RE_*`); `run.ps1` gives the *grammar* and the execIndex rule.

---

### `src/shared/queue-state.ts` (NEW — pure reducer)

**Analog:** `src/shared/pipeline-state.ts` (exact reducer template — same purity discipline, same `now`-as-parameter, same switch-over-`event.kind`, same same-reference-when-unchanged contract).

**Conventions to copy (verbatim from `pipeline-state.ts`):**
- **File-header** `// src/shared/queue-state.ts`.
- **Type imports at top:** `import type { QueueState, QueueStep } from './ipc'` and `import type { ParseEvent } from './stdout-parser'` — exactly the import block at `pipeline-state.ts:2-3`. **REUSE the Phase-3 `ParseEvent` union; do NOT define a second live-marker event type or a second parser** (CONTEXT lines 46-50, 105-106).
- **`export const initialQueueState` / initial queue** mirroring `pipeline-state.ts:5-14` (a named seed export the store and tests share).
- **Pure named reducer:** `export function reduceQueue(s: QueueState, e: ParseEvent, now: number): QueueState` — signature shape copied from `reducePipeline(s, e, now)` (`pipeline-state.ts:16`). `now` is a **parameter**, never `Date.now()` inside (keeps it deterministic for tests; see `pipeline-state.test.ts:6` `const t = 1_000_000`). Phase 4 may not even need `now` per the status grammar, but keep the parameter for signature parity / future use.
- **`switch (e.kind)` with a `default: return s`** (`pipeline-state.ts:17,66-67`).
- **Same-reference-when-unchanged (CRITICAL — the dedupe contract the store relies on):** when an event produces no change, **return `s` itself** (`pipeline-state.ts:49,61` return the unchanged input; `committed`/`noChanges` while not-waiting return `s`). The store skips the IPC push on `next === this.state` (`pipeline-tracker.ts:33`), so the reducer MUST return the identical reference for no-ops. Never return a fresh `{ ...s }` when nothing changed.
- **Immutability:** every changing branch returns a NEW object (`{ ...s, … }`, `pipeline-state.ts:19,26,…`); never mutate `s` in place. For the per-step array, replace the changed `QueueStep` and the `steps` array (e.g. `steps.map(...)`) so identity changes only when content does.

**Status grammar (from CONTEXT lines 83-100, traced to `run.ps1` markers):** map `ParseEvent` → per-step status by `execIndex`:

| `ParseEvent` (from `parseLine`) | `run.ps1` source line | Per-step effect |
|---|---|---|
| `loaded{total, startAt}` | `run.ps1:98` | total=N; steps with execIndex `< startAt` → **skipped**; cursor = startAt |
| `step{current, total, task}` | `run.ps1:141` | step `current` → **running** |
| `committed{step}` | `run.ps1:175` & `:255` | step `step` → **done** |
| `noChanges{step}` | `run.ps1:257` | step `step` → **done** |
| `stopping` | `run.ps1:163` & `:227` | current running step → **error** |
| `exit{code≠0}` | process exit | current running step → **error** (if not already done) |
| `exit{code=0}` / `complete` | `run.ps1:263` | no per-step change (done stay done; unreached stay pending) |
| `limit{…}` | `run.ps1:241` | step stays **running** (waiting is a *pipeline*-level concept owned by Phase 3) |

**Status precedence per step:** `error > done > running > skipped > pending`. A step never regresses from done back to running (enforce in the reducer; mirrors `pipeline-state.ts:61` "already done/error only records, never downgrades").

**Where the types live:** `QueueStep` / `QueueState` cross IPC as the `queue:get` / `queue:changed` payload — so define them in `ipc.ts` (next section) and `import type` them here, exactly as `pipeline-state.ts:2` imports `PipelineState`/`PipelineStatus` from `./ipc`. One home, imported everywhere.

---

### `src/shared/steps-parser.test.ts` + `src/shared/queue-state.test.ts` (NEW — tests)

**Analog:** `src/shared/pipeline-state.test.ts` (exact template — a pure-fn unit test in the auto-covered folder).

**Conventions to copy (verbatim):**
- Line 1 path-comment header (`pipeline-state.test.ts:1`).
- Import line **exactly:** `import { describe, it, expect } from 'vitest'` (`pipeline-state.test.ts:2`).
- Import the unit + seed: `import { reduceQueue, initialQueueState } from './queue-state'` and `import type { QueueState } from './ipc'` (mirror `pipeline-state.test.ts:3-4`).
- Deterministic clock constant `const t = 1_000_000` passed as the `now` arg (`pipeline-state.test.ts:6`) — only relevant if `reduceQueue` uses `now`.
- `describe('reduceQueue', () => { it('…', () => { … expect(…).toBe/toEqual(…) }) })` structure (`pipeline-state.test.ts:23-138`).
- **Assert the same-reference no-op explicitly** — copy `pipeline-state.test.ts:57-60` (`expect(s).toBe(running)`): a `committed`/`noChanges`/`step` that changes nothing must return the SAME reference, or the store's dedupe (`pipeline-tracker.ts:33`) breaks.
- For `steps-parser.test.ts`: assert the **execIndex alignment** explicitly — feed a `steps.txt` with leading comments + blanks interleaved and assert that physical line N's `execIndex` skips the non-executable lines (the single most important parsing fact, CONTEXT lines 66-72). Use `toEqual` on the full `QueueStep[]` like `line-buffer`-style structural asserts.
- **Co-located**, next to source under `src/shared/**` — never a `tests/` folder.

**CRITICAL — these placements RUN automatically.** `vitest.config.ts:6` include = `['src/shared/**/*.test.ts', 'src/main/**/*.test.ts']`, `environment: 'node'` (`vitest.config.ts:7`). Both new `src/shared` tests are covered — **no config edit needed**. Run: `npm test` → `vitest run`. Type gate: `npm run typecheck` (node + web).

---

### `src/shared/ipc.ts` (MODIFIED — contract, extend in place; ADDITIVE ONLY)

**Analog:** itself — specifically the Phase-3 additions (`ipc.ts:11-12` channels, `:57-68` state types, `:81-82` Api methods). Copy that block's structure for the queue equivalents. **Do NOT modify any Phase-3 channel/type** (CONTEXT lines 110-113).

**Existing shape to preserve (`ipc.ts:4-13`):**
```typescript
export const IpcChannels = {
  ping: 'ping',
  // … pipeline:* …
  pipelineStateChanged: 'pipeline:state:changed',
} as const
```

**Conventions to copy:**
- **Add new channels INSIDE the same `as const` object** (keeps literal-type narrowing). Add e.g. `queueGet: 'queue:get'` (invoke) and `queueChanged: 'queue:changed'` (event). Follow the existing colon-namespaced naming (`ipc.ts:6-12`).
- **New payload/object shapes are `export interface`** (mirror `PipelineState`, `ipc.ts:59-68`): `export interface QueueStep { … }` and `export interface QueueState { … }`. Any `kind`/`status` **string union is `export type`** (mirror `PipelineStatus`, `ipc.ts:57`): `export type QueueStepStatus = 'pending' | 'running' | 'done' | 'error' | 'skipped'`.
- **Keep the section-divider comment style** (`ipc.ts:53-55`, `:70-72`); add a "Phase 4 — queue state" block beneath the Phase-3 pipeline-state block.
- **Extend the `Api` interface (`ipc.ts:74-83`)** with two methods, matching the EXACT idioms Phase 3 added:
  - invoke: `getQueue: () => Promise<QueueState>` — mirrors `getPipelineState: () => Promise<PipelineState>` (`ipc.ts:81`).
  - subscribe: `onQueue: (cb: (q: QueueState) => void) => () => void` — mirrors `onPipelineState: (cb: (state: PipelineState) => void) => () => void` (`ipc.ts:82`).

**Invoke vs send grouping:** `queue:get` → `ipcMain.handle` + `ipcRenderer.invoke` (the proven `pipelineStateGet` path). `queue:changed` → `webContents.send` (main→renderer) + preload `sub<T>` (the proven `pipelineStateChanged` path). Both halves already exist in this file — no new IPC mechanism.

---

### `src/shared/ipc.test.ts` (MODIFIED — extend)

**Analog:** itself — the Phase-3 channel + Api assertions (`ipc.test.ts:40-46,82-90`).

**Conventions to copy:**
- Import line `import { describe, it, expect, expectTypeOf } from 'vitest'` (`ipc.test.ts:2`); add the new type imports (`QueueState`, `QueueStep`) to the existing `import { … } from './ipc'` block (`ipc.test.ts:3-13`).
- **Channel-name test per new channel:** `expect(IpcChannels.queueGet).toBe('queue:get')` (mirror `ipc.test.ts:40-46`).
- **`expectTypeOf` Api-signature test per new method:** `expectTypeOf<Api['getQueue']>().toEqualTypeOf<() => Promise<QueueState>>()` and the unsubscribe-fn form for `onQueue` (mirror `ipc.test.ts:82-90`).

---

### `src/main/queue-store.ts` (NEW — main-owned state consumer)

**Analog:** `src/main/pipeline-tracker.ts` — the **near-exact structural twin**. Copy the class wholesale and swap the reducer/state/channel.

**Conventions to copy (verbatim from `pipeline-tracker.ts`):**
- **File-header** `// src/main/queue-store.ts`.
- **Imports (`pipeline-tracker.ts:1-4`):** `import { IpcChannels, type QueueState } from '../shared/ipc'`, `import { parseLine } from '../shared/stdout-parser'` (**REUSE the Phase-3 parser**), `import { reduceQueue, initialQueueState } from '../shared/queue-state'`, plus `import { parseSteps } from '../shared/steps-parser'` (queue-only — needs the steps list to seed).
- **`type SendFn = (channel: string, payload: unknown) => void`** and **`constructor(private readonly send: SendFn) {}`** — the injected sink, copied from `pipeline-tracker.ts:6,11`. **Never import `mainWindow`**; main passes the sink in.
- **`private state: QueueState = initialQueueState`** (`pipeline-tracker.ts:9`), `get(): QueueState` (`:13-15`), `reset(): void` (`:17-19`), `onLine(line: string)` calling `parseLine` then `apply` (`:21-25`), `onExit(code)` synthesizing `{ kind: 'exit', code }` (`:27-29`).
- **`private apply(event)` — the dedupe core (`pipeline-tracker.ts:31-36`):**
  ```typescript
  const next = reduceQueue(this.state, event, Date.now())
  if (next === this.state) return        // reference-equality dedupe — skip push
  this.state = next
  this.send(IpcChannels.queueChanged, next)
  ```
  Identical to `PipelineTracker.apply`, only `reducePipeline`→`reduceQueue` and `pipelineStateChanged`→`queueChanged`.
- **Seeding the steps:** the one structural addition over PipelineTracker — the store must load `steps.txt` to know the step list before markers arrive. Read once on pipeline start (`reset`/a `load(text)` method that calls `parseSteps`). Keep the **fs read in MAIN, not in the pure parser** (parser stays pure; CONTEXT lines 108-110). No chokidar/watch — read once (see Anti-patterns).

---

### `src/main/queue-store.test.ts` (NEW — test)

**Analog:** `src/main/pipeline-tracker.test.ts` (exact template — a main-folder unit test that mocks `send`).

**Conventions to copy (verbatim):**
- `import { describe, it, expect, vi } from 'vitest'` (`pipeline-tracker.test.ts:2`).
- `function makeStore() { const send = vi.fn(); const store = new QueueStore(send); return { store, send } }` — mirror `makeTracker()` (`pipeline-tracker.test.ts:6-10`).
- Drive via real stdout strings (`store.onLine('=== [2/5] @opus task ===')`, `'  Committed step 1.'`) and assert state + that `send` was called with `IpcChannels.queueChanged` (mirror `pipeline-tracker.test.ts:25-29,46-54`).
- **Assert the no-push-on-unchanged path** (`pipeline-tracker.test.ts:31-44`): after a no-op event, `expect(send).not.toHaveBeenCalled()`. Covered by `vitest.config.ts:6` (`src/main/**`) — no config edit.

---

### `src/main/index.ts` (MODIFIED — wire the store; extend `send` + add handler)

**Analog:** itself — the existing `tracker` wiring (`index.ts:6,13-21,89,105`).

**Conventions to copy (verbatim seams):**
- **Instantiate next to `tracker`/`pm`:** `const store = new QueueStore(send)` beside `const tracker = new PipelineTracker(send)` (`index.ts:21`). Reuse the SAME module-local `send` function (`index.ts:11`).
- **Extend the `send` fan-out (`index.ts:11-19`)** — `send` already inspects the channel and feeds `tracker.onLine` / `tracker.onExit`. ADD the parallel queue feed in the SAME block:
  ```typescript
  if (channel === IpcChannels.pipelineLine) {
    const p = payload as PipelineLinePayload
    if (p.stream === 'stdout') { tracker.onLine(p.line); store.onLine(p.line) }
  } else if (channel === IpcChannels.pipelineExit) {
    const code = (payload as PipelineExitPayload).code
    tracker.onExit(code); store.onExit(code)
  }
  ```
  (mirrors `index.ts:13-18` exactly, with the `store` line added). Note the **stdout-only guard** (`index.ts:15`) — keep it; queue markers come on stdout.
- **Add the invoke handler inside `app.whenReady().then(...)`** next to the Phase-3 one: `ipcMain.handle(IpcChannels.queueGet, () => store.getState())` beside `ipcMain.handle(IpcChannels.pipelineStateGet, () => tracker.get())` (`index.ts:89`). Use `IpcChannels.*` constants — NEVER string literals.
- **Reset on start:** the start handler already calls `tracker.reset()` (`index.ts:105`); add `store.reset()` (or `store.load(parseSteps(read steps.txt))`) on the same line so the queue re-seeds per run. This is also the point to read `C:\tmp\autopilot\steps.txt` (same dir family as `RUN_PS1`/`WORK_DIR`, `process-manager.ts:11-12`).
- **No new lifecycle hook** — state is in-memory; `app.on('before-quit', …)` (`index.ts:113`) stays as-is.

---

### `src/preload/index.ts` (MODIFIED — extend `api` bridge)

**Analog:** itself — the `getPipelineState`/`onPipelineState` pair (`preload:37-41`) and the `sub<T>` helper (`preload:14-18`).

**Conventions to copy (verbatim):**
- **Add new keys to the SAME `const api: Api = { … }` object (`preload:20`)** — the `: Api` annotation forces preload to implement every new `Api` method (the drift guard).
- **invoke method:** `getQueue: () => ipcRenderer.invoke(IpcChannels.queueGet) as Promise<QueueState>` — one-liner mirroring `getPipelineState` (`preload:37-38`).
- **subscribe method via the existing `sub<T>`:** `onQueue: (cb: (q: QueueState) => void) => sub<QueueState>(IpcChannels.queueChanged, cb)` — mirrors `onPipelineState` exactly (`preload:40-41`). **Do NOT re-implement listener wiring** — `sub<T>` strips `IpcRendererEvent` and returns the unsubscribe fn (`preload:14-18`).
- Add `type QueueState` to the type imports from `'../shared/ipc'` (`preload:3-11`).
- Leave the `contextBridge.exposeInMainWorld('api', api)` guard (`preload:44-54`) UNTOUCHED.

---

### `src/preload/index.d.ts` (NO EDIT NEEDED)

`index.d.ts:2-8` declares `interface Window { api: Api }` importing `Api` from `'../shared/ipc'`. Widening `Api` in `ipc.ts` propagates automatically. **Do not redundantly touch this file** beyond confirming the `Api` import remains (same as Phase 3 — `03-PATTERNS.md` flagged this).

---

### `src/renderer/src/components/QueuePanel.tsx` (NEW — React component)

**Analog:** `src/renderer/src/components/StatusBar.tsx` — the exact pull-on-mount-then-subscribe pattern. Copy its effect structure and CSS-class discipline.

**Conventions to copy (verbatim from `StatusBar.tsx`):**
- **File-header** `// src/renderer/src/components/QueuePanel.tsx`.
- **Imports:** `import { useState, useEffect } from 'react'`, `import type { QueueState, QueueStep } from '../../../shared/ipc'`, `import './QueuePanel.css'` — mirror `StatusBar.tsx:1-4`. Access IPC ONLY via `window.api` (never `ipcRenderer` — security-locked).
- **`export default function QueuePanel(): React.JSX.Element`** — renderer components use **default export** (the ONE place defaults are allowed; `StatusBar.tsx:47`, App and Versions too). Return type `React.JSX.Element` (no `import React`).
- **Local seed constant** `const INITIAL_STATE: QueueState = { … }` (mirror `StatusBar.tsx:22-31`) so first paint has a value before the pull resolves.
- **Pull-on-mount + subscribe (criterion: survives `location.reload()`), copy `StatusBar.tsx:51-56` exactly:**
  ```typescript
  useEffect(() => {
    window.api.getQueue().then(setState).catch(() => {})
    const unsub = window.api.onQueue(setState)
    return unsub
  }, [])
  ```
- **Per-status visual mapping** via `Record<QueueStepStatus, string>` lookup objects (mirror `STATUS_GLYPHS`/`STATUS_LABELS`, `StatusBar.tsx:6-20`) and a `className` keyed off status (`sb-pill--${status}`, `StatusBar.tsx:84`) → use `qp-step--${step.status}`.
- **Render the list read-only:** map `state.steps` to rows; NO buttons, NO inputs, NO mutation (read-only this phase — CONTEXT lines 114-115). Mirror StatusBar's static-render discipline (it only displays).
- **No DOM/component test** — see "No Analog Found". Verify QueuePanel MANUALLY, exactly as StatusBar was (CONTEXT lines 118-120).

**Mount it in `App.tsx`** next to `<StatusBar />` (next section).

---

### `src/renderer/src/components/QueuePanel.css` (NEW — styles)

**Analog:** `src/renderer/src/components/StatusBar.css` — co-located component CSS imported by the component (`StatusBar.tsx:4`).

**Conventions to copy:**
- **File-header comment** `/* src/renderer/src/components/QueuePanel.css */` (mirror `StatusBar.css:1`).
- **`qp-` class prefix** mirroring StatusBar's `sb-` prefix (CONTEXT references `qp-*`). Per-status color classes mirror `StatusBar.css:36-40` (`.sb-pill--running { color: var(--sb-status-running, #3fb950); }`) → `.qp-step--running`, `--done`, `--error`, `--skipped`, `--pending`, each visually distinct (criterion 2).
- **CSS custom-property fallbacks** `var(--qp-…, #hex)` (mirror `StatusBar.css:3-8`); reuse the same dark palette / status colors for consistency.
- **Compact layout** — the window is 420×640 (`index.ts:26-27`); keep rows tight, `font-variant-numeric: tabular-nums` for indices (mirror `StatusBar.css:55`), `text-overflow: ellipsis` for long task text (mirror `.sb-task`, `StatusBar.css:83-89`).
- `@media (prefers-reduced-motion: reduce)` guard if any animation is added (mirror `StatusBar.css:49-51,116-118`).

---

### `src/renderer/src/App.tsx` (MODIFIED — mount QueuePanel)

**Analog:** itself — the `<StatusBar />` import + mount (`App.tsx:3,66`).

**Conventions to copy:**
- `import QueuePanel from './components/QueuePanel'` beside `import StatusBar from './components/StatusBar'` (`App.tsx:3`).
- Render `<QueuePanel />` next to `<StatusBar />` inside `<main>` (`App.tsx:66`). App is the only rendered renderer entry (`main.tsx` mounts `<App/>` in StrictMode); the subscribe-on-mount + `return unsub` cleanup handles StrictMode's double-invoke correctly (same as StatusBar). No other App change.

---

## Shared Patterns

### Reuse Phase-3 `parseLine` — one live-marker parser, never two
**Source:** `src/shared/stdout-parser.ts` (already emits `loaded`/`step`/`committed`/`noChanges`/`stopping`/`complete`/`exit` — `stdout-parser.ts:2-12`).
**Apply to:** `queue-state.ts` and `queue-store.ts` import `parseLine` and `ParseEvent` from it. Phase 4 adds NO second live-marker parser (CONTEXT lines 50, 105-106). The only NEW parser is `parseSteps` (text→`QueueStep[]`), a different concern (file body, not stdout).

### Pure reducer: `now` param + same-reference-when-unchanged
**Source:** `src/shared/pipeline-state.ts:16,49,61` consumed by `src/main/pipeline-tracker.ts:31-36`.
**Apply to:** `reduceQueue` — take `now` as a parameter (deterministic tests), and return the **identical input reference** on a no-op so the store's `if (next === this.state) return` dedupe (`pipeline-tracker.ts:33`) suppresses the IPC push.

### Main-owned state + injected `send` sink — main owns the window
**Source:** `src/main/index.ts:11` `send` fn + `:21` `new PipelineTracker(send)`; consumed in `pipeline-tracker.ts:11`.
**Apply to:** `QueueStore(send)` — emit `queueChanged` through the SAME sink; never import `mainWindow` into the store. The `send` fan-out in `index.ts:13-18` is where you feed `store.onLine`/`store.onExit` (add beside the `tracker` calls).

### Single-source-of-truth IPC contract — additive only
**Source:** `src/shared/ipc.ts` (consumers: `index.ts:4`, `preload:3-11`). Phase-3 round-trip to copy:
```
main:    ipcMain.handle(IpcChannels.pipelineStateGet, () => tracker.get())   (index.ts:89)
preload: getPipelineState: () => ipcRenderer.invoke(IpcChannels.pipelineStateGet)  (preload:37-38)
event:   send(IpcChannels.pipelineStateChanged, next) ↔ sub<PipelineState>(…, cb)  (pipeline-tracker.ts:35 / preload:40-41)
```
**Apply to:** `queueGet`/`queueChanged` — same three-line pattern, swap the names. Never hardcode a channel string. Do NOT touch Phase-3 channels.

### `sub<T>` subscribe helper — reuse, never re-implement
**Source:** `src/preload/index.ts:14-18`.
**Apply to:** `onQueue` is one line: `sub<QueueState>(IpcChannels.queueChanged, cb)`. It strips `IpcRendererEvent` and returns the unsubscribe fn.

### Pull-on-mount-then-subscribe React view
**Source:** `src/renderer/src/components/StatusBar.tsx:51-56`.
**Apply to:** `QueuePanel` — `getQueue().then(setState)` then `onQueue(setState)`, `return unsub` from the effect. State lives in main, so the panel rehydrates after `location.reload()`.

### Named exports + `// src/<path>` header; default export ONLY for renderer components
**Source:** every `src/` file (`stdout-parser.ts:1`, `pipeline-state.ts:1`, `ipc.ts:1`, `pipeline-tracker.ts:1`); renderer default export at `StatusBar.tsx:47`.
**Apply to:** all new `src/shared` + `src/main` files use named exports + path header; `QueuePanel.tsx` uses `export default`. `export interface` for object shapes (`QueueStep`/`QueueState`), `export type` for string unions (`QueueStepStatus`).

### Security posture locked — do not touch
**Source:** `index.ts:39-41` (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`) + `preload:44-54` guard.
**Apply to:** renderer gets ONLY typed `window.api`; `QueueStep`/`QueueState` are plain serializable data. No new powerful surface; QueuePanel never touches Node.

---

## Anti-patterns / do NOT do

### 1. The chokidar / `state/*.DONE` trap (FALSE premise — superseded)
**DO NOT** add `chokidar`, `fs.watch`, any filesystem watcher, or watch `state/*.DONE` files. **No new dependency.** ROADMAP Phase 4 criterion 3 ("Done driven by `state/*.DONE` via chokidar") is **stale and FALSE** — superseded by CONTEXT.md criterion 3 (lines 22-34). Verified in `run.ps1`: it creates only `logs/` and an unused `out/` dir (`run.ps1:60-62`) and writes **NO** `state/*.DONE` files — there is nothing to watch. **Done comes from STDOUT markers** `Committed step N.` (`run.ps1:175,255`) and `Step N made no file changes…` (`run.ps1:257`), which Phase-3's `parseLine` already extracts as `committed`/`noChanges` events (`stdout-parser.ts:7-8,43-47`). Map NO file to a watcher pattern. `steps.txt` is read **once** on pipeline start (and may be re-read on demand) — not watched.

### 2. The physical-line-vs-execIndex trap (THE alignment fact)
**DO NOT** assume stdout `step N` = physical line N of `steps.txt`. `run.ps1:92-94` filters out blank lines and `#`-comment lines BEFORE indexing, and the loop counts only the filtered array (`run.ps1:137`, `$steps.Count`). So `step N` = the **Nth executable line**. `parseSteps` MUST keep every physical line (lossless, criterion 4) but assign 1-based `execIndex` ONLY to executable lines; `reduceQueue` matches markers to steps **by `execIndex`, not array position or physical line number**. Test this explicitly with interleaved comments/blanks (see test section).

### 3. Do NOT write a second live-marker parser
Reuse `parseLine`/`ParseEvent` verbatim (`stdout-parser.ts`). The ONLY new parser is `parseSteps` (file body → `QueueStep[]`), a distinct concern.

### 4. Do NOT retrofit Phase-3 IPC
`queue:get`/`queue:changed`, `QueueStep`/`QueueState`, `getQueue`/`onQueue` are ADDITIVE. Leave `pipeline:state:*` and `PipelineState` untouched (CONTEXT lines 110-113).

### 5. Do NOT break the same-reference dedupe
`reduceQueue` no-ops MUST return the input `s` (not `{ ...s }`), or `queue-store.ts`'s `if (next === this.state) return` (`pipeline-tracker.ts:33`) fires on every line and floods IPC.

### 6. Do NOT write `steps.txt` or add controls
Read-only phase. No write-back (Phase 6), no Start/Stop/Pause buttons (Phase 5). `QueuePanel` renders; it does not mutate. The lossless parse exists only to ENABLE Phase 6.

### 7. Do NOT add a jsdom/web vitest env for a QueuePanel DOM test
`vitest.config.ts:7` has a single `environment: 'node'` project — a `.tsx` DOM-render test would FAIL and require a NEW dependency + config surface. Push all logic into the pure `src/shared` units (`steps-parser`, `queue-state`) and test those exhaustively; verify `QueuePanel` MANUALLY (same as StatusBar).

---

## No Analog Found

| Unit | Role | Data Flow | Reason / Handling |
|------|------|-----------|-------------------|
| `QueueStep` field schema | type/contract | — | No per-step model exists yet. Shape: `{ execIndex: number \| null, kind: 'executable'\|'comment'\|'blank', raw: string, display?: string, model?: string \| null, isShell?: boolean, status: QueueStepStatus }` — derive fields from `run.ps1` classifier (`:150,185`) + lossless requirement (CONTEXT 35-37). Define in `ipc.ts`. |
| `parseSteps` grammar internals | utility internals | transform | No steps.txt-parsing precedent. Spec = `run.ps1:92-94` (filter) + `:150,185` (classifier). Shape template = `stdout-parser.ts`. |
| Reading `steps.txt` from disk in main | main I/O | file-I/O (one-shot read) | Repo has no fs-read precedent (`process-manager.ts` only spawns). Read once on start with `node:fs` `readFileSync(join(WORK_DIR,'steps.txt'),'utf8')` in MAIN (`queue-store.ts` or `index.ts` start handler), feed the text to the PURE `parseSteps`. Path family from `process-manager.ts:11-12`. **NOT a watcher** (Anti-pattern 1). |
| `QueuePanel` DOM/component test | test | — | No web/jsdom vitest env (`vitest.config.ts:7` = `node`). A `.tsx` render test would FAIL. Push logic to pure `src/shared` units (tested under node); verify panel MANUALLY (StatusBar precedent). Do NOT add jsdom + deps. |

## Metadata

**Analog search scope:** entire `src/` tree, `vitest.config.ts`, `C:\tmp\autopilot\run.ps1` (lines 1-264, verified marker emission + executable-line filter), Phase-4 `CONTEXT.md`, Phase-3 `03-PATTERNS.md`.
**Files scanned:** all 12 mandatory reads (source/config/planning) + `run.ps1` (grammar source) + Phase-3 test files for the test-pattern citations.
**Key facts verified against `run.ps1`:** executable-line filter `:92-94`; loop over filtered array `:137`; `=== [i/N] task ===` `:141`; `[model: X]` `:188`; `[shell] task` `:152`; `Committed step i.` `:175,255`; `Step i made no file changes` `:257`; `… Stopping.` `:163,227`; `Pipeline complete.` `:263`; only `logs/`+`out/` dirs created, NO `state/*.DONE` `:60-62`.
**Pattern extraction date:** 2026-06-21
