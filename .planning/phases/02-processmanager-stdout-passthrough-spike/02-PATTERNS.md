# Phase 2: ProcessManager + Stdout Passthrough Spike - Pattern Map

**Mapped:** 2026-06-21
**Files analyzed:** 4 new/modified units (+1 build-config touch)
**Analogs found:** 4 / 4 (all have a real in-repo analog; one — the line-buffer util — has no role-exact analog and gets a placement recommendation)

This app is tiny and Phase-1-fresh: every file Phase 2 touches already exists except `process-manager.ts`. The conventions to copy are unusually concrete because there is exactly one of each kind of file. Cite these, do not invent new layouts.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog (real path) | Match Quality |
|-------------------|------|-----------|----------------------------|---------------|
| `src/main/process-manager.ts` (NEW) | service / process-owner (main) | streaming (spawn → stdout chunks → emit) | `src/main/index.ts` (main-process logic, app lifecycle) | role-match (same tier; index.ts is the only main-process code) |
| `src/shared/ipc.ts` (MODIFIED — extend) | config / contract | request-response (invoke) + event-driven (send) | itself — the existing `ping` channel + `Api` interface | exact (extend in place) |
| `src/main/index.ts` (MODIFIED — wire handlers) | main entry / IPC handlers | request-response + event-driven | itself — existing `ipcMain.handle(IpcChannels.ping, …)` | exact |
| `src/preload/index.ts` (MODIFIED — extend bridge) | preload bridge | request-response + event subscription | itself — existing `api.ping` contextBridge | exact |
| Encoding/line-buffer util (NEW — see placement note) | utility (pure) | transform (bytes → text → lines) | **no role-exact analog** (no util/ folder exists) | none — placement recommended below |
| Unit test for the above (NEW) | test | — | `src/shared/ipc.test.ts` (the only project test) | exact (Vitest, same imports) |

---

## Pattern Assignments

### `src/main/process-manager.ts` (NEW — service, streaming)

**Analog:** `src/main/index.ts` (it is the ONLY existing main-process module; there is no `services/` or `lib/` folder).

**Decision (resolves RESEARCH "Claude's Discretion"): a separate module beside `index.ts` is the idiomatic choice.** `index.ts` is currently a flat lifecycle/handler file with no class extraction; adding a stateful spawn-owner inline would bloat it. A sibling `src/main/process-manager.ts` matches the existing flat `src/main/` layout (no subfolders) and is reusable in Phase 5/7. There is no competing convention to violate.

**Conventions to copy from `src/main/index.ts`:**

| Convention | From `index.ts` | Apply in `process-manager.ts` |
|-----------|-----------------|-------------------------------|
| Node built-in import style | `import { join } from 'path'` (line 2 — bare specifier, no `node:` prefix) | The RESEARCH examples use `node:child_process` / `node:string_decoder`. **Match the existing repo style: prefer bare `'child_process'` / `'string_decoder'` for consistency with line 2**, OR if you keep `node:` prefixes, do so deliberately (both compile; `@electron-toolkit/tsconfig` allows it). Pick one and be consistent — the existing file uses bare. |
| Shared-contract import | `import { IpcChannels } from '../shared/ipc'` (line 4) | Same relative import `'../shared/ipc'` for `IpcChannels`, `StreamKind`, `StartOpts`, payload types. |
| Module-scope singleton state | `let mainWindow: BrowserWindow \| null = null` (line 7) | The class instance holds `child`/`pid`; `index.ts` shows null-union mutable state is the established pattern (`pid: number \| null = null`). |
| No default export | `index.ts` exports nothing; uses `function createWindow()` | Use a **named** `export class ProcessManager` (named exports are the repo norm — see `ipc.ts` `export const` / `export interface`, preload `import { … }`). No default exports anywhere in `src/`. |

