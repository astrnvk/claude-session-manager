# Phase 5: Pipeline Controls - Pattern Map

**Mapped:** 2026-06-22
**Files analyzed:** 1 new (+1 test) + 8 modified (+3 test extensions) + 1 run.ps1 edit
**Analogs found:** EVERY new/changed code surface has a direct in-repo twin. Phase 5 is almost entirely **wiring + additive contract growth** — Phases 2–4 already shipped `ProcessManager` (spawn/tree-kill/buildArgs/double-start guard), the full `pipeline:start`/`pipeline:stop` IPC round-trip, two pure reducers, two main-owned state stores with reference-equality dedupe, and the pull-on-mount-then-subscribe React view. The ONLY genuinely new mechanisms are: (1) a `node:fs` **write** in main (precedent: `queue-store.ts`'s `node:fs` **read**), and (2) a 3-line additive run.ps1 between-steps sentinel check (no in-repo analog — run.ps1 is the controlled artifact, not app code; spec is in this doc).

Cite the files below; do NOT invent layouts. The contract is locked single-source-of-truth (`ipc.ts`) — every change is **additive**.

> **CRITICAL reducer-signature gotcha (verified):** `reducePipeline(s, e, now)` takes `now` (`pipeline-state.ts:16`); `reduceQueue(state, event)` does **NOT** take `now` (`queue-state.ts:47`). They diverged in Phase 4. The new `paused` case must be added to BOTH, each matching ITS OWN existing signature. Do not add `now` to `reduceQueue`.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog (real path) | Match Quality |
|-------------------|------|-----------|----------------------------|---------------|
| `src/shared/ipc.ts` (MODIFIED — extend) | config / contract | request-response (invoke) + event (send) | itself — the `pipelineStart`/`pipelineStop` channels (`:6-7`), `PipelineStatus` union (`:82`), `Api` methods (`:101-102`) | exact (extend in place) |
| `src/shared/ipc.test.ts` (MODIFIED — extend) | test | — | itself (`:25-27` channel test, `:69-71` Api type test) | exact |
| `src/shared/stdout-parser.ts` (MODIFIED — add `paused`) | utility (pure) | transform (line → typed event) | itself — `RE_*` consts + ordered `parseLine` (`:17-25`, `:27-59`) | exact (extend in place) |
| `src/shared/stdout-parser.test.ts` (MODIFIED — extend) | test | — | itself (`:43-46` marker test, `:72-75` non-collision test) | exact |
| `src/shared/pipeline-state.ts` (MODIFIED — add `paused` case + exit guard) | utility (pure reducer) | event-driven `(s,e,now)=>s` | itself — `case 'complete'`/`'stopping'`/`'exit'` (`:54-64`) | exact (extend in place) |
| `src/shared/pipeline-state.test.ts` (MODIFIED — extend) | test | — | itself (`:80-103`) | exact |
| `src/shared/queue-state.ts` (MODIFIED — `paused` case, OPTIONAL) | utility (pure reducer) | event-driven `(state,event)=>state` | itself — `case 'stopping'`/`'exit'` (`:65-66`) | exact (extend in place) |
| `src/main/index.ts` (MODIFIED — pause handler + stale-PAUSE clear, real start opts) | main entry / IPC handlers | request-response (invoke) + file-I/O (fs write) | itself — `pipelineStart` validation+reset (`:100-117`), `pipelineStop` (`:119`) | exact (extend in place) |
| `src/main/process-manager.ts` (RESTART — reuse as-is; no edit needed) | service (process lifecycle) | event-driven / request-response | itself — `start`/`buildArgs`/`stop` (`:15-22`, `:49-88`) | exact (reuse, no change) |
| `src/main/index.pause.test.ts` (NEW — pause handler test) | test | — | `src/main/process-manager.test.ts` (mock `child_process`) → mock `node:fs` instead | role-match (mock-a-node-builtin test) |
| `src/preload/index.ts` (MODIFIED — add `pausePipeline`) | preload bridge | request-response (invoke) | itself — `stopPipeline` (`:27`), `sub<T>` (`:14-19`) | exact |
| `src/preload/index.d.ts` (NO EDIT) | dts | — | itself — `Api` import propagates | **no edit needed** |
| `src/renderer/src/App.tsx` (MODIFIED — real controls + drop `dryRun:true`) | renderer entry | request-response (invoke) | itself — `handleSpawn`/`handleStop` (`:44-63`); StatusBar status mapping (`StatusBar.tsx:6-20`) | exact (in-place) |
| `src/renderer/src/components/StatusBar.tsx` (MODIFIED — add `stopping`/`paused` glyph+label) | React component | event-driven (subscribe) | itself — `STATUS_GLYPHS`/`STATUS_LABELS` maps (`:6-20`) | exact (extend the Records) |
| `src/renderer/src/components/StatusBar.css` (MODIFIED — add pill colors, OPTIONAL) | styles | — | itself — `.sb-pill--*` color classes (`:36-40`) | exact |
| `C:\tmp\autopilot\run.ps1` (MODIFIED — 3-line pause check) | controlled script | event-driven (between-steps poll) | **NO in-repo analog** — see "No Analog Found" | n/a (spec in this doc) |

---

## Pattern Assignments

### `src/shared/ipc.ts` (MODIFIED — contract, ADDITIVE ONLY)

**Analog:** itself — the existing `pipeline:start`/`pipeline:stop` declarations are the EXACT template for the new `pipeline:pause` channel + `Api` method. **Do NOT modify any existing channel/type/method** (the file's own header `:1-3` declares it the locked single source of truth).

**Three coordinated edits, each mirroring an existing line:**

1. **New channel — add INSIDE the same `as const` object (`ipc.ts:4-15`), keeping colon-namespaced naming:**
   ```typescript
   export const IpcChannels = {
     // ...existing...
     pipelineStop: 'pipeline:stop',          // ← existing template
     pipelinePause: 'pipeline:pause',        // ← ADD (mirror the pipelineStop line)
     // ...existing queue:* ...
   } as const
   ```
   The `as const` keeps literal-type narrowing — never break it.

2. **New `Api` method — add to the `Api` interface (`ipc.ts:99-110`), mirroring `stopPipeline` (`:102`) exactly:**
   ```typescript
   stopPipeline: () => Promise<PipelineStopResult>   // ← existing template (ipc.ts:102)
   pausePipeline: () => Promise<PipelineStopResult>  // ← ADD; reuse PipelineStopResult ({ ok, error? })
   ```
   Reuse the existing `PipelineStopResult` shape (`ipc.ts:34-37`) — pause returns the same `{ ok; error? }` contract; no new result type needed. (If a restart channel is added, mirror `startPipeline: (opts) => Promise<PipelineStartResult>` `:101` and reuse `PipelineStartOpts`/`PipelineStartResult`.)

3. **`PipelineStatus` union — extend ADDITIVELY (`ipc.ts:82`):**
   ```typescript
   // BEFORE (ipc.ts:82):
   export type PipelineStatus = 'idle' | 'running' | 'waiting' | 'done' | 'error'
   // AFTER (additive — no removals; order is cosmetic):
   export type PipelineStatus =
     'idle' | 'running' | 'waiting' | 'stopping' | 'paused' | 'done' | 'error'
   ```
   This widening propagates automatically through `PipelineState` (`:84-93`), the preload `Api`, and `index.d.ts` (no dts edit — Phase 3/4 precedent).

**Gotcha — exhaustiveness:** `StatusBar.tsx` uses `Record<PipelineStatus, string>` lookup maps (`STATUS_GLYPHS` `:6-12`, `STATUS_LABELS` `:14-20`). Adding union members makes those Records a **compile error** until you add the `stopping`/`paused` keys (`npm run typecheck:web` will catch it). That is the desired drift guard — add the keys in the same change (see StatusBar section).

---

### `src/shared/ipc.test.ts` (MODIFIED — extend)

**Analog:** itself — channel-name tests (`:21-27`) and `expectTypeOf` Api-signature tests (`:63-71`).

**Conventions to copy verbatim:**
- **Channel-name test per new channel:** `it('exposes stable pipeline:pause channel', () => { expect(IpcChannels.pipelinePause).toBe('pipeline:pause') })` — mirror `:25-27`.
- **`expectTypeOf` Api-signature test per new method:** `expectTypeOf<Api['pausePipeline']>().toEqualTypeOf<() => Promise<PipelineStopResult>>()` — mirror the `stopPipeline` assertion `:69-71`.
- `PipelineStopResult` is already imported (`ipc.test.ts:8`) — no new import needed for pause. (Add `QueueState`-style imports only if you assert restart/`PipelineStartResult` paths.)
- Import line is already `import { describe, it, expect, expectTypeOf } from 'vitest'` (`:2`) — unchanged.

---

### `src/shared/stdout-parser.ts` (MODIFIED — add the `paused` marker)

**Analog:** itself — the `ParseEvent` union (`:2-12`), the module-scope `RE_*` consts (`:17-25`), and the **strictly-ordered** `parseLine` matcher chain (`:27-59`). The new marker copies this shape exactly.

**Three coordinated edits:**

1. **Extend the `ParseEvent` union (`:2-12`)** — add a plain-object member with a numeric `step` (mirror `committed`/`noChanges` which already carry `step: number`, `:7-8`):
   ```typescript
   | { kind: 'paused'; step: number }   // ← ADD
   ```

2. **Add a module-scope `RE_PAUSED` const (beside the others, `:17-25`):**
   ```typescript
   const RE_PAUSED = /^\s*Paused by request before step (\d+)\./
   ```
   Use `^\s*` leading-whitespace tolerance — every existing marker that can be indented does (`RE_MODEL`/`RE_SHELL`/`RE_COMMITTED`/`RE_NOCHANGE`, `:19-23`). The run.ps1 pause line is printed un-indented (`Write-Host "Paused by request before step $i..."`), but `^\s*` is the house style and harmless.

3. **THE ORDERING GOTCHA (the single most important fact for this file):** `RE_STOPPING = /Stopping\.$/` is **unanchored** and checked **LAST** specifically so it can't shadow other markers (`:25`, `:55-57`; the comment at `:55` documents this). Insert the `RE_PAUSED` check **anywhere BEFORE the final `RE_STOPPING` test**, e.g. right after the `RE_COMPLETE` block and before the `RE_STOPPING` block:
   ```typescript
   if (RE_COMPLETE.test(line))
     return { kind: 'complete' }

   if ((m = line.match(RE_PAUSED)))           // ← ADD, BEFORE RE_STOPPING
     return { kind: 'paused', step: Number(m[1]) }

   // RE_STOPPING checked last — unanchored substring match must not shadow others
   if (RE_STOPPING.test(line))
     return { kind: 'stopping' }
   ```
   **Non-collision is structural, not accidental:** the pause line ends in `... Resume with: -StartAt N` (it does NOT end in `Stopping.`), and `RE_STOPPING` is anchored to `Stopping\.$` (end-of-line). So the two cannot collide. Add an explicit parser test proving it (see test section). Use the `let m: RegExpMatchArray | null` capture idiom already declared at `:29`.

---

### `src/shared/stdout-parser.test.ts` (MODIFIED — extend)

**Analog:** itself — the marker tests (`:43-46`) and the explicit RE_COMPLETE-wins-over-RE_STOPPING non-collision test (`:72-75`).

**Conventions to copy verbatim:**
- **Marker happy-path test** (mirror `:43-46`):
  ```typescript
  it('parses paused marker', () => {
    expect(parseLine('Paused by request before step 5. Resume with: -StartAt 5'))
      .toEqual({ kind: 'paused', step: 5 })
  })
  ```
- **Explicit non-collision test** (mirror the deliberate `:72-75` "does NOT parse stopping when..." test): assert the pause line does NOT return `{ kind: 'stopping' }`, and that a real `Stopping.` line still does:
  ```typescript
  it('does NOT match RE_STOPPING (pause line ends in a resume hint, not Stopping.)', () => {
    expect(parseLine('Paused by request before step 3. Resume with: -StartAt 3').kind).toBe('paused')
    expect(parseLine('Shell step 2 failed. Stopping.')).toEqual({ kind: 'stopping' }) // unchanged
  })
  ```
- Import line is already `import { parseLine } from './stdout-parser'` (`:3`) — unchanged. Add an ANSI-wrapped variant only if you want parity with `:77-82`.

---

### `src/shared/pipeline-state.ts` (MODIFIED — add `paused` case + guard the exit case)

**Analog:** itself — `case 'complete'` (`:54-55`), `case 'stopping'` (`:57-58`), and the `case 'exit'` terminal-state guard (`:60-64`). The `paused` case is structurally a sibling of `complete`/`stopping`.

**Two coordinated edits inside `reducePipeline` (signature `(s, e, now)` — keep it; `:16`):**

1. **Add the `paused` case** (mirror `case 'stopping'` `:57-58`, but set `'paused'` and capture the step into `current`):
   ```typescript
   case 'paused':
     return { ...s, status: 'paused', current: e.step, resumeAt: null }
   ```
   (`e.step` is the `step` field from the new `ParseEvent`. Returning a NEW object is correct here — status genuinely changes. `now` is unused in this branch, exactly like `complete`/`stopping`/`step`-no-wait branches; keep the param for signature parity.)

2. **Guard the `exit` case so a clean exit AFTER pause stays `paused`** — extend the existing terminal-state short-circuit (`:60-61`). run.ps1's `break` makes it print `Pipeline complete.` then exit 0; without the guard, `exit{code:0}` would flip `paused → done`:
   ```typescript
   // BEFORE (pipeline-state.ts:60-61):
   case 'exit':
     if (s.status === 'done' || s.status === 'error') return { ...s, exitCode: e.code }
   // AFTER (add 'paused' to the already-terminal set):
   case 'exit':
     if (s.status === 'done' || s.status === 'error' || s.status === 'paused')
       return { ...s, exitCode: e.code }
   ```
   This mirrors the EXACT guard pattern already there ("already-terminal states only record the exit code, never downgrade"). Note: `complete` will ALSO arrive before `exit` (run.ps1 prints `Pipeline complete.` after the break). The `complete` case (`:54`) currently sets `done`. **Decide one of:** (a) also guard `complete` to preserve `paused` (`if (s.status === 'paused') return s` at the top of `case 'complete'`), or (b) accept that `complete` flips to `done` and rely on the parser emitting `paused` only — verify the real ordering with a unit test. The `paused` line is printed by run.ps1 BEFORE the loop `break`, so `paused` arrives first, then `complete`, then `exit`. **Recommendation:** guard both `complete` and `exit` against `paused` for correctness; cover with the test below.

**`stopping` status (user-stop UX):** RESEARCH recommends a `stopping` status so an explicit user-Stop isn't shown as red `error`. This is **NOT a parser event** — there is no run.ps1 line for it. It is an **intent** status. The cleanest in-pattern way: set it optimistically in the renderer (`App.tsx handleStop`, see below) for immediate feedback, then let the real `pipeline:exit` resolve it. If you want it authoritative in main, the reducer has no event to hang it on — so it would require a new non-parser ParseEvent or a tracker method, which is heavier. **Recommendation (matches existing patterns with least surface):** treat `stopping` as renderer-local optimistic state on the Stop click; on `pipeline:exit` after a user stop, settle to `idle` (App.tsx already does `setStatus('idle')` on exit, `:25`). Keep `stopping` in the `PipelineStatus` union so StatusBar can render the pill if/when main ever sets it. Flag for planner: this is the one place where the "main owns all state" rule has a pragmatic seam (the stop *intent* is only known renderer-side at click time).

---

### `src/shared/pipeline-state.test.ts` (MODIFIED — extend)

**Analog:** itself — `case 'stopping'` test (`:80-84`), `case 'complete'` test (`:74-78`), and the "exit from already-done only records, keeps status" test (`:98-103`) — the EXACT template for the exit-after-pause guard.

**Conventions to copy verbatim** (deterministic clock `const t = 1_000_000`, `:6`; `reducePipeline(state, event, t)`):
- **`paused` case:**
  ```typescript
  it('paused → paused, records step, clears resumeAt', () => {
    const s = reducePipeline(running, { kind: 'paused', step: 5 }, t)
    expect(s.status).toBe('paused')
    expect(s.current).toBe(5)
    expect(s.resumeAt).toBeNull()
  })
  ```
- **exit-after-pause keeps paused** (mirror `:98-103` exactly, swapping `done`→`paused`):
  ```typescript
  it('exit 0 after pause keeps paused, only records exitCode', () => {
    const paused: PipelineState = { ...running, status: 'paused', resumeAt: null }
    const s = reducePipeline(paused, { kind: 'exit', code: 0 }, t)
    expect(s.status).toBe('paused')
    expect(s.exitCode).toBe(0)
  })
  ```
- If you also guard `complete`: add `it('complete after pause keeps paused', ...)`.
- Reuse the `running` fixture (`:9-15`); no new imports — `reducePipeline`/`initialState`/`PipelineState` already imported (`:3-4`).

---

### `src/shared/queue-state.ts` (MODIFIED — OPTIONAL `paused` handling)

**Analog:** itself — `case 'stopping'`→`markRunningError` (`:65`), `case 'exit'` (`:66`), and the `RANK`/`setStatus`/precedence machinery (`:12-36`).

**Signature gotcha (verified):** `reduceQueue(state, event)` — **NO `now` param** (`:47`). Do NOT add one.

**What to do:** A `paused` event means "the current step finished and the pipeline stopped before the NEXT step." The currently-running step (if any) should NOT be marked `error` (it completed) — it will already have received its `committed`/`noChanges` → `done` before pause. So the minimal correct handling is **no per-step change**:
```typescript
// In reduceQueue switch — paused does not change any step's status:
// (the just-finished step is already 'done' via committed/noChanges; unreached stay 'pending')
// → it falls through to `default: return state` (queue-state.ts:70). NO new case strictly needed.
```
**Recommendation:** add an explicit `case 'paused': return state` with a comment (so the intent is documented and a future maintainer doesn't assume it should mark error), OR leave it to `default` and document in the test. Either keeps `reduceQueue` pure and same-reference-on-no-op (the `if (next === this.state) return` dedupe in `queue-store.ts:46` relies on returning the identical `state` reference — `default: return state` already does this). **Do not** call `markRunningError` on pause (that would wrongly redden a completed step).

**No queue-store.ts edit needed** for pause: `QueueStore.onLine` already routes every `ParseEvent` through `reduceQueue` (`:35-38`), so the new `paused` event flows through with zero change. (`exit` after pause also flows through `:41-43` unchanged.)

---

### `src/main/index.ts` (MODIFIED — pause handler, stale-PAUSE clear, real start opts)

**Analog:** itself — the `pipelineStart` handler with inline input validation + `tracker.reset()`/`queueStore.reset()` (`:100-117`), and the one-liner `pipelineStop` handler (`:119`). The `node:fs` write has its own precedent: **`queue-store.ts:1-3,27` already imports `readFileSync` from `'node:fs'` + `join` from `'node:path'` and uses a hardcoded `C:\tmp\autopilot` path** — copy that import + path style for the write side.

**Four coordinated edits inside `app.whenReady().then(...)`:**

1. **Pause handler — new `ipcMain.handle`, placed next to `pipelineStop` (`:119`).** Hardcode the sentinel path in MAIN; NEVER accept a renderer-supplied path (path-traversal — see Security). Mirror `queue-store.ts`'s `node:fs`/`node:path` import idiom:
   ```typescript
   import { writeFileSync, rmSync } from 'node:fs'   // top of file; mirrors queue-store.ts:2
   import { join } from 'node:path'                  // mirrors queue-store.ts:3
   const PAUSE_FILE = join('C:\\tmp\\autopilot', 'PAUSE')  // mirrors queue-store.ts:11 DEFAULT_STEPS_PATH

   ipcMain.handle(IpcChannels.pipelinePause, () => {     // mirror index.ts:119 shape
     try { writeFileSync(PAUSE_FILE, ''); return { ok: true } }
     catch (e) { return { ok: false, error: String(e) } }
   })
   ```
   Return the `{ ok; error? }` shape the existing `pipelineStop` handler implicitly returns via `pm.stop()` (`process-manager.ts:70-88`). Wrap in try/catch exactly like `ProcessManager.start` (`process-manager.ts:65-67`) which returns `{ ok: false, error: String(err) }` on failure — that is the house error-shape idiom.

2. **Stale-PAUSE clear on start (Pitfall 6).** The existing `pipelineStart` handler already does `tracker.reset()`/`queueStore.reset()` (`:114-115`) — add a defensive sentinel delete on the SAME seam so a leftover `PAUSE` from a prior session doesn't insta-pause step 1:
   ```typescript
   // inside the pipelineStart handler, before pm.start (index.ts:114-116):
   try { rmSync(PAUSE_FILE, { force: true }) } catch { /* best-effort */ }
   tracker.reset()
   queueStore.reset()
   return pm.start({ dryRun, startAt, workDir, gitCommit })
   ```
   `{ force: true }` makes a missing file a no-op (no try/catch strictly required, but keep the existing defensive style).

3. **Validation stays as-is — do NOT loosen it.** The `pipelineStart` handler already coerces `startAt` to a finite positive int (`:103-108`) and `workDir` to a non-empty string (`:109-112`). For RESTART, this same handler validates `{ startAt: N }` for free. **Add (RESEARCH §Security):** clamp the upper bound `startAt <= total` if you want defense-in-depth — but `total` lives in `queueStore.get().total`, so this is an optional tightening; the existing lower-bound int check is the verified analog.

4. **Restart (CTRL-04) — reuse, compose in main OR renderer.** No new ProcessManager method. Either:
   - **Renderer-sequenced** (simplest, RESEARCH §CTRL-04): `await window.api.stopPipeline(); await window.api.startPipeline({ startAt: N, workDir, gitCommit })`. Works because `pm.stop()` is race-safe and nulls `pid` (`process-manager.ts:72,84`), and `pm.start` refuses while `pid != null` (`:50`).
   - **Main-composed** (more robust vs renderer reload mid-restart): add an optional `pipeline:restart` handler that does `await pm.stop()` then `pm.start({startAt:N,...})`, mirroring the existing two handlers. If added, declare `pipelineRestart: 'pipeline:restart'` + `restartPipeline: (n: number) => Promise<PipelineStartResult>` in `ipc.ts` (mirror `startPipeline`) and bridge in preload (mirror `startPipeline`). **Recommendation:** main-composed; flag as planner's call (RESEARCH Open Q3).

**No new lifecycle hook.** `app.on('before-quit', () => void pm.stop())` (`:123-125`) stays. (Optionally also `rmSync(PAUSE_FILE,{force:true})` on quit for cleanliness — additive, low value.)

---

### `src/main/process-manager.ts` (RESTART/START/STOP — REUSE AS-IS, no edit)

**Analog:** itself. CTRL-01/02/04 require **zero** changes here — this is the strongest "don't rebuild" signal in the phase.
- **START** → `pm.start(opts)` (`:49-68`): spawn with `buildArgs`, PID capture, `child.on('close')` → `pipeline:exit`. Double-start guard `:50`.
- **STOP** → `pm.stop()` (`:70-88`): `taskkill /PID ${pid} /T /F` (`:73`), race-safe on `not found`/`128` (`:78`).
- **`-StartAt N`** → `buildArgs({ startAt: N })` (`:18`) emits `['-StartAt', String(N)]` as discrete argv items (no shell interpolation). RESTART just passes `startAt`.
- **Tested** in `process-manager.test.ts` (`buildArgs` `:36-78`, `stop` race-safety `:118-185`, double-start `:209-216`). If RESTART adds a main-composed sequence, add an integration-style test there mocking `spawn`+`exec` (same `vi.mock('child_process')` pattern, `:5-8`).

---

### `src/main/index.pause.test.ts` (NEW — pause handler unit test)

**Analog:** `src/main/process-manager.test.ts` — the canonical "mock a node builtin, assert the call" test in this repo (`:5-8` mocks `child_process`; `:124-137` asserts the exact command string). For pause, mock `node:fs` the same way.

**Conventions to copy:**
- `vi.mock('node:fs', () => ({ writeFileSync: vi.fn(), rmSync: vi.fn(), readFileSync: vi.fn() }))` at top, BEFORE imports (Vitest hoists `vi.mock`; comment at `process-manager.test.ts:10` documents this).
- `import { describe, it, expect, vi, beforeEach } from 'vitest'` (`:2`); `beforeEach(() => mockWrite.mockReset())` (`:28-31`).
- Assert the handler **writes to the hardcoded path only** and returns `{ ok: true }`; assert it does NOT use any renderer-passed path (Security). Pattern mirrors `expect(mockExec).toHaveBeenCalledWith(expect.stringContaining('taskkill /PID 4242 /T /F'), ...)` (`:133-136`).
- **Seam note:** the pause handler is currently an inline closure in `index.ts` (hard to import). To make it testable WITHOUT spawning Electron, either (a) extract the pause logic into a tiny pure helper `writePauseSentinel(path)` in `src/main/` and unit-test that (cleanest, mirrors how `buildArgs`/`StreamDecoder` were extracted from `ProcessManager` for testability, `process-manager.ts:15,24`), or (b) test the `node:fs` write via a thin exported function. **Recommendation:** extract `export function writePauseSentinel(): { ok: boolean; error?: string }` (and `clearPauseSentinel()`) into `src/main/pause-control.ts`, call them from the `index.ts` handlers, and unit-test the module — this mirrors the repo's "pure-extractable logic lives in a named, testable module; `index.ts` only wires" discipline (`pipeline-tracker.ts`, `queue-store.ts`, `process-manager.ts` are all this shape). `src/main/**/*.test.ts` is auto-covered by `vitest.config.ts:6`.

---

### `src/preload/index.ts` (MODIFIED — add `pausePipeline`)

**Analog:** itself — `stopPipeline` (`:27`) is the EXACT one-line template (invoke, no args), and the `: Api` annotation on the `api` object (`:21`) is the drift guard that FORCES you to implement every new `Api` method.

**Convention to copy verbatim:**
- Add ONE key to the same `const api: Api = { ... }` object (`:21-49`), mirroring `stopPipeline` (`:27`):
  ```typescript
  stopPipeline: () => ipcRenderer.invoke(IpcChannels.pipelineStop),    // ← existing template
  pausePipeline: () => ipcRenderer.invoke(IpcChannels.pipelinePause),  // ← ADD
  ```
- No new type import needed (`PipelineStopResult` flows through `Api`). If restart is added, mirror `startPipeline` (`:24-25`) and import nothing new (`PipelineStartOpts` already imported `:8`).
- Leave the `sub<T>` helper (`:14-19`) and the `contextBridge.exposeInMainWorld('api', api)` guard (`:51-61`) UNTOUCHED. Pause is invoke-only (no push channel) so `sub<T>` is not involved.

---

### `src/preload/index.d.ts` (NO EDIT NEEDED)

`Api` widening in `ipc.ts` propagates automatically (Phase 3/4 precedent — `03-PATTERNS.md` and `04-PATTERNS.md` both flagged this). Do NOT touch unless the `Api` import line is missing (it isn't). Confirm only.

---

### `src/renderer/src/App.tsx` (MODIFIED — real controls; drop `dryRun:true`)

**Analog:** itself — `handleSpawn` (`:44-53`) and `handleStop` (`:55-63`) are the EXACT templates for the new control handlers; the `useCallback` + `window.api.X().then(...).catch(...)` shape is the house idiom.

**Edits:**

1. **THE required fix (CTRL-01) — replace the Phase-2 spike call (`App.tsx:48`):**
   ```typescript
   // BEFORE (App.tsx:48 — Phase-2 throwaway):
   window.api.startPipeline({ dryRun: true })
   // AFTER (real opts — RESEARCH §CTRL-01, steps.txt header L6-7):
   window.api.startPipeline({ workDir: 'D:\\coding\\claude-session-manager', gitCommit: true })
   ```
   Hardcoding `workDir`/`gitCommit` for v1 is sanctioned (RESEARCH A3; persisted prefs are Phase 7). Drop `dryRun` entirely.

2. **Pause button — new handler mirroring `handleStop` (`:55-63`):**
   ```typescript
   const handlePause = useCallback(() => {
     window.api.pausePipeline()
       .then(({ ok, error }) => { /* optional toast */ })
       .catch((e) => setStatus('pause error: ' + String(e)))
   }, [])
   ```
   Button copy MUST state the semantic (RESEARCH §CTRL-03): "Pause (finishes current step, then stops). Use Stop to kill immediately."

3. **Restart-from-step — new handler (renderer-sequenced, RESEARCH §CTRL-04):**
   ```typescript
   const handleRestart = useCallback(async (n: number) => {
     await window.api.stopPipeline()
     await window.api.startPipeline({ startAt: n, workDir: 'D:\\coding\\claude-session-manager', gitCommit: true })
   }, [])
   ```
   N source = a `QueuePanel` row's `execIndex` (1-based, `QueuePanel.tsx:32` renders it; `ipc.ts:66` types it) or a numeric input clamped `[1, total]`.

4. **Stop button — keep `handleStop` (`:55-63`); optionally set optimistic `stopping` status** for the UX delta (RESEARCH §CTRL-02 Pitfall 2): on click, `setStatus('stopping')`; the existing `onExit` handler (`:23-26`) already resets to `idle` afterward. (App's local `status` is a plain string `:15`, not the typed `PipelineStatus` — the typed status pill lives in `StatusBar`. Keep App's spike string state OR migrate App to read the typed state; minimal path: leave App's string, surface `stopping`/`paused` via the StatusBar pill which reads main's authoritative `PipelineState`.)

5. **Replace the throwaway button row (`:72-80`)** ("Spawn (DryRun)" / "Stop") with a real control bar (Start / Stop / Pause / Restart). Layout is discretion (RESEARCH §Discretion). Use the existing inline-`style` idiom (`:72-80`, `:82-99`) — App uses inline styles, StatusBar/QueuePanel use CSS classes; either is precedented, but the control bar sitting in App should match App's inline style.

**Gotcha:** disable Start when `status ∉ {idle, done, error}` (UI guard, RESEARCH §CTRL-01); the main-side `pid != null` guard (`process-manager.ts:50`) is the belt-and-suspenders correctness layer.

---

### `src/renderer/src/components/StatusBar.tsx` (MODIFIED — render `stopping`/`paused`)

**Analog:** itself — the `Record<PipelineStatus, string>` lookup maps `STATUS_GLYPHS` (`:6-12`) and `STATUS_LABELS` (`:14-20`). Adding union members to `PipelineStatus` makes these Records a **type error until you add the keys** — that is the intended drift guard (`typecheck:web` catches it).

**Edits — add the two new keys to BOTH Records (mirror existing entries):**
```typescript
const STATUS_GLYPHS: Record<PipelineStatus, string> = {
  idle: '○', running: '●', waiting: '●',
  stopping: '◐', paused: '⏸',   // ← ADD (any distinct glyph; ⏸ reads as "paused")
  done: '✓', error: '✕',
}
const STATUS_LABELS: Record<PipelineStatus, string> = {
  idle: 'IDLE', running: 'RUNNING', waiting: 'WAITING',
  stopping: 'STOPPING', paused: 'PAUSED',   // ← ADD
  done: 'DONE', error: 'ERROR',
}
```
- `INITIAL_STATE` (`:22-31`) needs NO change (still seeds `status: 'idle'`).
- The pulse animation is keyed to `status === 'running'` (`:86`) — `paused`/`stopping` correctly won't pulse. No logic change.
- Pill color comes from `className={`sb-pill sb-pill--${status}`}` (`:84`) — see CSS section to add `--stopping`/`--paused` colors (optional; falls back to inherited color if omitted).

---

### `src/renderer/src/components/StatusBar.css` (MODIFIED — OPTIONAL pill colors)

**Analog:** itself — `.sb-pill--idle/running/waiting/done/error` color classes (`:36-40`), each `color: var(--sb-status-X, #hex)`.

**Edit (optional but recommended for distinct PAUSED pill — RESEARCH §Discretion):** add two rules mirroring `:36-40`:
```css
.sb-pill--stopping { color: var(--sb-status-stopping, #d29922); }  /* amber, "stopping" */
.sb-pill--paused   { color: var(--sb-status-paused,   #58a6ff); }  /* blue, distinct from waiting amber */
```
Reuse the existing dark palette / CSS-var-with-fallback idiom (`:36-40`). If omitted, the pill inherits `currentColor` (border + text still render) — so this is non-blocking. File-header comment style `/* src/... */` (`:1`).

---

## Shared Patterns

### Additive single-source-of-truth IPC contract (the proven round-trip)
**Source:** `src/shared/ipc.ts` (consumers: `index.ts:4`, `preload/index.ts:3-12`). The full pause round-trip mirrors the existing `pipeline:stop` path exactly:
```
contract:  pipelinePause: 'pipeline:pause'  +  pausePipeline: () => Promise<PipelineStopResult>   (ipc.ts:7,102 templates)
main:      ipcMain.handle(IpcChannels.pipelinePause, () => { ...writeFileSync(PAUSE_FILE)... })     (mirror index.ts:119)
preload:   pausePipeline: () => ipcRenderer.invoke(IpcChannels.pipelinePause)                       (mirror preload:27)
renderer:  window.api.pausePipeline()                                                               (mirror App.tsx:57)
```
**Apply to:** `pipeline:pause` (and optional `pipeline:restart`). Pause is invoke-only — NO push channel, NO `sub<T>`. Never hardcode a channel string; always `IpcChannels.*`. Do NOT touch any Phase 2/3/4 channel/type.

### `node:fs` in MAIN only, hardcoded `C:\tmp\autopilot` path
**Source:** `src/main/queue-store.ts:2-3,11,27` — `import { readFileSync } from 'node:fs'`, `import { join } from 'node:path'`, `const DEFAULT_STEPS_PATH = join('C:\\tmp\\autopilot', 'steps.txt')`, `readFileSync(this.stepsPath, 'utf8')`. The pause handler is the **write** twin of this **read**.
**Apply to:** the pause sentinel — `writeFileSync(join('C:\\tmp\\autopilot','PAUSE'), '')` and `rmSync(...,{force:true})`, all in MAIN. NEVER let the renderer pass a path (path-traversal — Security). Same `C:\tmp\autopilot` path family as `process-manager.ts:11-12` (`RUN_PS1`/`WORK_DIR`) — the sentinel is a sibling of `run.ps1`, matching run.ps1's own `$dir` (`run.ps1:95`).

### Pure reducer: add cases that MATCH the existing signature, return-new-on-change / same-ref-on-no-op
**Source:** `reducePipeline(s,e,now)` (`pipeline-state.ts:16`, `now` param) vs `reduceQueue(state,event)` (`queue-state.ts:47`, NO `now`). Same-reference-on-no-op is the dedupe contract both stores rely on (`pipeline-tracker.ts:33`, `queue-store.ts:46` → `if (next === this.state) return`).
**Apply to:** new `paused` case — in `reducePipeline` it returns a NEW object (status changes) with `now` in the signature; in `reduceQueue` it returns `state` unchanged (no per-step change) with NO `now`. Guard the terminal cases (`exit`, `complete`) against `paused` exactly like the existing `done`/`error` guard (`pipeline-state.ts:61`).

### Main-owned state + injected `send` sink — store is testable, `index.ts` only wires
**Source:** `pipeline-tracker.ts` / `queue-store.ts` (constructor takes `send`; pure-extractable logic in a named module; `index.ts:27-29` constructs them and feeds them via the `send` fan-out `:12-25`). `buildArgs`/`StreamDecoder` extracted from `ProcessManager` for testability (`process-manager.ts:15,24`).
**Apply to:** extract `writePauseSentinel`/`clearPauseSentinel` into `src/main/pause-control.ts` so the fs write is unit-testable without Electron (then `index.ts` only wires the handler). Mirrors the whole codebase's "logic in a module, `index.ts` wires" discipline.

### Marker parsing: ordered `parseLine`, `RE_STOPPING` stays LAST
**Source:** `stdout-parser.ts:27-59` — anchored markers first, unanchored `RE_STOPPING` (`/Stopping\.$/`) checked LAST so it can't shadow others (`:55` comment).
**Apply to:** insert `RE_PAUSED` BEFORE the final `RE_STOPPING` test. Non-collision is structural (pause line ends in `Resume with: -StartAt N`, not `Stopping.`). Prove it with a parser test (mirror the deliberate non-collision test `:72-75`).

### Status Record exhaustiveness as a drift guard
**Source:** `StatusBar.tsx:6-20` (`Record<PipelineStatus, string>` × 2). Widening the union → compile error until keys added (`typecheck:web`).
**Apply to:** adding `stopping`/`paused` to `PipelineStatus` REQUIRES adding both keys to both Records in the same change. This is the intended safety net — let it fail loud, then fix.

### Co-located node-env tests; mock node builtins; assert exact calls
**Source:** `process-manager.test.ts` (`vi.mock('child_process')` `:5-8`, hoist note `:10`, exact-command assert `:133-136`, `beforeEach` reset `:28-31`) and `pipeline-state.test.ts` (deterministic `const t` `:6`, `.toBe(running)` same-ref assert `:57-60`).
**Apply to:** the new pause-handler test mocks `node:fs`; reducer/parser tests extend the existing `src/shared/*.test.ts` files. All auto-covered by `vitest.config.ts:6` (`src/shared/**` + `src/main/**`, env `node`). Run: `npm test`; type gate `npm run typecheck`.

### Security posture locked — do not touch
**Source:** `index.ts:44-49` (`sandbox:true`, `contextIsolation:true`, `nodeIntegration:false`) + `preload:51-61` guard.
**Apply to:** renderer gets ONLY typed `window.api`; all fs/spawn/kill stay in main; pause path is hardcoded in main, never renderer-supplied; `taskkill` PID is the main-captured `child.pid` (`process-manager.ts:57,73`). No new powerful surface.

---

## Anti-patterns / do NOT do

1. **Do NOT rebuild spawn/kill/buildArgs/start/stop IPC.** Phase 2 shipped them; START/STOP/RESTART are pure wiring (RESEARCH Pitfall 1). The ONLY new IPC is `pipeline:pause` (+ optional `pipeline:restart`).
2. **Do NOT add `now` to `reduceQueue`.** It is `(state, event)` (`queue-state.ts:47`). Only `reducePipeline` takes `now`. Adding it breaks the call site `queue-store.ts:38`.
3. **Do NOT let the new pause line match `RE_STOPPING`.** Keep `RE_STOPPING` last; insert `RE_PAUSED` before it; test non-collision (`stdout-parser.test.ts:72-75` template).
4. **Do NOT mark the just-finished step as `error` on pause** in `reduceQueue`. Pause = clean stop after a DONE step. Use `default: return state` / explicit `case 'paused': return state`; never `markRunningError`.
5. **Do NOT accept a renderer-supplied pause-file path.** Hardcode `C:\tmp\autopilot\PAUSE` in main (path-traversal). RESEARCH §Security.
6. **Do NOT leave a stale PAUSE sentinel.** run.ps1 `Remove-Item`s it when honored; ALSO `rmSync(PAUSE_FILE,{force:true})` in the `pipeline:start` handler (Pitfall 6).
7. **Do NOT flip `paused → done` on the trailing clean exit.** Guard `case 'exit'` (and consider `case 'complete'`) against `paused`, mirroring the existing `done`/`error` guard (`pipeline-state.ts:61`).
8. **Do NOT add a jsdom/web vitest env** for a control-bar DOM test. `vitest.config.ts` is single-project `environment:'node'`. Push logic to pure `src/shared` units + the mocked-`node:fs` main test; verify the UI MANUALLY (RESEARCH Pitfall 7; Phase 3/4 precedent).
9. **Do NOT modify run.ps1 beyond the 3-line additive check.** It must stay a no-op when the sentinel is absent (PROJECT "no new pipeline format"; RESEARCH A2). No new `param`, no behavior change to existing flows.

---

## run.ps1 edit — exact placement (NO in-repo analog; spec is authoritative)

**File:** `C:\tmp\autopilot\run.ps1` (the controlled artifact — NOT app source; no codebase analog exists, so this spec stands in for one). Verified structure:
- `param(... [int]$StartAt = 1 ...)` at **L22-29** (the resume knob, already exists — `-StartAt N` is RESTART/resume).
- `$dir = "C:\tmp\autopilot"` at **L95** (the sentinel's directory — use `Join-Path $dir "PAUSE"` so both sides agree on the path).
- Step filter (blank/`#` skipped, 1-based) at **L130-132**; `Loaded N step(s)...` at **L136**.
- **`for ($i = $StartAt; $i -le $steps.Count; $i++) {` at L175**; loop body opens at **L176** with `$task = $steps[$i - 1].Trim()`.
- Blocking `cmd /c "claude -p ... < promptFile"` at **L253** (proof mid-step pause is impossible — single synchronous call; the only safe yield is the loop top).
- Loop closes at **L298**; `Write-Host "Pipeline complete."` at **L301**.

**The 3-line additive change — insert at the TOP of the for-body (immediately after L175 `for(...) {`, before L176 `$task = ...`):**
```powershell
    if (Test-Path (Join-Path $dir "PAUSE")) {
        Write-Host "Paused by request before step $i. Resume with: -StartAt $i" -ForegroundColor Yellow
        Remove-Item (Join-Path $dir "PAUSE") -ErrorAction SilentlyContinue
        break
    }
```
**Why this is the exact analog-by-spec:**
- **Backward-compatible / no-op without sentinel:** when no `PAUSE` file exists, `Test-Path` is `$false` and behavior is byte-identical to today (satisfies "no new pipeline format", PROJECT/RESEARCH A2). No new `param`.
- **Safe yield point:** between steps, AFTER the prior step's `claude` call (L253) returned and (with `-GitCommit`) was committed (L286-297). The just-finished step is `done`; the next is not started.
- **`break` → clean exit:** falls through to L300-301 `Pipeline complete.` then exit 0. The reducer must keep `paused` over this trailing `complete`/`exit` (see `pipeline-state.ts` edits + tests).
- **Output line is the parser contract:** `Paused by request before step $i.` is matched by the new `RE_PAUSED = /^\s*Paused by request before step (\d+)\./`. The `$i` it prints is the step that WOULD have run — i.e. the `-StartAt N` to resume from, unifying CTRL-03 ↔ CTRL-04.
- **`Remove-Item ... -ErrorAction SilentlyContinue`** mirrors run.ps1's existing `Remove-Item $promptFile -ErrorAction SilentlyContinue` idiom (L255) — same defensive deletion style already in the file.

**Cannot be unit-tested here** (no live run.ps1 execution in this headless env). Validation = (a) the PURE parser test for the `Paused by request before step N` line, (b) the reducer test for `paused` + exit-after-pause, and (c) a MANUAL integration check on a live Windows desktop (RESEARCH Validation Architecture). Mark live behavior DEFERRED honestly if no live run is possible.

---

## No Analog Found

| Unit | Role | Data Flow | Reason / Handling |
|------|------|-----------|-------------------|
| `C:\tmp\autopilot\run.ps1` between-steps pause check | controlled script | event-driven (poll) | run.ps1 is the controlled artifact, not app code — no codebase analog. Spec above is authoritative; placement verified (insert after L175, before L176). Backward-compatible no-op. Its OUTPUT line is the only thing app code couples to (via `RE_PAUSED`). |
| `stopping` **intent** status (user-Stop ≠ crash) | shared type + renderer state | — | There is NO run.ps1 line / ParseEvent for "user stopped" — it's known only renderer-side at click time. No reducer event to hang it on (every reducer case is parser/exit-driven). Handle as renderer-optimistic state on Stop click (mirror `App.tsx:56` `setStatus('stopping…')`), settling to `idle` on the real `pipeline:exit` (`App.tsx:25`). Keep `stopping` in `PipelineStatus` so StatusBar can render it. The one pragmatic seam in "main owns all state" — flag for planner (RESEARCH Open Q2). |
| Numeric "restart from step N" input/affordance | renderer UI | — | No numeric-input precedent in the repo (App/StatusBar/QueuePanel are display-only or fixed buttons). N source IS precedented: `QueuePanel.tsx:32` already renders `execIndex` per row. Layout/affordance is discretion (RESEARCH §Discretion, Open Q implied). Validate N ∈ [1, total] in the START handler (existing int validation `index.ts:103-108` is the template; add upper-bound clamp vs `queueStore.get().total`). |
| Pure `pause-control.ts` fs-write module (recommended extraction) | main utility | file-I/O (write) | No standalone fs-write module exists (`queue-store.ts` does fs-READ but as a class method). Extracting `writePauseSentinel()`/`clearPauseSentinel()` follows the repo's "logic in a named testable module, index.ts wires" pattern (`buildArgs`/`StreamDecoder` extraction precedent, `process-manager.ts:15,24`). Makes the `node:fs` write unit-testable without Electron. |
| Control-bar DOM/component test | test | — | No web/jsdom vitest env (`vitest.config.ts` single `node` project). A `.tsx` render test FAILS under node. Push all logic to pure `src/shared` units + the mocked-`node:fs` main test; verify the control bar MANUALLY (Phase 3/4 precedent; RESEARCH Pitfall 7). Do NOT add jsdom + deps. |

---

## Metadata

**Analog search scope:** entire `src/` tree (`shared/`, `main/`, `preload/`, `renderer/`), `vitest.config.ts` (via Phase 3/4 PATTERNS citations), `C:\tmp\autopilot\run.ps1` (param L22-29, `$dir` L95, step filter L130-136, for-loop L175-298, blocking claude L253, complete L300-301), `C:\tmp\autopilot\steps.txt` (header invocation, via RESEARCH), Phase 3 `03-PATTERNS.md` + Phase 4 `04-PATTERNS.md` (format + reducer/parser/IPC conventions).
**Files read & verified this session:** `ipc.ts`, `ipc.test.ts`, `pipeline-state.ts`, `pipeline-state.test.ts`, `stdout-parser.ts`, `stdout-parser.test.ts`, `queue-state.ts`, `index.ts`, `process-manager.ts`, `process-manager.test.ts`, `pipeline-tracker.ts`, `pipeline-tracker.test.ts`, `queue-store.ts`, `preload/index.ts`, `App.tsx`, `StatusBar.tsx`, `StatusBar.css`, `QueuePanel.tsx`, `run.ps1` (5 ranges), `03-PATTERNS.md`, `04-PATTERNS.md`, `05-RESEARCH.md`.
**Key facts verified:** `pipeline:start`/`pipeline:stop` channel+handler+preload+Api round-trip (`ipc.ts:6-7,102`, `index.ts:100-119`, `preload:24-27`); `PipelineStatus` union `ipc.ts:82`; reducer signatures DIVERGE — `reducePipeline(s,e,now)` `pipeline-state.ts:16` vs `reduceQueue(state,event)` `queue-state.ts:47`; `RE_STOPPING` checked LAST `stdout-parser.ts:55-57`; `node:fs`/`node:path` read precedent + hardcoded `C:\tmp\autopilot` `queue-store.ts:2-3,11,27`; `taskkill /T /F` `process-manager.ts:73`; `buildArgs` `-StartAt` discrete argv `process-manager.ts:18` + test `process-manager.test.ts:53-58`; double-start guard `process-manager.ts:50`; same-ref dedupe `pipeline-tracker.ts:33`/`queue-store.ts:46`; status Records `StatusBar.tsx:6-20`; `execIndex` per QueuePanel row `QueuePanel.tsx:32`; Phase-2 spike `startPipeline({dryRun:true})` `App.tsx:48`; run.ps1 for-body insert point L175-176, complete L301.
**Pattern extraction date:** 2026-06-22
