# Phase 1: Secure Electron Shell + IPC Skeleton - Research

**Researched:** 2026-06-21
**Domain:** Electron 42 app-shell foundation — secure window, typed contextBridge IPC, single-instance lock (Windows 11)
**Confidence:** HIGH

## Summary

Phase 1 builds the hardened spine for an always-on-top Electron control panel. The decisive finding: the prescribed scaffold (`npm create @quick-start/electron@latest` with the `react-ts` template) **already ships the correct security posture by default** — `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` are the modern Electron 20+ defaults and the template does not weaken them. The work in this phase is therefore mostly *additive and verifying*, not *configuring*: confirm the template's defaults are intact, add `alwaysOnTop` + the correct `level`, add the single-instance lock, and replace the template's example IPC with one clean typed `window.api.ping()` round-trip. `[VERIFIED: Context7 /websites/electron-vite]` `[VERIFIED: Context7 /websites/electronjs]`

The template uses the `@electron-toolkit/*` helper packages — `@electron-toolkit/preload` (provides a pre-built safe `electronAPI` bridge), `@electron-toolkit/utils` (provides `is.dev`, `optimizer`, `electronApp.setAppUserModelId`), and `@electron-toolkit/tsconfig`. These are convenience wrappers, not requirements; you can expose your own narrow `window.api` alongside (or instead of) the toolkit's `electron` bridge. The typed-IPC contract should live in a shared `src/preload/index.d.ts` (renderer-side `Window` augmentation) plus a shared channel/payload types file importable by both `src/main` and `src/preload`. `[VERIFIED: Context7 /websites/electron-vite]`

One correction to STACK.md: it lists the scaffold as `npm create @quick-start/electron@latest claude-session-manager -- --template react-ts`. The package `@quick-start/electron` returns 404 on the npm registry — `npm create X` resolves to the **`@quick-start/create-electron`** initializer (currently `1.0.30`, verified on registry). The command form in STACK.md is correct (npm rewrites `create @quick-start/electron` → `@quick-start/create-electron`); only the bare `npm view @quick-start/electron` lookup fails. The interactive prompt is the reliable path; the `--template react-ts` flag works but verify the framework/variant names against the prompt if the flag is ignored. `[VERIFIED: npm registry 2026-06-21]`

**Primary recommendation:** Scaffold with `npm create @quick-start/electron@latest` (choose React + TypeScript), confirm the default secure `webPreferences` are unchanged, add `alwaysOnTop: true` + `setAlwaysOnTop(true, 'screen-saver')`, add `requestSingleInstanceLock()` + `second-instance` focus handler, and wire one typed `window.api.ping()` invoke. Verify security posture with a runtime renderer assertion (`typeof require === 'undefined' && window.process === undefined`) rather than an integration test.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Window lifecycle / always-on-top | Main (`app`, `BrowserWindow`) | — | Window creation and OS-level window flags are main-process only |
| Single-instance lock | Main (`app`) | — | `requestSingleInstanceLock` / `second-instance` are app-level main APIs |
| IPC handler (`ping` → `pong`) | Main (`ipcMain.handle`) | — | Main owns all privileged logic; renderer never spawns/reads anything |
| Bridge surface (`window.api`) | Preload (`contextBridge`) | — | Preload is the only place allowed to expose APIs to the isolated renderer |
| IPC invocation + UI | Renderer (React) | — | Renderer is a pure typed view; reaches main ONLY through `window.api` |
| Shared IPC types | Build-time (TS) | — | Channel names + payload shapes shared by main and preload at compile time |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| electron | `42.4.1` | Desktop shell, main/renderer | Latest stable; pinned major per STACK.md `[VERIFIED: npm 2026-06-21]` |
| electron-vite | `5.0.0` | Dev server + bundler (main/preload/renderer) | 2025 default; scaffolds secure template `[VERIFIED: npm 2026-06-21]` |
| react | `19.2.7` | Renderer UI | Reactive UI; template has first-class React support `[VERIFIED: npm 2026-06-21]` |
| react-dom | `^19` | DOM renderer | Pairs with React 19 `[CITED: STACK.md]` |
| typescript | `6.0.3` | Types across main/preload/renderer | Non-negotiable for typed IPC contract `[VERIFIED: npm 2026-06-21]` |

