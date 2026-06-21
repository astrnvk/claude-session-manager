# Phase 3: StdoutParser + PipelineState + StatusBar - Pattern Map

**Mapped:** 2026-06-21
**Files analyzed:** 7 new + 3 modified
**Analogs found:** 6 / 7 have an in-repo analog; the renderer **component test** (if written) has NO precedent and gets a recommendation below.

This app is tiny and every kind of file already exists exactly once. The conventions below are concrete because there is one of each — cite these, do not invent layouts. Phase 2 already established the pure-`src/shared`-module + injected-`send`-sink + `sub<T>` preload pattern; Phase 3 extends those same seams, it does not introduce new ones (except: the first renderer-rendered component, the first `state:get` invoke, and the first cross-tier `state` payload).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog (real path) | Match Quality |
|-------------------|------|-----------|----------------------------|---------------|
| `src/shared/parse-pipeline.ts` (NEW) | utility (pure) | transform (line → typed event) | `src/shared/line-buffer.ts` | exact (pure, node-env, no electron import) |
| `src/shared/parse-pipeline.test.ts` (NEW) | test | — | `src/shared/line-buffer.test.ts` | exact |
| `src/shared/pipeline-state.ts` (NEW) | utility (pure reducer) + contract types | transform / event-driven `(state, event) => state` | `src/shared/line-buffer.ts` (pure fn shape) + `src/shared/ipc.ts` (type style) | role-match |
| `src/shared/pipeline-state.test.ts` (NEW) | test | — | `src/shared/line-buffer.test.ts` | exact |
| `src/shared/ipc.ts` (MODIFIED — extend) | config / contract | request-response (invoke) + event-driven (send) | itself — existing channels + `Api` | exact (extend in place) |
| `src/shared/ipc.test.ts` (MODIFIED — extend) | test | — | itself | exact |
| `src/main/index.ts` (MODIFIED — state owner + handlers) | main entry / IPC handlers + state owner | request-response (`state:get`) + event-driven (`state:changed`) | itself — existing `ipcMain.handle` + `pm` wiring | exact |
| `src/preload/index.ts` (MODIFIED — bridge) | preload bridge | request-response + event subscription | itself — existing `sub<T>` + `api` | exact |
| `src/preload/index.d.ts` | dts | — | itself — pulls `Api` from shared | **no edit needed** (Api widening propagates) |
| `src/renderer/src/components/StatusBar.tsx` (NEW) | React component | event-driven (subscribe) + request-response (pull on mount) | `src/renderer/src/App.tsx` (subscribe pattern) + `src/renderer/src/components/Versions.tsx` (component shape) | role-match |
| `src/renderer/src/assets/main.css` (MODIFIED — add classes) | styles | — | itself (existing `.versions` etc.) | exact |

---

## Pattern Assignments

### `src/shared/parse-pipeline.ts` (NEW — pure utility, transform)

**Analog:** `src/shared/line-buffer.ts` (a pure, electron-free, node-env-tested module in the SAME folder — the exact template).

**Conventions to copy (verbatim from `line-buffer.ts`):**
- **File-header path comment** line 1: `// src/shared/parse-pipeline.ts` (every `src/` file opens with its own path — `ipc.ts:1`, `line-buffer.ts:1`, `process-manager.ts:1`).
- **Named exports only**, no default. `export function parseLine(...)` / `export interface ParsedEvent` — mirrors `export function splitLines` (`line-buffer.ts:3`).
- **Pure functions, no top-level electron/node-runtime import.** `line-buffer.ts` imports nothing. The parser may stay import-free too; if it needs types, import them with `import { type ... } from './ipc'` (relative, same folder).
- **Return plain objects** (`{ lines, carry }` in `line-buffer.ts:6`) — keep ParsedEvent a discriminated union of plain serializable shapes so it crosses IPC unchanged.

**Grammar source of truth:** CONTEXT.md "run.ps1 stdout markers" table (lines 44-58). CRITICAL gotcha already flagged there: several markers have LEADING whitespace — match with `^\s*`; PowerShell strips ANSI so markers arrive as plain text; consume **complete lines** (`pipelineLine`), not raw chunks.

**No analog for the regex internals** — the marker grammar is new. The repo gives the *shape* (pure named fn, plain-object return, `// src/...` header); CONTEXT gives the *grammar*.

---

### `src/shared/pipeline-state.ts` (NEW — pure reducer + state types)

**Analog:** `src/shared/line-buffer.ts` for the pure-function shape; `src/shared/ipc.ts` for the type-declaration style.

