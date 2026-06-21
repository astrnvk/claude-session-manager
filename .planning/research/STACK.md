# Technology Stack

**Project:** Claude Session Manager (Electron command-center for the autopilot PowerShell pipeline)
**Researched:** 2026-06-21
**Mode:** Ecosystem (prescriptive)
**Overall confidence:** HIGH

This app spawns `run.ps1` as a child process, tails `C:\tmp\autopilot\logs\stepNN.log` in real time, renders a control/observability UI, streams live output, and fires Windows toast notifications. Below is the prescribed 2025/2026 stack with versions, rationale, and explicit anti-recommendations.

---

## Recommended Stack

### Core Runtime + Framework

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Electron | `^37` (LTS-track) or `^42` (latest) | Desktop shell, main/renderer processes | Latest stable is **42.x** (Chromium 148, Node 24). For a tool you maintain solo, pin to a recent stable major. Electron is the only realistic choice given the hard requirements: `child_process` for `run.ps1`, `fs.watch`/chokidar for log tailing, native `Notification` for Windows toasts, always-on-top window. All four PROJECT.md requirements map directly to first-party Electron/Node APIs. |
| Node.js | bundled with Electron (24.x in Electron 42) | Main-process backend (spawn, fs, IPC) | Do NOT install a separate Node for the app runtime — use Electron's bundled Node. Use system Node only for the dev toolchain. |

**Confidence: HIGH** (Context7 + npm registry verified: `electron@42.4.1` is current; release cadence confirmed via electronjs.org).

> Version guidance: Electron ships a new major every ~8 weeks and supports the **latest 3 majors**. Pin to one recent major (e.g. `37` or `42`), not `latest`, so a background `npm update` never silently breaks the native notification or child_process behavior. Plan to bump majors ~2x/year. For a single-user internal tool this churn is low-risk.

### Build Tooling

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| electron-vite | `^5` | Dev server + bundler for main/preload/renderer | **The 2025 default.** Highest Context7 benchmark (87.7) of all Electron build tools. Pre-configured main/preload/renderer pipeline, HMR for the renderer, fast Vite/esbuild builds, source maps for both processes, TypeScript out of the box. Eliminates the hand-rolled webpack config that plagued older Electron setups. |
| Vite | `^7` (transitive via electron-vite) | Underlying bundler | Brought in by electron-vite; don't configure separately. |
| electron-builder | `^26` | Packaging → Windows installer (NSIS) | Best-in-class for producing a single Windows `.exe`/NSIS installer with minimal config. Pairs cleanly with electron-vite (electron-vite builds the JS, electron-builder packages it). For Windows-only distribution this is the path of least resistance. |

**Confidence: HIGH** (npm verified: `electron-vite@5.0.0`, `vite@8.0.16` available but `^7` is the safe peer; `electron-builder@26.15.3`).

> **electron-vite vs electron-forge:** Forge is the *official* tool and is excellent if you want first-party packaging features (ASAR integrity, auto-update) wired in. electron-vite is **build/dev tooling**, not a packager — it pairs with electron-builder for distribution. For this project (Vite + React + fast HMR + simple Windows installer), **electron-vite + electron-builder** is the recommended combo. Choose Forge instead only if you later need its plugin ecosystem or want a single official tool end-to-end.

### UI Layer

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| React | `^19` | Renderer UI | PROJECT.md allows "React or plain HTML/CSS." **Choose React.** The UI is genuinely stateful: a live queue (pending/running/done/error per step), a streaming log pane, a countdown timer, progress bar, and forms. Plain HTML/CSS + manual DOM updates would mean hand-rolling reactive state for exactly the things React solves. React 19 is current and electron-vite has a first-class React template. |
| react-dom | `^19` | DOM renderer | Pairs with React 19. |
| TypeScript | `^6` | Types across main/preload/renderer | Non-negotiable for IPC safety. The main↔renderer contract (spawn commands, log chunks, status enums) is exactly where typed IPC channels prevent silent breakage. electron-vite scaffolds TS by default. |
| Zustand | `^5` | Renderer state management | Lightweight (no boilerplate, no provider tree). Ideal for the small-but-live state surface here (queue array, current step, run status, log buffer). **Avoid Redux** — overkill for a single-window tool. |
| Tailwind CSS | `^4` | Styling | Optional but recommended. v4 is the current major (config-less, CSS-first). Fast to build a dense dashboard UI. If you prefer zero CSS deps, plain CSS modules via Vite work fine — this is the most droppable choice. |