### Supporting (installed by the scaffold template)
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| @electron-toolkit/preload | `3.0.2` | Pre-built safe `electronAPI` bridge for preload | Template default; keep or replace with custom `window.api` `[VERIFIED: npm 2026-06-21]` |
| @electron-toolkit/utils | `4.0.0` | `is.dev`, `optimizer`, `electronApp.setAppUserModelId` helpers | Template default; `optimizer.watchWindowShortcuts` is convenient `[VERIFIED: npm 2026-06-21]` |
| @electron-toolkit/tsconfig | `2.0.0` | Base tsconfig for node/web split | Template default; extend in your tsconfigs `[VERIFIED: npm 2026-06-21]` |
| electron-builder | `^26` | Packaging (NSIS) — **not used in Phase 1** | Phase 10 only; template wires `electron-builder.yml` `[CITED: STACK.md]` |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `@quick-start/create-electron` template | `electron-forge` | Forge is official end-to-end; STACK.md locks electron-vite + builder. Do not switch. `[CITED: STACK.md]` |
| `@electron-toolkit/preload` bridge | Hand-rolled `contextBridge` only | Toolkit gives a vetted `electronAPI`; for this phase a narrow custom `window.api` is cleaner and avoids exposing unused surface `[ASSUMED]` |

**Installation (scaffold, then add nothing for Phase 1):**
```bash
# npm rewrites this to the @quick-start/create-electron initializer
npm create @quick-start/electron@latest
# prompts: project name → claude-session-manager; framework → React; variant → TypeScript
# Phase 1 needs NO additional runtime deps beyond what the template installs.
```

**Version verification (run before locking the plan):**
```bash
npm view electron version          # expect 42.x  (verified 42.4.1)
npm view electron-vite version     # expect 5.x   (verified 5.0.0)
npm view @quick-start/create-electron version   # verified 1.0.30
```
Note: `npm view @quick-start/electron version` returns **404** — that is expected; the initializer package is `@quick-start/create-electron`. `[VERIFIED: npm registry 2026-06-21]`

## Architecture Patterns

### System Architecture Diagram (Phase 1 scope only)

```
  Second launch                       OS window manager
       │                                    ▲
       ▼                                    │ alwaysOnTop / level='screen-saver'
┌──────────────────────────────────────────┴───────────────────────────┐
│ MAIN PROCESS (Node, full privilege)                                    │
│                                                                        │
│  app.requestSingleInstanceLock() ── false ──► app.quit()               │
│         │ true                                                         │
│         ▼                                                              │
│  app.on('second-instance') ──► restore() + focus() existing window     │
│         │                                                              │
│  app.whenReady() ──► createWindow()                                    │
│         │              BrowserWindow({ webPreferences:{                │
│         │                preload, contextIsolation:true,               │
│         │                sandbox:true, nodeIntegration:false }})       │
│         │              win.setAlwaysOnTop(true,'screen-saver')         │
│         ▼                                                              │
│  ipcMain.handle('ping', () => 'pong') ◄──────────────┐                 │
└───────────────────────────────────────────────────┼─┼─────────────────┘
                       contextBridge (isolated world)│ │ ipcRenderer.invoke
┌────────────────────────────────────────────────────┼─┼─────────────────┐
│ PRELOAD (contextIsolation:true, sandbox:true)       │ │                  │
│  contextBridge.exposeInMainWorld('api', {           │ │                  │
│    ping: () => ipcRenderer.invoke('ping') ──────────┘ │                  │
│  })                                                   │                  │
└───────────────────────────────────────────────────────┼─────────────────┘
                                                         │ window.api.ping()
┌────────────────────────────────────────────────────────┼─────────────────┐
│ RENDERER (React 19, NO node/require) ──────────────────┘                  │
│  const pong = await window.api.ping()  // → 'pong'  (round-trip complete) │
└───────────────────────────────────────────────────────────────────────────┘
```