**Conventions to copy:**
- **Reducer as a pure named fn:** `export function reduce(state: PipelineState, event: ParsedEvent): PipelineState` — same purity discipline as `splitLines(text, carry)`. No mutation; return a new state object (matches `line-buffer.ts` returning `{ lines, carry }`).
- **Type style from `ipc.ts`:** object shapes are `export interface` (like `PipelineStdoutPayload`, `ipc.ts:37`); string unions are `export type` (like `export type StreamKind = 'stdout' | 'stderr'`, `ipc.ts:35`). So: `export interface PipelineState { ... }` and `export type PipelineStatus = 'idle' | 'running' | 'waiting' | 'done' | 'error'`.
- **File-header comment** `// src/shared/pipeline-state.ts`.
- **Absolute-timestamp discipline (CONTEXT line 73-75):** store `resumeAt` as epoch ms inside `PipelineState` — the reducer captures `now + waitMin*60_000` at parse time. The reducer must be deterministic for tests; pass `now` in (e.g. via the event payload or a param) rather than calling `Date.now()` inside the reducer, so `pipeline-state.test.ts` can assert exact values. (No analog for this — it's the MONITOR-05 drift-free requirement.)

**Where state types live:** put `PipelineState` / `PipelineStatus` in this file (or in `ipc.ts` if they cross IPC as a payload — they DO, see `state:get` / `state:changed`). Recommended: define them HERE and re-export/import from `ipc.ts` so the contract stays single-source. Either is defensible; keep one home and import it, mirroring how `process-manager.ts` imports `StreamKind` from `ipc.ts` (`process-manager.ts:4`).

---

### `src/shared/parse-pipeline.test.ts` + `src/shared/pipeline-state.test.ts` (NEW — tests)

**Analog:** `src/shared/line-buffer.test.ts` (exact template — a pure-fn unit test in the covered folder).

**Conventions to copy (verbatim):**
- Line 1 path-comment header (`line-buffer.test.ts:1`).
- Import line **exactly:** `import { describe, it, expect } from 'vitest'` (`line-buffer.test.ts:2`). Add `expectTypeOf` only if asserting types.
- `describe('<unit>', () => { it('<behavior>', () => { ... }) })` structure with `expect(...).toEqual(...)` (`line-buffer.test.ts:5-9`).
- **Co-located**, next to the source — never a `tests/` folder (sole precedent is co-location).

**CRITICAL — these placements RUN automatically.** `vitest.config.ts:6` include = `['src/shared/**/*.test.ts', 'src/main/**/*.test.ts']` and `environment: 'node'` (`vitest.config.ts:7`). Both new tests are under `src/shared/**` → covered, **no config edit needed**. (Note: the include was already widened in Phase 2 to cover `src/main/**` too — confirmed in the live config, line 6 — so a `src/main` test would also run if needed. But the parser+reducer belong in `src/shared` and require no Electron, so keep them there.)

**Run command actually used:** `npm test` → `"vitest run"` (`package.json:22`). Type gates: `npm run typecheck` runs both `typecheck:node` (tsconfig.node.json) and `typecheck:web` (tsconfig.web.json) (`package.json:11-13`).

---

### `src/shared/ipc.ts` (MODIFIED — contract, extend in place)

**Analog:** itself. Extend, never replace. This is the locked single-source-of-truth (`ipc.ts:1-3` comment says so).

**Existing shape to preserve (`ipc.ts:4-11`):**
```typescript
export const IpcChannels = {
  ping: 'ping',
  pipelineStart: 'pipeline:start',
  // ...
  pipelineExit: 'pipeline:exit',
} as const
```

**Conventions to copy:**
- Add new channels INSIDE the same `as const` object (keeps literal-type narrowing). Add `pipelineStateGet: 'pipeline:state:get'` (invoke) and `pipelineStateChanged: 'pipeline:state:changed'` (event). Follow the existing `'pipeline:*'` colon-namespaced naming (`ipc.ts:7-10`).
- New payload shapes are `export interface` (mirror `PipelineStdoutPayload`, `ipc.ts:37-40`). The state payload is just `PipelineState` (import or define alongside).
- **Extend the `Api` interface (`ipc.ts:55-62`)** with two methods, matching existing signature idioms:
  - invoke: `getPipelineState: () => Promise<PipelineState>` (mirrors `stopPipeline: () => Promise<PipelineStopResult>`, `ipc.ts:58`).
  - subscribe: `onStateChanged: (cb: (s: PipelineState) => void) => () => void` (mirrors `onLine`/`onExit` unsubscribe-returning shape, `ipc.ts:60-61`).
- Keep the section-divider comment style (`ipc.ts:13-15`, `51-53`); add a "Phase 3 — pipeline state" block.

**Invoke vs send grouping:** `getPipelineState` → `ipcMain.handle` + `ipcRenderer.invoke` (the proven `ping`/`pipelineStop` path). `state:changed` → `webContents.send` (main→renderer) + `sub<T>` in preload (the proven `onStdout`/`onLine`/`onExit` path). Both halves already have a precedent in this file — no new IPC mechanism.

---

### `src/shared/ipc.test.ts` (MODIFIED — extend)

**Analog:** itself.

**Conventions to copy:**
- Import line `import { describe, it, expect, expectTypeOf } from 'vitest'` (`ipc.test.ts:2`).
- **Channel-name test** per new channel: `expect(IpcChannels.pipelineStateGet).toBe('pipeline:state:get')` (mirror `ipc.test.ts:14-38`).
- **`expectTypeOf` Api-signature test** per new method: e.g. `expectTypeOf<Api['getPipelineState']>().toEqualTypeOf<() => Promise<PipelineState>>()` and the unsubscribe-fn form for `onStateChanged` (mirror `ipc.test.ts:55-71`).
- Add the new type imports to the existing `import { ... } from './ipc'` block (`ipc.test.ts:3-12`).

---

### `src/main/index.ts` (MODIFIED — state owner + ipcMain handlers + send wiring)

**Analog:** itself — the existing `pm` instantiation + `send` callback + `ipcMain.handle` block.

**Conventions to copy (verbatim seams):**
- **Injected `send` sink (`index.ts:10-12`):** `ProcessManager` is constructed with `(channel, payload) => mainWindow?.webContents.send(channel, payload)`. The state owner reuses this SAME sink — when the reducer produces a new state, emit `IpcChannels.pipelineStateChanged` through it. Do NOT reach into `mainWindow` from a new module; pass the sink in (keeps main the only place that knows the window). Module-local `let mainWindow: BrowserWindow | null = null` (`index.ts:8`) is the established mutable-singleton pattern.
- **`ipcMain.handle` inside `app.whenReady().then(...)` (`index.ts:77-96`):** add `ipcMain.handle(IpcChannels.pipelineStateGet, () => store.getState())` next to the existing `ipcMain.handle(IpcChannels.pipelineStop, ...)` (`index.ts:96`). Use `IpcChannels.*` constants — NEVER string literals (proven by every existing handler).
- **Wiring the parser→reducer into the stream:** Phase 2's `ProcessManager` already DUAL-EMITS `pipelineLine` via the same `send` sink. Per CONTEXT (lines 66-68) the parser runs in MAIN. Recommended seam: have the main-process state owner subscribe to the line stream (or extend the `send` sink to also feed lines into `parseLine` → `reduce` → emit `pipelineStateChanged`). Hold the current `PipelineState` in a module-local `let state` (or a tiny `Store` class mirroring `ProcessManager`'s instance-state style, `process-manager.ts:44-47`).
- **Lifecycle:** if a `Store` class is added, no new lifecycle hook needed (state is in-memory; reset on `pipelineStart`). Reuse `app.on('before-quit', ...)` (`index.ts:100`) only if cleanup is required.