**Wiring point (where it plugs in) — `src/main/index.ts` inside `app.whenReady().then(...)`, right after `ipcMain.handle(IpcChannels.ping, …)` (line 72) and the `mainWindow = createWindow()` (line 74):**
```typescript
// follows the existing ipcMain.handle(IpcChannels.ping, …) line 72 pattern exactly
const pm = new ProcessManager((channel, payload) => mainWindow?.webContents.send(channel, payload))
ipcMain.handle(IpcChannels.pipelineStart, (_e, opts) => pm.start(opts))
ipcMain.handle(IpcChannels.pipelineStop, () => pm.stop())
```
Inject the `send` sink (don't import `mainWindow` into the module) so the class stays pure/testable — this mirrors how `index.ts` keeps `mainWindow` module-local rather than global.

**Best-effort cleanup hook — extend the EXISTING lifecycle block:** `index.ts` already has `app.on('window-all-closed', …)` (line 81). Add `app.on('before-quit', () => { void pm.stop() })` in the same `else`/`whenReady` scope — do not create a new lifecycle file.

**What's genuinely new (no analog in repo):** `child_process.spawn`, `StringDecoder`, `taskkill` via `exec`, the `'data'`/`'close'` event handlers. Nothing in `src/` spawns a process or streams. Follow RESEARCH §Patterns 2–4 verbatim for these — they are the spec. The repo gives you the *shape* (named class, injected sink, `'../shared/ipc'` import); RESEARCH gives you the *internals*.

---

### `src/shared/ipc.ts` (MODIFIED — config/contract, extend in place)

**Analog:** itself. This is the established single-source-of-truth pattern; **extend, never replace**.

**Existing shape to preserve (lines 4-10):**
```typescript
export const IpcChannels = {
  ping: 'ping'
} as const

export interface Api {
  ping: () => Promise<string> // resolves to 'pong'
}
```

**Conventions to copy:**
- Keep the `as const` on `IpcChannels` (line 6) — this is what gives literal channel-name types; new entries (`pipelineStart: 'pipeline:start'`, etc.) go inside the SAME object, `ping` stays first.
- New event payload types are plain `export interface` (matches the `Api` interface style; the repo uses interfaces, not `type` aliases, for object shapes — only use `export type StreamKind = 'stdout' \| 'stderr'` for the union).
- Keep the top-of-file comment convention (lines 1-3 explain "imported by both main and preload"); add a one-line comment marking the new block as the Phase-2 streaming extension.
- The `onStdout`/`onLine`/`onExit` methods on `Api` return `() => void` (an unsubscribe fn) — this is the one genuinely new signature shape; it has no analog (ping is request-response only). Document it inline like the existing `// resolves to 'pong'` comment.

**`webContents.send` vs `ipcMain.handle` distinction (record in the contract via channel grouping):** invoke channels (`pipelineStart`/`pipelineStop`) become `ipcMain.handle` + `ipcRenderer.invoke` (the proven `ping` path). Event channels (`pipelineStdout`/`pipelineLine`/`pipelineExit`) become `webContents.send` (main→renderer, fire-and-forget) + `ipcRenderer.on` (preload). There is NO `webContents.send` precedent in the repo — `ping` is invoke-only — so this is the new-but-Electron-standard half; group the two kinds with comments in `IpcChannels` as RESEARCH Pattern 1 shows.

**What's genuinely new:** the one-way send channels and the unsubscribe-returning `on*` signatures. No analog; follow RESEARCH Pattern 1.

---

### `src/preload/index.ts` (MODIFIED — bridge, extend `api`)

**Analog:** itself (lines 1-7).

**Existing shape (verbatim):**
```typescript
import { contextBridge, ipcRenderer } from 'electron'
import { IpcChannels, type Api } from '../shared/ipc'

const api: Api = {
  ping: () => ipcRenderer.invoke(IpcChannels.ping)
}
```

**Conventions to copy:**
- Keep the `const api: Api = { … }` object literal annotated with `: Api` (line 5) — TypeScript then forces preload to implement every new `Api` method; this is the drift guard. Add `startPipeline`/`stopPipeline`/`onStdout`/`onLine`/`onExit` as new keys in this SAME object.
- Keep `() => ipcRenderer.invoke(IpcChannels.ping)` style for the two new invoke methods (`startPipeline`/`stopPipeline`) — direct one-liners.
- Preserve the existing `if (process.contextIsolated) { contextBridge.exposeInMainWorld('api', api) }` guard (lines 9-19) UNTOUCHED — do not duplicate or move it.
- Add the `type IpcRendererEvent` import to the existing `from 'electron'` line (line 2) for the listener wrapper.

**What's genuinely new:** the `sub<T>(channel, cb)` helper that wraps `ipcRenderer.on`, strips the raw `IpcRendererEvent` before calling the renderer callback, and returns `() => ipcRenderer.removeListener(...)`. No analog (ping needs no listener). Follow RESEARCH Pattern 5 — place the `sub` helper above `const api` in the same file (consistent with the flat single-file preload; do not split into a new preload module).

**Also update `src/preload/index.d.ts`:** it just does `interface Window { api: Api }` (lines 4-8) — it pulls `Api` from `'../shared/ipc'`, so extending `Api` propagates automatically. **No edit needed** beyond confirming it still imports `Api`. Note this so the planner doesn't redundantly touch it.

---

### Encoding / line-buffer utility (NEW — pure utility, transform)

**Analog:** **NONE.** There is no `src/main/util/`, no `src/shared/` helper beyond `ipc.ts`, no existing pure-function module. This is the one unit with no pattern to copy. (Flagging per instructions: the existing pattern is too thin.)

**Recommendation (minimal idiomatic choice):** Do NOT create a new folder. Two viable placements, ranked:

1. **PREFERRED — keep the decoder+line-buffer logic as private methods/closures inside `src/main/process-manager.ts`** (RESEARCH Pattern 3 already writes it as an `attach(stream, kind)` method). It is only consumed by ProcessManager, needs Node's `string_decoder` (a main-tier concern), and avoids inventing a folder. Test it via the ProcessManager test by feeding crafted Buffers to `attach`'s stream.
2. **ALTERNATIVE — if you want the line-splitter unit-tested in isolation without Electron**, extract ONLY the pure string→lines splitter (the `/\r?\n/` carry-over buffer, no `StringDecoder`) into `src/shared/line-buffer.ts`. `src/shared/` is the established home for cross-tier pure code (`ipc.ts` lives there) AND — critically — it is the ONLY folder the current `vitest.config.ts` runs (see test note below). A pure `splitLines(buf: string, carry: string): { lines: string[]; carry: string }` in `src/shared/` is testable today with zero config change. The `StringDecoder` (byte-level, main-only) stays in `process-manager.ts`.

**Convention to copy regardless of placement:** named exports, `export interface`/`export function`, top-of-file `// src/...` path comment (every existing file in `src/` opens with its own path as a comment — `ipc.ts` line 1, preload line 1, `App.tsx` line 1, even `ipc.test.ts` line 1). Match that.

**What's genuinely new:** `StringDecoder('utf8')` streaming decode + BOM strip. No analog; RESEARCH §"Don't Hand-Roll" mandates the built-in.

---

### Unit test for ProcessManager / line-buffer (NEW — test)

**Analog:** `src/shared/ipc.test.ts` (the ONLY test in the project).

**Existing shape (verbatim, lines 1-13):**
```typescript
// src/shared/ipc.test.ts
import { describe, it, expect, expectTypeOf } from 'vitest'
import { IpcChannels, type Api } from './ipc'

describe('IPC contract', () => {
  it('exposes a stable ping channel name', () => {
    expect(IpcChannels.ping).toBe('ping')
  })
  …
})
```

**Conventions to copy:**
- **Framework:** Vitest (`vitest@^3.2.6`, devDep — package.json line 48). Imports `{ describe, it, expect }` from `'vitest'`; add `vi` for mocking `exec` in the taskkill-race test (`expectTypeOf` is available for type assertions too).
- **Run command (the one ACTUALLY used):** `npm test` → `"vitest run"` (package.json line 22). Phase 1 plans + MANUAL-VERIFICATION used the narrower `npx vitest run src/shared`. The locked main/preload tsc gate is separately `npx tsc --noEmit -p tsconfig.node.json` (RESEARCH locked decision).
- **File location — co-located, NOT a `tests/` folder.** The sole precedent is co-located (`ipc.test.ts` sits next to `ipc.ts`). Follow it: `src/shared/line-buffer.test.ts` next to `line-buffer.ts`, or `src/main/process-manager.test.ts` next to its source.
- **Top-of-file path comment** (`// src/shared/ipc.test.ts`, line 1) — match it.

**CRITICAL GAP TO FLAG FOR THE PLANNER — vitest `include` is scoped to `src/shared` only.** `vitest.config.ts` line 6: `include: ['src/shared/**/*.test.ts']`. A test placed at `src/main/process-manager.test.ts` **WILL NOT RUN** under `npm test` / `vitest run` — it is silently excluded. Two idiomatic fixes:
- **(a) Easiest, zero-risk:** put the pure line-buffer test in `src/shared/line-buffer.test.ts` (placement Alternative-2 above) — it runs immediately, no config edit. This is the recommended path: it keeps the spike's unit-testable core in the already-covered folder.
- **(b) If ProcessManager itself must be tested in `src/main`:** widen `vitest.config.ts` `include` to `['src/shared/**/*.test.ts', 'src/main/**/*.test.ts']` (or `'src/**/*.test.ts'`). This is a one-line, low-risk edit but it IS a deliberate change to a Phase-1 artifact — call it out as a task, and verify the main-process test does not import Electron at top level (vitest env is `'node'`, line 7 — no Electron runtime), or stub it with `vi.mock`.

Mocking note: the `taskkill` race test mocks `child_process.exec` with `vi.mock('child_process')` / `vi.fn` — there is no existing mock precedent in the repo (ipc.test.ts is pure), so this is new-but-standard Vitest.

---

## Shared Patterns

### Single-source-of-truth IPC contract
**Source:** `src/shared/ipc.ts` (+ its consumers: `src/main/index.ts` line 4, `src/preload/index.ts` line 3).
**Apply to:** every new channel and payload — both main handler and preload bridge import names/types from here; never hardcode a channel string in main or preload.
```typescript
// the proven round-trip, copy its shape for pipeline:start/stop
// main:    ipcMain.handle(IpcChannels.ping, () => 'pong')           (index.ts:72)
// preload: ping: () => ipcRenderer.invoke(IpcChannels.ping)         (preload:6)
// shared:  IpcChannels.ping / Api.ping                              (ipc.ts:5,9)
```

### Named imports / named exports, path-comment header
**Source:** every file in `src/` (`ipc.ts:1`, `index.ts:1-5`, `preload:1-3`, `App.tsx:1`, `ipc.test.ts:1`).
**Apply to:** all new files — open with `// src/<path>` comment; use named `export class`/`export function`/`export const`/`export interface`; zero default exports (except React components like `App.tsx` which `export default` — main/preload/shared never do).

### Secure posture is locked — do not touch
**Source:** `src/main/index.ts` lines 22-27 (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`) + preload's `contextBridge.exposeInMainWorld` guard (preload:9-19).
**Apply to:** all wiring — renderer gets ONLY the typed `window.api`; no `ipcRenderer`/`fs`/`child_process` leaks; preload listener wrapper must strip `IpcRendererEvent`. The planner must not modify webPreferences.

### Module-local mutable singleton + injected sink
**Source:** `src/main/index.ts` `let mainWindow … = null` (line 7), used via `mainWindow?.webContents.send`.
**Apply to:** ProcessManager — hold `pid`/`child` as instance state; receive a `send(channel, payload)` callback rather than reaching for `mainWindow` directly, so main stays the single place that knows about the window.

---

## No Analog Found

| Unit | Role | Data Flow | Reason / Handling |
|------|------|-----------|-------------------|
| Encoding + line-buffer util | utility | transform | No util/lib folder, no pure-helper precedent. Handle: keep decoder in `process-manager.ts`; optionally extract pure line-splitter to `src/shared/line-buffer.ts` (matches `ipc.ts` home + the only vitest-covered folder). |
| `webContents.send` event channels | IPC event | event-driven | Repo only has invoke (`ping`). No send precedent. Handle: RESEARCH Pattern 1 (group event channels separately in `IpcChannels`); Electron-standard. |
| `child_process.spawn` / `taskkill` | process control | streaming | Nothing in repo spawns. Handle: RESEARCH Patterns 2 & 4 are the spec; built-ins only, no new deps. |

## Metadata

**Analog search scope:** entire `src/` tree (15 files — full enumeration), `vitest.config.ts`, `electron.vite.config.ts`, `tsconfig.node.json`, `package.json`, Phase 1 `01-01-PLAN.md` (test conventions).
**Files scanned:** all 15 source files + 4 config files + Phase 1 plan #1.
**Key thinness flags:** (1) no util/lib folder — recommended `src/shared/` or in-module; (2) vitest `include` excludes `src/main` — recommended `src/shared` test placement or a one-line `include` widen.
**Pattern extraction date:** 2026-06-21