### Recommended Project Structure (as scaffolded by the template)
```
src/
├── main/
│   └── index.ts          # app lifecycle, single-instance lock, createWindow, ipcMain.handle
├── preload/
│   ├── index.ts          # contextBridge.exposeInMainWorld('api', {...})
│   └── index.d.ts        # Window interface augmentation (renderer sees window.api types)
├── renderer/
│   └── src/
│       ├── App.tsx        # calls window.api.ping()
│       └── main.tsx       # React root
└── shared/                # ADD THIS — types imported by both main and preload
    └── ipc.ts             # channel name constants + request/response payload types
electron.vite.config.ts    # main/preload/renderer build config (template-provided)
electron-builder.yml       # packaging config (Phase 10, ignore now)
tsconfig.node.json         # main+preload TS config
tsconfig.web.json          # renderer TS config
```
`[VERIFIED: Context7 /websites/electron-vite]` (structure), `[ASSUMED]` (the `src/shared/` addition is a convention, not template-provided)

### Pattern 1: Default secure window (do not weaken)
**What:** Electron 20+ defaults are already secure. The template sets `preload` and relies on the safe defaults.
**When to use:** Always. This is the whole point of Phase 1.
**Example:**
```typescript
// Source: Context7 /websites/electronjs + /websites/electron-vite
import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { join } from 'path'

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 420,
    height: 640,
    show: false,            // show on 'ready-to-show' to avoid white flash
    autoHideMenuBar: true,
    alwaysOnTop: true,      // Phase 1 success criterion #1
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,          // default since Electron 20 — keep explicit for clarity
      contextIsolation: true, // default — keep explicit
      nodeIntegration: false  // default — keep explicit
    }
  })
  win.on('ready-to-show', () => win.show())
  win.setAlwaysOnTop(true, 'screen-saver') // survives most fullscreen contexts on Win
  return win
}
```
`[VERIFIED: Context7 /websites/electronjs]` `[VERIFIED: Context7 /websites/electron-vite]`

### Pattern 2: Typed contextBridge bridge
**What:** Preload exposes a narrow, named API object — never raw `ipcRenderer`.
**When to use:** The only renderer-visible surface.
**Example:**
```typescript
// src/preload/index.ts
// Source: Context7 /websites/electronjs (tutorial-preload, tutorial/ipc)
import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '../shared/ipc'

const api: Api = {
  ping: () => ipcRenderer.invoke('ping')
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // contextIsolation must be true; this branch should never run in this app
  // @ts-ignore
  window.api = api
}
```
`[VERIFIED: Context7 /websites/electronjs]` `[VERIFIED: Context7 /websites/electron-vite]`

### Anti-Patterns to Avoid
- **Weakening defaults:** Never set `nodeIntegration: true` or `contextIsolation: false` "to make IPC easier." This app spawns shell commands in later phases — an insecure renderer is an RCE surface. `[CITED: PITFALLS.md Pitfall 4]`
- **Exposing raw `ipcRenderer`/`fs`/`child_process`:** Expose specific verbs (`ping`, later `startPipeline`) — not generic `invoke(channel, ...)`. `[CITED: PITFALLS.md Pitfall 4]`
- **Rendering dynamic content as HTML:** No `innerHTML`/`dangerouslySetInnerHTML` of any external text (relevant from Phase 2 on; set the habit now). `[CITED: PITFALLS.md Pitfall 4]`
- **`nodeIntegration` polyfills:** electron-vite explicitly does not support `nodeIntegration` — do not try to re-enable it. `[VERIFIED: Context7 /websites/electron-vite]`

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Project scaffold (main/preload/renderer build, HMR, TS) | Hand-rolled webpack/vite config | `npm create @quick-start/electron@latest` | Template gets secure defaults + dual-process build right `[VERIFIED: Context7]` |
| Single-instance enforcement | Lockfile / port-binding hack | `app.requestSingleInstanceLock()` | First-party, handles `second-instance` event delivery `[VERIFIED: Context7]` |
| Preload Electron API exposure | Custom process/versions bridge | `@electron-toolkit/preload` `electronAPI` (optional) | Vetted safe surface if you want it `[VERIFIED: Context7]` |
| AppUserModelId / dev shortcut watching | Manual registry/shortcut work | `@electron-toolkit/utils` `electronApp.setAppUserModelId` | Toolkit one-liner (needed Phase 9; set ID now) `[VERIFIED: npm]` |