**State survives renderer reload (criterion 4):** state lives in main; `getPipelineState` invoke lets StatusBar pull on mount. No analog for the design, but the *mechanism* (invoke + module-local state) is fully precedented.

---

### `src/preload/index.ts` (MODIFIED — extend `api` bridge)

**Analog:** itself — the `sub<T>` helper (`preload:13-17`) and `const api: Api = { ... }` object (`preload:19-35`).

**Conventions to copy (verbatim):**
- **`const api: Api = { ... }` annotated `: Api`** (`preload:19`) — TypeScript forces preload to implement every new `Api` method (the drift guard). Add new keys to the SAME object.
- **invoke method:** `getPipelineState: () => ipcRenderer.invoke(IpcChannels.pipelineStateGet)` — one-liner mirroring `stopPipeline` (`preload:25`).
- **subscribe method via the existing `sub<T>` helper:** `onStateChanged: (cb) => sub<PipelineState>(IpcChannels.pipelineStateChanged, cb)` — mirrors `onLine`/`onExit` exactly (`preload:30-34`). **Do NOT re-implement listener wiring** — `sub<T>` already strips `IpcRendererEvent` and returns the unsubscribe fn (`preload:13-17`).
- Add `PipelineState` to the type imports from `'../shared/ipc'` (`preload:3-10`).
- Leave the `contextBridge.exposeInMainWorld('api', api)` guard (`preload:37-47`) UNTOUCHED.