**Confidence: HIGH** for React/TS/Zustand (npm: `react@19.2.7`, `typescript@6.0.3`, `zustand@5.0.14`). MEDIUM for Tailwind as a *requirement* (it's a preference, not a necessity).

> **Why not plain HTML/CSS?** It's viable for a static page, but every Active requirement in PROJECT.md (live queue status, streaming output, countdown, form-based reorder) is reactive state. React earns its weight here. Reserve plain HTML/CSS only if you want absolute minimal dependencies and accept manual DOM wiring.

### Process Control + Log Tailing (the core of the app)

| Library | Version | Purpose | When/Why |
|---------|---------|---------|----------|
| `child_process.spawn` (Node built-in) | bundled | Spawn `powershell.exe -File run.ps1` and stream stdout/stderr | **Use the built-in, not a wrapper.** Spawn `run.ps1` with `stdio: ['pipe','pipe','pipe']`, attach `stdout.on('data')`/`stderr.on('data')`, forward chunks to the renderer over IPC. This is the documented Electron pattern. PROJECT.md explicitly requires the UI to spawn `run.ps1` (not `claude`) and treat it as source of truth — a thin spawn wrapper keeps that contract clean. |
| chokidar | `^4` | Tail `logs/stepNN.log` files in real time | **The standard cross-platform file watcher.** Use v4 (CommonJS-compatible) for safety — **v5 (Nov 2025) is ESM-only and requires Node ≥20**; only adopt v5 if your whole toolchain is ESM. For tailing, watch the logs dir, and on `change` read the appended bytes (track last-read offset). Don't rely on raw `fs.watch` — it's unreliable on Windows for rename/truncate and doesn't normalize events. |

**Confidence: HIGH** (npm: `chokidar@5.0.0` latest, `^4` recommended for CJS; WebSearch confirms v5 ESM-only constraint).

> **Two ways to get log output — pick deliberately:**
> 1. **Tail stdout of the spawned `run.ps1`** (real-time, in-memory, no file race) — primary path for the *live* current-step stream.
> 2. **chokidar-tail the `stepNN.log` files** — needed for the History panel ("view past run logs") and as a robust fallback, since `run.ps1` writes per-step log files independently.
>
> Use **both**: stdout streaming for the live pane, chokidar for history/archived logs. Implement tailing yourself (offset tracking on `change`) rather than pulling the `tail` npm package — see anti-features.

### Notifications

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Electron `Notification` (built-in) | bundled | Windows toast when pipeline resumes after rate-limit wait | **Use the native Electron `Notification` class — do NOT add a notification library.** It calls Windows' native toast API. Two Windows-specific requirements: (1) call `app.setAppUserModelId('com.yourname.claude-session-manager')` early in the main process, and (2) ship a Start Menu shortcut with a matching AppUserModelID — electron-builder's NSIS target creates this automatically on install. During `npm run dev` you may see no toast until AppUserModelId is set. |

**Confidence: HIGH** (Electron docs + WebSearch: native `Notification` with `setAppUserModelId` is the 2025 recommended approach; third-party `electron-windows-notifications` wraps stale NodeRT and is only needed for interactive/reply toasts, which this app does not require).

### Persistence + Logging (supporting)

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| electron-store | `^11` | Persist run history index + UI prefs (window position, always-on-top) | Simple JSON key-value store in userData. Use for the History panel metadata (past runs, their log paths). **Don't add SQLite** — the data volume (a list of runs) doesn't justify it. Note: v10+ is ESM-only; confirm your main process is ESM or use a compatible major. |
| electron-log | `^5` | App's own diagnostic logging (separate from pipeline logs) | Useful for debugging the manager itself (spawn failures, IPC errors). Optional — `console` works, but electron-log gives file output + log rotation cheaply. |

**Confidence: HIGH** (npm: `electron-store@11.0.2`, `electron-log@5.4.4`). MEDIUM on necessity — both are conveniences, not requirements.

### Optional / Defer

| Library | Version | Purpose | Decision |
|---------|---------|---------|----------|
| @xterm/xterm | `^6` | Terminal-grade rendering of ANSI log output | **Defer.** Only adopt if `run.ps1`/`claude` output contains heavy ANSI color/cursor control you want faithfully rendered. For a plain log pane, a scrollable `<div>` + `ansi-to-html` is lighter. The xterm package was renamed `xterm` → `@xterm/xterm` (v5→v6); if you do add it, use the scoped name. |
| ansi-to-html | `^0.7` | Convert ANSI color codes in log chunks to HTML spans | Use if Claude/PowerShell output has color codes and you skip xterm. Lightweight. |
| electron-updater | `^6` | Auto-update | **Defer for v1.** Single-user internal tool installed manually; auto-update infrastructure (release feed, signing) is not worth it yet. |

**Confidence: HIGH** on versions, HIGH on "defer" rationale.

---

## Architecture Pattern (process model)

```
┌─────────────────────────────────────────────────────────────┐
│ Main process (Node, full privilege)                          │
│  • spawn('powershell.exe', ['-File','run.ps1', ...])         │
│  • stdout/stderr 'data' → ipcMain → webContents.send         │
│  • chokidar watches logs/ dir → emits appended bytes         │
│  • new Notification({...}).show()  (after setAppUserModelId) │
│  • electron-store: run history; manages steps.txt read/write │
└───────────────▲───────────────────────────┬─────────────────┘
                │ contextBridge (typed IPC)  │ ipcRenderer.on(...)
┌───────────────┴───────────────────────────▼─────────────────┐
│ Preload (contextIsolation: true, sandbox: true)              │
│  • exposes window.api = { start, pause, stop, restartAt,     │
│      addStep, reorder, onLogChunk, onStatusChange, ... }     │
└───────────────▲──────────────────────────────────────────────┘
                │
┌───────────────┴──────────────────────────────────────────────┐
│ Renderer (React 19 + Zustand) — NO node access                │
│  • Queue panel, live log pane, progress bar, countdown,       │
│    add-step form, run controls, history panel                 │
└───────────────────────────────────────────────────────────────┘
```

**Mandatory security config** (Electron 2025 defaults — do not weaken):
`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`. The renderer must reach Node/spawn/fs ONLY through a typed `contextBridge` API in preload. Even though this is a trusted local tool, keeping these on costs nothing and is the path of least surprise (electron-vite scaffolds it correctly).

**Confidence: HIGH** (Electron security docs + WebSearch corroboration).

---

## Installation

```bash
# Scaffold with the official electron-vite React + TS template
npm create @quick-start/electron@latest claude-session-manager -- --template react-ts

cd claude-session-manager

# Core (most are template defaults; listed for clarity)
npm install electron@^42 react@^19 react-dom@^19

# State + tailing + persistence
npm install zustand@^5 chokidar@^4 electron-store@^11

# Dev / build
npm install -D electron-vite@^5 electron-builder@^26 typescript@^6

# Optional styling
npm install -D tailwindcss@^4

# Optional, only if needed later:
# npm install @xterm/xterm@^6 ansi-to-html@^0.7   # rich/ANSI log rendering
# npm install electron-log@^5                       # app diagnostics
```

> `child_process` and `Notification` are built into Node/Electron — nothing to install.

---

## Alternatives Considered

| Category | Recommended | Alternative | Why Not |
|----------|-------------|-------------|---------|
| Framework | Electron | Tauri | Tauri (Rust backend, system webview) is lighter, but PROJECT.md mandates Electron and the reference tool (claude-devtools) is Electron. Tauri's child-process/fs story would mean Rust + a smaller ecosystem for the toast/tail patterns. Electron's Node APIs match the requirements 1:1. |
| Build tool | electron-vite | electron-forge | Forge is the official end-to-end tool and a fine alternative; chosen electron-vite for faster Vite/React HMR and simpler config. Forge is the better pick if you later want first-party auto-update/ASAR-integrity wired in. |
| Build tool | electron-vite + electron-builder | hand-rolled webpack | Manual webpack for main+preload+renderer is the old-Electron pain point. electron-vite eliminates it. Never start a 2025 Electron app on raw webpack. |
| UI | React 19 | Plain HTML/CSS | Allowed by constraints, but the UI is heavily reactive (live queue, streaming, countdown). React removes manual DOM-sync bugs. |
| UI | React 19 | Svelte/Vue | All viable; React chosen for largest Electron template support and your existing React projects (Yuzo apps) — consistency lowers maintenance cost. |
| State | Zustand | Redux Toolkit | Redux is overkill for one window. Zustand = minimal boilerplate for a small live store. |
| File watch | chokidar v4 | raw fs.watch | fs.watch is unreliable on Windows for truncate/rename and emits inconsistent filenames; chokidar normalizes events. |
| File watch | chokidar v4 | `tail` npm pkg | The `tail` package is a thin, lightly-maintained wrapper; you need offset/truncate handling specific to per-step rotated logs — implement tailing on chokidar `change` yourself. |
| Notifications | native `Notification` | node-notifier | node-notifier shells out to bundled binaries (SnoreToast) and is heavier/older; Electron's native `Notification` + `setAppUserModelId` is the supported 2025 path. |
| Notifications | native `Notification` | electron-windows-notifications | Only needed for interactive/reply toasts; wraps stale NodeRT. This app's "resume" toast is fire-and-forget — native is sufficient. |
| Process spawn | child_process.spawn | utilityProcess | `utilityProcess` (fork-equivalent) is for running *Node* code out-of-process, not for spawning an external `powershell.exe`. For an external binary, `spawn` is correct. |
| Persistence | electron-store | SQLite (better-sqlite3) | Run-history is a small JSON list; SQLite adds a native build dependency for no payoff at this scale. |

---

## What NOT to Use (and Why)

1. **Raw webpack/manual main+renderer config** — obsolete for 2025 Electron; electron-vite solves it.
2. **`nodeIntegration: true` / disabling `contextIsolation`** — security anti-pattern; never expose Node directly to the renderer even in a local tool. Use a typed contextBridge.
3. **`electron` as `latest` floating dependency** — pin a major. Floating Electron majors can silently change Node/Chromium under your spawn and notification code.
4. **node-notifier / electron-windows-notifications** — unnecessary; native `Notification` + `setAppUserModelId` covers the resume-toast requirement.
5. **The `tail` npm package** — implement tailing on chokidar to correctly handle per-step log rotation and truncation.
6. **`utilityProcess` for launching PowerShell** — it's for forking Node, not external executables. Use `child_process.spawn`.
7. **SQLite/Prisma for history** — over-engineered; electron-store JSON is enough.
8. **chokidar v5 unless your toolchain is fully ESM** — v5 is ESM-only (Nov 2025) and bumps min Node to 20; v4 avoids interop friction in a mixed CJS main process.
9. **Spawning `claude` directly** — explicitly out of scope per PROJECT.md; always spawn `run.ps1` so the CLI remains source of truth.
10. **Auto-update infra (electron-updater) in v1** — defer; manual install is fine for a single-user tool.

---

## Windows-Specific Gotchas (flag for roadmap)

| Gotcha | Impact | Mitigation |
|--------|--------|------------|
| Toast requires AppUserModelId + Start Menu shortcut | No toasts in dev / after portable run | `app.setAppUserModelId(...)` early; ship via electron-builder NSIS (creates the shortcut). |
| PowerShell 5.1 only (`powershell.exe`, not `pwsh`) | Wrong binary = silent failure | Spawn `powershell.exe` explicitly with `-NoProfile -ExecutionPolicy Bypass -File run.ps1`. |
| Log files are per-step (`stepNN.log`) and rotate | Naive single-file tail misses new files | chokidar-watch the *directory*, detect new `stepNN.log`, track per-file read offset. |
| stdout buffering of child PowerShell | Live pane lags | Stream chunk-by-chunk via `stdout.on('data')`; don't wait for line buffering. May need `-OutputFormat Text` / unbuffered handling. |
| run.ps1 is source of truth for steps.txt | UI edits could corrupt queue | Form-based add/reorder (per PROJECT.md); write steps.txt atomically (temp + rename). |

**Confidence: HIGH** on toast/PowerShell/log-rotation; MEDIUM on stdout buffering specifics (depends on how `run.ps1` writes — verify during Phase 1 spike).

---

## Sources

- Electron releases & versioning — https://releases.electronjs.org/ , https://www.electronjs.org/docs/latest/tutorial/electron-timelines (HIGH; Chromium 148 / Node 24 in current line)
- Electron Notifications (Windows toast, AppUserModelId) — https://www.electronjs.org/docs/latest/tutorial/notifications (HIGH)
- Electron Security best practices — https://www.electronjs.org/docs/latest/tutorial/security/ , https://www.electronjs.org/docs/latest/tutorial/context-isolation (HIGH)
- electron-vite docs (config, dev, debugging) — https://electron-vite.org/ (HIGH; Context7 /websites/electron-vite, benchmark 87.7)
- Electron Forge "Why Forge" (Forge vs Builder philosophy) — https://www.electronforge.io/core-concepts/why-electron-forge (HIGH)
- chokidar repo (v5 ESM-only, Node 20 min) — https://github.com/paulmillr/chokidar (HIGH)
- utilityProcess (why not for external binaries) — https://www.electronjs.org/docs/latest/api/utility-process (HIGH)
- npm registry version checks (electron 42.4.1, electron-vite 5.0.0, react 19.2.7, chokidar 5.0.0, electron-builder 26.15.3, zustand 5.0.14, electron-store 11.0.2, tailwindcss 4.3.1, typescript 6.0.3) — verified via `npm view` 2026-06-21 (HIGH)