**Key insight:** Phase 1 is almost entirely "use the scaffolded defaults correctly," not "build infrastructure." The risk is *weakening* what the template gives you, not *missing* something you must build.

## Common Pitfalls

### Pitfall 1: Accidentally disabling sandbox/contextIsolation when adding a Node-using preload
**What goes wrong:** A later phase needs Node in preload (e.g., `path`); a dev sets `sandbox: false` globally and silently loses the sandbox for the whole renderer.
**Why it happens:** `sandbox: true` restricts what the preload can `require` (only a polyfilled subset + `electron`). Devs disable it rather than use the IPC pattern.
**How to avoid:** Keep `sandbox: true`. Do all Node work in **main** behind `ipcMain.handle`; preload should only call `ipcRenderer.invoke`. The toolkit preload works under sandbox. `[VERIFIED: Context7 /websites/electronjs]` (sandbox default since Electron 20) `[CITED: PITFALLS.md Pitfall 4]`

### Pitfall 2: Preload path wrong after build
**What goes wrong:** `preload` points at a `.ts` or dev path; in the electron-vite build the compiled file is `out/preload/index.js`. White screen / no `window.api`.
**Why it happens:** Copy-pasting raw Electron docs that use `preload.js` next to `main`.
**How to avoid:** Use the template's `join(__dirname, '../preload/index.js')` form; let electron-vite resolve output paths. Verify `window.api` exists in DevTools console after `npm run dev`. `[VERIFIED: Context7 /websites/electron-vite]`

### Pitfall 3: Multiple instances → two supervisors
**What goes wrong:** App launched twice; in later phases both spawn/control the same `run.ps1` + `steps.txt`, doubling writers and orphaning processes.
**Why it happens:** No single-instance lock; easy to forget in Phase 1.
**How to avoid:** `requestSingleInstanceLock()` + `second-instance` → focus existing window. This is success criterion #4 and must be in Phase 1 (cheap now, painful bug later). `[VERIFIED: Context7 /websites/electronjs]` `[CITED: PITFALLS.md Pitfall 12]`

### Pitfall 4: Always-on-top doesn't survive fullscreen apps
**What goes wrong:** With default `level: 'floating'`, the window can be covered by fullscreen games/videos or sit below certain shell surfaces.
**Why it happens:** `floating` is the default when `flag=true`; it's a low always-on-top level.
**How to avoid:** Call `win.setAlwaysOnTop(true, 'screen-saver')` — the highest documented level. Caveat: on Windows, no level reliably floats above another app's *exclusive* fullscreen; `screen-saver` is the best available and works above normal/maximized windows. Document this limit in UI expectations. `[VERIFIED: Context7 /websites/electronjs]` (level enum + "higher levels appear above the taskbar"); the exclusive-fullscreen limit is `[ASSUMED]` from platform behavior.

### Pitfall 5: `setVisibleOnAllWorkspaces` is a no-op on Windows
**What goes wrong:** Reaching for `setVisibleOnAllWorkspaces({ visibleOnFullScreen: true })` to beat fullscreen — it does nothing on Windows.
**How to avoid:** That option is macOS/Linux only. On Windows rely solely on `alwaysOnTop` + `level`. `[VERIFIED: Context7 /websites/electronjs]` ("This API does nothing on Windows")

## Code Examples

### Single-instance lock + focus existing window (success criterion #4)
```typescript
// src/main/index.ts
// Source: Context7 /websites/electronjs (app.requestSingleInstanceLock)
import { app, BrowserWindow } from 'electron'

let mainWindow: BrowserWindow | null = null

const gotTheLock = app.requestSingleInstanceLock()

if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    // Another launch attempted — focus the window we already have.
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    mainWindow = createWindow()
  })
}
```
`[VERIFIED: Context7 /websites/electronjs]`