---

### `src/preload/index.d.ts` (NO EDIT NEEDED)

`index.d.ts:1-8` declares `interface Window { api: Api }` and imports `Api` from `'../shared/ipc'`. Widening `Api` in `ipc.ts` propagates automatically. **Flag for planner: do not redundantly touch this file** beyond confirming the `Api` import remains.

---

### `src/renderer/src/components/StatusBar.tsx` (NEW — React component)

**Analog:** `src/renderer/src/App.tsx` (the subscribe-on-mount + cleanup pattern) and `src/renderer/src/components/Versions.tsx` (the component-file shape: `export default`).

**Conventions to copy:**
- **Subscribe + cleanup in `useEffect` returning the unsubscribe fn** — copy `App.tsx:17-29` exactly:
```typescript
useEffect(() => {
  const off = window.api.onStateChanged(setState)
  return () => { off() }   // App.tsx returns the unsubscribe fns from cleanup
}, [])
```
- **Pull-on-mount via invoke** (criterion 4) — mirror `App.tsx:32-34`'s `window.api.ping().then(...)`:
```typescript
useEffect(() => {
  window.api.getPipelineState().then(setState).catch(() => {})
}, [])
```
- **Hooks imported from `'react'`** (`App.tsx:1` — `useEffect`, `useState`, etc.); access IPC ONLY via `window.api` (never `ipcRenderer` — security-locked).
- **Return type `React.JSX.Element`** (`App.tsx:10`, `Versions.tsx:1`) — the React-19 idiom this repo uses (no `import React`; `React.JSX.Element` namespace works because `@types/react@^19` is present, `package.json:31`).
- **Component-file convention:** `Versions.tsx` uses `export default`. Renderer components MAY `export default` (App and Versions both do) — this is the ONE place default exports are allowed (main/preload/shared never do). Use `export default function StatusBar(): React.JSX.Element`.
- **Countdown (criterion 3):** local `setInterval` computing `resumeAt - Date.now()` each tick (CONTEXT:73-75). Set it up in a `useEffect` and clear it in cleanup — same setup/teardown discipline as the subscribe effect. Recompute each tick (no accumulator) to avoid drift.
- **Mount it in `App.tsx`** (which `main.tsx:6` renders) — App is the only renderer entry that gets rendered (`main.tsx:8-12` mounts `<App />` in StrictMode). StrictMode double-invokes effects in dev — the unsubscribe-on-cleanup pattern (already in `App.tsx`) handles this correctly; copy it.

**Styling idiom (mixed — pick per CONTEXT, both precedented):**
- `App.tsx` uses **inline `style={{}}` objects** (`App.tsx:64-95`) — camelCase props, numbers for px.
- `Versions.tsx` uses a **`className`** (`Versions.tsx:2`) backed by classes in `main.css`.
- Recommendation: for the status indicator's distinct per-status colors (criterion 2), inline styles keyed off status (like `App.tsx`'s `status` color logic) are the lowest-friction match to App's existing style. If adding reusable classes, put them in `main.css` (next section).

---

### `src/renderer/src/assets/main.css` (MODIFIED — add classes if used)

**Analog:** itself.

**Conventions to copy:**
- CSS-variable theming: existing classes use `var(--ev-c-text-1)`, `var(--color-background-mute)` etc. (`main.css:14-73`) defined in `./base.css` (imported `main.css:1`). Reuse these vars for consistent dark theming.
- Plain class selectors (`.versions`, `main.css:127`); nesting is used (`main.css:149`). `@media` breakpoints exist (`main.css:154+`) — the window is small (420x640, `index.ts:16-17`), keep StatusBar styling compact.
- Append new classes at the end of `main.css`; do not restructure existing rules.

---

## Shared Patterns

### Single-source-of-truth IPC contract
**Source:** `src/shared/ipc.ts` (consumers: `index.ts:4`, `preload.ts:3-10`, `process-manager.ts:4`).
**Apply to:** every new channel/payload. Main handler and preload bridge import names/types from `ipc.ts`; never hardcode a channel string. Proven round-trip to copy:
```
main:    ipcMain.handle(IpcChannels.pipelineStop, () => pm.stop())   (index.ts:96)
preload: stopPipeline: () => ipcRenderer.invoke(IpcChannels.pipelineStop)  (preload:25)
event:   send(IpcChannels.pipelineLine, payload) ↔ sub<T>(IpcChannels.pipelineLine, cb)  (pm:103 / preload:30)
```

### `sub<T>` subscribe helper — reuse, never re-implement
**Source:** `src/preload/index.ts:13-17`.
**Apply to:** `onStateChanged`. It strips `IpcRendererEvent` and returns `() => ipcRenderer.removeListener(...)`. New event subscriptions are one line: `sub<PipelineState>(IpcChannels.pipelineStateChanged, cb)`.

### Injected `send` sink — main owns the window
**Source:** `src/main/index.ts:10-12` (`new ProcessManager((channel, payload) => mainWindow?.webContents.send(channel, payload))`).
**Apply to:** the state owner — emit `pipelineStateChanged` through the SAME sink; never import `mainWindow` into a sub-module.

### Pure module + node-env test, co-located
**Source:** `src/shared/line-buffer.ts` + `src/shared/line-buffer.test.ts`.
**Apply to:** parser and reducer — pure named-export functions, no electron import, test file next to source under `src/shared/**` (auto-covered by `vitest.config.ts:6`, env `node`).

### Named exports + `// src/<path>` header
**Source:** every `src/` file (`ipc.ts:1`, `line-buffer.ts:1`, `process-manager.ts:1`, `preload:1`, `App.tsx` n/a header but `ipc.test.ts:1`).
**Apply to:** all new files — open with `// src/<path>`; named exports for shared/main/preload; `export default` ONLY for renderer components (App/Versions precedent).

### Security posture locked — do not touch
**Source:** `index.ts:29-32` (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`) + `preload:37-47` guard.
**Apply to:** renderer gets ONLY typed `window.api`; no new powerful surface; state payloads are plain serializable data. Do not modify `webPreferences`.

---

## No Analog Found

| Unit | Role | Data Flow | Reason / Handling |
|------|------|-----------|-------------------|
| Renderer **component test** for StatusBar (IF written) | test | — | **No renderer test exists; `vitest.config.ts` has a SINGLE project with `environment: 'node'` (line 7) — there is NO jsdom/web env configured.** A `.tsx` component test rendering DOM would FAIL under `node`. **Safest approach:** (a) prefer NOT to write a DOM-render test for Phase 3 — the testable logic lives in the PURE parser+reducer (`src/shared`), already fully covered under node; test those exhaustively instead. (b) If a component test is truly required, it needs a deliberate config change (add a jsdom environment + `@testing-library/react` + `jsdom` deps + a separate vitest project/`environmentMatchGlobs`), which is a NEW dependency and config surface — call it out as an explicit task and a risk, not an incidental edit. Recommendation: push all logic into pure shared units so StatusBar stays a thin view needing no DOM test. |
| Parser regex grammar | utility internals | transform | No marker-parsing precedent. Handle: CONTEXT.md markers table (lines 44-58) is the spec; `^\s*` for leading-whitespace markers; plain text (ANSI stripped). |
| `state:get` invoke returning live main state | IPC request-response | request-response | Repo invokes are stateless (`ping`, start/stop). Returning held state is new-but-standard: `ipcMain.handle(IpcChannels.pipelineStateGet, () => store.getState())`. |
| Absolute-timestamp countdown | reducer + view | event-driven | MONITOR-05 drift-free requirement; no analog. Store `resumeAt` epoch ms in state (reducer); renderer ticks `setInterval` recomputing `resumeAt - Date.now()`. |

## Metadata

**Analog search scope:** entire `src/` tree, `vitest.config.ts`, `package.json`, Phase 2 `02-PATTERNS.md`, Phase 3 `CONTEXT.md`.
**Files scanned:** all mandatory reads (16 source/config/planning files).
**Key gotchas flagged:** (1) NO web/jsdom vitest env — renderer component tests would fail under `node`; push logic to pure `src/shared` units. (2) `vitest.config.ts` include already covers BOTH `src/shared/**` and `src/main/**` (Phase 2 widened it) — parser+reducer tests in `src/shared` run with zero config edit. (3) `index.d.ts` needs NO edit (Api widening propagates). (4) Reducer must take `now` as input (not call `Date.now()` internally) to stay deterministic for tests. (5) `export default` allowed ONLY for renderer components.
**Pattern extraction date:** 2026-06-21