### Typed IPC: shared types + main handler + preload + renderer call (success criterion #3)
```typescript
// src/shared/ipc.ts  — imported by BOTH main and preload
export const IpcChannels = {
  ping: 'ping'
} as const

export interface Api {
  ping: () => Promise<string>   // resolves to 'pong'
}
```
```typescript
// src/main/index.ts — handler
import { ipcMain } from 'electron'
import { IpcChannels } from '../shared/ipc'
ipcMain.handle(IpcChannels.ping, () => 'pong')
```
```typescript
// src/preload/index.d.ts — makes window.api typed in the renderer
import type { Api } from '../shared/ipc'
declare global {
  interface Window {
    api: Api
  }
}
```
```tsx
// src/renderer/src/App.tsx — the round-trip
import { useEffect, useState } from 'react'
export default function App() {
  const [pong, setPong] = useState('')
  useEffect(() => { window.api.ping().then(setPong) }, [])
  return <div>ping → {pong}</div>  // shows "ping → pong"
}
```
`[VERIFIED: Context7 /websites/electronjs]` (handle/invoke/contextBridge), `[VERIFIED: Context7 /websites/electron-vite]` (`index.d.ts` augmentation pattern)

### AppUserModelId (set now, needed for Phase 9 toasts)
```typescript
// src/main/index.ts — call before window creation
import { electronApp } from '@electron-toolkit/utils'
app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.ilya.claude-session-manager')
  mainWindow = createWindow()
})
// Equivalent without toolkit: app.setAppUserModelId('com.ilya.claude-session-manager')
```
`[VERIFIED: npm @electron-toolkit/utils 4.0.0]` `[CITED: PITFALLS.md Pitfall 10]` — optional in Phase 1 but cheap to set early.

## TypeScript IPC Types — where they go

| File | Owner | Purpose |
|------|-------|---------|
| `src/shared/ipc.ts` | both main + preload | Channel name constants + request/response payload types (single source of truth) |
| `src/preload/index.d.ts` | renderer (type-only) | `declare global { interface Window { api: Api } }` so `window.api` is typed in `.tsx` |
| `src/preload/index.ts` | preload runtime | imports `Api` from shared, implements it with `ipcRenderer.invoke` |

The template ships a `preload/index.d.ts` augmenting `Window` (commonly for the toolkit's `ElectronAPI` + a custom `api`). Extend that file; point `api`'s type at your shared `Api` interface. Keeping channel strings in `src/shared/ipc.ts` (not string literals scattered across files) prevents main/preload drift. `[VERIFIED: Context7 /websites/electron-vite]` `[ASSUMED]` (the `src/shared/` location is a convention choice).

## Recommended Initial Window Config

| Option | Value | Rationale |
|--------|-------|-----------|
| `width` / `height` | `420` × `640` | Narrow command-center sidebar; fits a queue + status + log strip without dominating the screen. Tune in UI phases. `[ASSUMED]` |
| `minWidth` / `minHeight` | `360` × `480` | Prevent collapsing controls below usable size. `[ASSUMED]` |
| `title` | `"Claude Session Manager"` | Window/taskbar title. `[ASSUMED]` |
| `alwaysOnTop` | `true` + `setAlwaysOnTop(true,'screen-saver')` | Success criterion #1; highest stacking level. `[VERIFIED: Context7]` |
| `resizable` | `true` | A docked control panel benefits from user sizing. `[ASSUMED]` |
| `frame` | `true` (keep default for v1) | Custom frameless chrome is extra work; defer. Native frame gives drag/close free. `[ASSUMED]` |
| `show` | `false` + show on `ready-to-show` | Avoids white flash on launch. `[VERIFIED: Context7 /websites/electron-vite]` (template pattern) |
| `autoHideMenuBar` | `true` | A tool, not a document app; hide the menu. `[ASSUMED]` |
| `icon` | template default for dev; set real `.ico` in Phase 10 | Windows taskbar/installer icon belongs to packaging. Dev can ship the template icon. `[ASSUMED]` |
| `skipTaskbar` | `false` (keep in taskbar) | User needs to find/restore it; tray/mini-mode is a deferred v2 idea. `[CITED: SUMMARY.md defer list]` |

Most non-`alwaysOnTop` values are Claude's-discretion defaults for a desktop tool, flagged `[ASSUMED]` — the planner/discuss step can adjust without research.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `nodeIntegration: true` + renderer `require()` | `contextIsolation:true` + `contextBridge` + typed `window.api` | Electron 12 (CI default), 20 (sandbox default) | Phase 1 uses the modern path; older tutorials are unsafe `[VERIFIED: Context7]` |
| Hand-rolled webpack for main+renderer | electron-vite scaffold (`@quick-start/create-electron`) | 2023–2024 ecosystem shift | No manual bundler config `[VERIFIED: Context7]` |
| `remote` module | `ipcMain.handle`/`ipcRenderer.invoke` | `@electron/remote` removed from core (Electron 14) | Use invoke/handle for the ping round-trip `[VERIFIED: Context7]` |

**Deprecated/outdated:**
- `nodeIntegration: true` — never use; electron-vite doesn't support it anyway. `[VERIFIED: Context7 /websites/electron-vite]`
- `@electron/remote` — not part of the modern pattern; not needed here. `[ASSUMED]`

## Project Constraints (from CLAUDE.md)

The project-root `CLAUDE.md` at `D:\coding\claude-session-manager\CLAUDE.md` does not exist yet (the file read returned empty). The user-global `~/.claude` rules apply: **use Context7 for library docs** (followed in this research). No project-specific coding constraints to enforce for Phase 1. If a project `CLAUDE.md` is added before planning, re-check it. `[VERIFIED: filesystem 2026-06-21]`

## Runtime State Inventory

Not applicable — Phase 1 is greenfield (no existing app, no rename/refactor/migration). Confirmed: the project root contains only `.git` and `.planning`; no source code exists yet. `[VERIFIED: filesystem 2026-06-21]`

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node.js (dev toolchain) | electron-vite, scaffold | Assumed ✓ | — (verify `node -v` ≥ 18) | — |
| npm | scaffold + install | Assumed ✓ | — (`npm -v`) | pnpm/yarn (template supports both) |
| Electron 42 runtime | App shell | Installed by template | 42.4.1 | — |
| Windows 11 | Target OS | ✓ (current env win32) | 10.0.26200 | — |

**Note:** This research ran in a sandbox where `npm` registry reads worked but a full scaffold was not executed. The plan's first task should run the scaffold and `npm install`, then verify `npm run dev` launches before any custom code. No blocking missing dependencies identified; confirm `node -v` on the dev machine during the first plan task. `[ASSUMED]` (node/npm presence) `[VERIFIED: env]` (OS)

## Validation Architecture

> nyquist_validation is enabled (`config.json: workflow.nyquist_validation: true`). Section included.

The challenge for Phase 1: the success criteria are mostly **runtime/process-model facts** (security flags actually enforced, single-instance behavior, IPC round-trip) that are awkward for unit tests. Strategy: a mix of (1) build-time/static assertions, (2) a renderer self-check that runs on launch and fails loudly, and (3) one Vitest unit test for the pure shared IPC contract. Full Electron E2E (Playwright/WebdriverIO) is **overkill for this phase** — recommend deferring an E2E harness; use a runtime assertion instead.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest `^3` (Vite-native; pairs with electron-vite) — **not in template; Wave 0 install** |
| Config file | none yet — add `vitest.config.ts` (or reuse vite config) in Wave 0 |
| Quick run command | `npx vitest run src/shared` |
| Full suite command | `npx vitest run` + manual launch checklist (below) |

### Phase Requirements → Test Map
| Req | Behavior | Test Type | Automated Command | File Exists? |
|-----|----------|-----------|-------------------|-------------|
| SC-1 | App launches always-on-top window | manual + static | `npm run dev` (visual) + grep for `setAlwaysOnTop(true, 'screen-saver')` | ❌ Wave 0 |
| SC-2 | Renderer has no Node/`require` (security enforced) | runtime self-check | renderer asserts `typeof require === 'undefined' && window.process === undefined && window.module === undefined`; throws/logs on failure | ❌ Wave 0 |
| SC-2 | `webPreferences` correct | static assert | unit test reads `src/main/index.ts` AST/string for `sandbox: true`, `contextIsolation` not false, `nodeIntegration` not true | ❌ Wave 0 |
| SC-3 | `window.api.ping()` round-trips to `'pong'` | unit (contract) + runtime | `vitest` test on shared `Api` shape + renderer logs `ping → pong` on launch | ❌ Wave 0 |
| SC-4 | Second instance focuses existing window | manual | launch app twice; second exits, first focuses (documented manual step) | ❌ Wave 0 |

### Runtime security self-check (the load-bearing automated check for SC-2)
Because contextIsolation cannot be easily asserted from outside, put the assertion **inside the renderer** so it runs every launch and is visible in CI smoke / dev console:
```tsx
// src/renderer/src/security-check.ts — imported at renderer entry
const insecure: string[] = []
if (typeof (globalThis as any).require !== 'undefined') insecure.push('require is defined')
if ((window as any).process !== undefined) insecure.push('window.process exposed')
if ((window as any).module !== undefined) insecure.push('window.module exposed')
if (typeof window.api?.ping !== 'function') insecure.push('window.api.ping missing')
if (insecure.length) {
  // Make the failure impossible to ignore in dev and in any smoke run.
  document.body.innerText = 'SECURITY/IPC FAILURE: ' + insecure.join(', ')
  throw new Error('Phase 1 posture check failed: ' + insecure.join(', '))
}
```
This converts "is contextIsolation really on?" into a deterministic, observable pass/fail at launch. `[ASSUMED]` (composition of verified primitives; `require`/`process` absence under contextIsolation+sandbox is `[VERIFIED: Context7 /websites/electronjs]` behavior).

### Sampling Rate
- **Per task commit:** `npx vitest run src/shared` (contract unit test, < 5s)
- **Per wave merge:** `npx vitest run` + `npm run dev` launch + manual two-instance check
- **Phase gate:** All of: dev launch shows `ping → pong`, security self-check passes (no failure banner), second instance focuses first — before `/gsd-verify-work`

### Wave 0 Gaps
- [ ] Install Vitest: `npm install -D vitest@^3` (verify version at install: `npm view vitest version`)
- [ ] `vitest.config.ts` — minimal, point at `src/shared`
- [ ] `src/shared/ipc.ts` — channels + `Api` type (also a production file)
- [ ] `src/shared/ipc.test.ts` — assert `Api.ping` exists / `IpcChannels.ping === 'ping'` (contract guard against drift)
- [ ] `src/renderer/src/security-check.ts` — runtime posture self-check, imported at entry
- [ ] Manual verification checklist doc for SC-1/SC-4 (visual + two-instance) since they are not unit-testable

*(E2E framework (Playwright/WDIO) intentionally NOT added — disproportionate for a skeleton phase; revisit if the app grows.)*

## Security Domain

> `security_enforcement` not present in config → treated as enabled. Section included.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V1 Architecture | yes | Process isolation: privileged code in main only; renderer is sandboxed view |
| V2 Authentication | no | Single-user local desktop tool; no auth |
| V3 Session Management | no | No sessions/cookies in scope |
| V4 Access Control | partial | Renderer cannot reach Node/fs/spawn — enforced by contextIsolation+sandbox |
| V5 Input Validation | yes (sets habit) | No untrusted input in Phase 1, but never render external text as HTML; `ping` takes no args |
| V6 Cryptography | no | None in scope |
| V14 Configuration | yes | Secure `webPreferences` defaults; CSP recommended on the renderer document |

### Known Threat Patterns for Electron renderer
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Renderer gains Node access (RCE) | Elevation of Privilege | `contextIsolation:true`, `sandbox:true`, `nodeIntegration:false`; narrow `contextBridge` API `[VERIFIED: Context7]` |
| Exposing raw `ipcRenderer`/`fs` via preload | Elevation of Privilege | Expose named verbs only; no generic `invoke(channel,...)` `[CITED: PITFALLS.md]` |
| XSS → script in renderer reaches `window.api` | Tampering / EoP | No `innerHTML`/`dangerouslySetInnerHTML` of dynamic text; restrictive CSP meta `[CITED: PITFALLS.md]` |
| Second instance hijacks shared `run.ps1`/`steps.txt` | Tampering | Single-instance lock (SC-4) `[VERIFIED: Context7]` |

**Recommended CSP (add to renderer `index.html`, sets the habit before any external content renders in Phase 2):**
```html
<meta http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'">
```
`[ASSUMED]` (standard Electron CSP; `'unsafe-inline'` for styles is a pragmatic concession for dev/React — tighten if using Tailwind's compiled output).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `src/shared/` directory is the right home for shared IPC types | Project Structure / TS Types | Low — purely organizational; planner can pick another path |
| A2 | `screen-saver` level is the best Windows always-on-top option but won't beat another app's *exclusive* fullscreen | Pitfall 4 / Window Config | Medium — if a true always-above-fullscreen guarantee is required, no Electron API provides it on Windows; UX expectation must adjust |
| A3 | Initial window dimensions/title/frame are sensible defaults | Recommended Window Config | Low — cosmetic; revisited in UI phases |
| A4 | Vitest (not Jest/Playwright) is the right test tool; E2E deferred | Validation Architecture | Low-Medium — if the project later wants real Electron E2E, add WDIO/Playwright; the runtime self-check still holds |
| A5 | node/npm present and recent on dev machine | Environment Availability | Low — first plan task verifies; trivially fixable |
| A6 | `--template react-ts` flag works non-interactively | Scaffold Command | Low — interactive prompt is the reliable fallback |
| A7 | Custom narrow `window.api` preferred over the toolkit's `electronAPI` bridge | Standard Stack alternatives | Low — both are valid; either passes the success criteria |
| A8 | CSP with `'unsafe-inline'` styles is acceptable for v1 | Security Domain | Low — tightenable later |

## Open Questions

1. **Exact non-interactive scaffold invocation**
   - What we know: `npm create @quick-start/electron@latest` (initializer `@quick-start/create-electron@1.0.30`) presents an interactive prompt for framework + variant. `[VERIFIED: npm]`
   - What's unclear: whether `-- --template react-ts` is honored by `1.0.30` or whether the prompt names differ (e.g., "React" + "TypeScript" vs a combined `react-ts`).
   - Recommendation: First plan task runs the command interactively (or tries the flag, then falls back to the prompt). Do not block the plan on the flag.

2. **Keep `@electron-toolkit` bridge or strip it?**
   - What we know: Template installs `@electron-toolkit/preload` (exposes `electronAPI`) and `@electron-toolkit/utils`.
   - What's unclear: whether to keep the broad `electronAPI` surface or expose only a minimal `window.api`.
   - Recommendation: Keep `@electron-toolkit/utils` (for `setAppUserModelId` in Phase 9). For the renderer bridge, expose a **minimal custom `window.api`** and remove the unused `electronAPI` exposure to keep the attack surface narrow — but this is discretion, not a blocker.

## Sources

### Primary (HIGH confidence)
- Context7 `/websites/electronjs` — `app.requestSingleInstanceLock`/`second-instance`, `ipcMain.handle`/`ipcRenderer.invoke`, `contextBridge.exposeInMainWorld`, `BrowserWindow` `webPreferences` (sandbox default since Electron 20), `setAlwaysOnTop(flag, level)` levels, `setVisibleOnAllWorkspaces` (no-op on Windows)
- Context7 `/websites/electron-vite` — scaffold command, secure preload pattern (`process.contextIsolated`), preload `webPreferences` setup, no `nodeIntegration` support, project structure
- npm registry (verified 2026-06-21): electron `42.4.1`, electron-vite `5.0.0`, react `19.2.7`, typescript `6.0.3`, `@quick-start/create-electron` `1.0.30`, `@electron-toolkit/preload` `3.0.2`, `@electron-toolkit/utils` `4.0.0`, `@electron-toolkit/tsconfig` `2.0.0`

### Secondary (MEDIUM confidence)
- Project research files: `.planning/research/STACK.md`, `PITFALLS.md`, `SUMMARY.md` (prior project research, 2026-06-21)

### Tertiary (LOW confidence)
- `[ASSUMED]` items in the Assumptions Log — composed from verified primitives or convention choices; none are load-bearing for the success criteria.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — versions verified against npm registry same-day; scaffold command verified via Context7 + registry initializer lookup
- Architecture (security/IPC/lock/always-on-top): HIGH — every primitive verified against current Electron + electron-vite docs via Context7
- Window cosmetics + test tooling choice: MEDIUM — sensible defaults flagged `[ASSUMED]`, no research-blocking risk
- Always-on-top vs exclusive fullscreen: MEDIUM — platform limit is `[ASSUMED]`; verify empirically if a hard guarantee is needed

**Research date:** 2026-06-21
**Valid until:** 2026-07-21 (~30 days; Electron ships majors ~every 8 weeks, but pinned to 42 this is stable)
