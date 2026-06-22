# Phase 7 Context — Persistence + Orphan Detection

## Goal (from ROADMAP.md)

Make the app resilient across restarts and never leave invisible paid pipelines running — detect and recover orphaned `run.ps1` trees on launch.

## Requirements (Phase-level)

This is a **resilience** phase — no user-facing functional requirements. Success is measured by:

1. UI preferences and run/session metadata persist across app restarts (atomic temp+rename writes to `userData`)
2. On launch, the app detects an orphaned `run.ps1` process tree from a prior session and offers to reattach (tail state) or stop it
3. Closing the window does not silently leave `claude`/`node` grandchildren running

## Locked Decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | Persistence location: `app.getPath('userData')` | Electron convention; survives upgrade reinstalls |
| 2 | Persistence format: JSON files (one per concern: `prefs.json`, `last-run.json`) | Simple; human-debuggable; atomic via temp+rename |
| 3 | Atomic write pattern: `writeFileSync(`${path}.tmp`, json); renameSync(...)` | Same pattern as steps-writer.ts (Phase 6 proven) |
| 4 | Last-run metadata fields: `{ pid: number, startedAt: ISO, startAt: number\|null, workDir: string\|null }` | Just enough to identify and reattach |
| 5 | Orphan detection: on `app.whenReady`, read `last-run.json`; if pid present, use Windows `tasklist /FI "PID eq N"` (or `process.kill(pid, 0)` for liveness check) | Avoids spawning powershell just to probe |
| 6 | Orphan recovery UX: native dialog with 3 options — "Reattach (kill, keep history)", "Kill tree", "Ignore (assume dead)" | Plain dialogs; no custom modal renderer |
| 7 | `before-quit` already calls `pm.stop()` — Phase 7 adds `last-run.json` cleanup to that path | Already half-wired; small addition |
| 8 | Renderer prefs (window position, future tunables): persisted via `prefs.json`, loaded synchronously at app-ready (before window create) | Window position is the only current pref |
| 9 | Reattach in v1 = "Kill tree" (no tail/restart) — no PID inheritance is possible across process boundaries | Honest UX; reattach-with-tail deferred to v2 |
| 10 | No new npm dependencies; only `node:fs`, `node:path`, Electron `app.getPath`, native `dialog`, child_process `exec` for taskkill | Discipline preserved |
| 11 | All persistence I/O lives in `src/main/persistence.ts` module; injected into ProcessManager and main `index.ts` | Testable with vi.mock('node:fs') |
| 12 | Persistence writes must be debounced to avoid hammering disk on rapid state changes (e.g. window resize) | 500ms debounce window |

## Wave Structure

| Wave | Plan | What it builds | Depends on |
|------|------|----------------|------------|
| 1 | 07-01 | `persistence.ts` module — atomic JSON read/write, prefs schema, last-run schema | — |
| 2 | 07-02 | Main wiring — write last-run on spawn, clear on clean exit; orphan detection on app-ready; before-quit cleanup | 07-01 |
| 3 | 07-03 | Window-position persistence (renderer-related but main-owned: BrowserWindow position) | 07-01 |

Wave 3 is independent of Wave 2 (different concern) but depends on the same module, so it could run parallel with Wave 2.

## File Scope

### NEW

| File | Purpose |
|------|---------|
| `src/main/persistence.ts` | Atomic JSON read/write + last-run + prefs schemas |
| `src/main/persistence.test.ts` | vi.mock('node:fs') unit tests |
| `src/main/orphan-detect.ts` | `isPidAlive(pid)`, `killTree(pid)` (taskkill wrapper) |
| `src/main/orphan-detect.test.ts` | mock child_process.exec, assert taskkill `/T /F` arg shape |

### MODIFIED

| File | Why |
|------|-----|
| `src/main/index.ts` | Wire persistence + orphan detection at app-ready; cleanup on before-quit; load+save window position |
| `src/main/process-manager.ts` | Emit a callback after spawn (so main can write last-run.json with the new pid) |
| `src/main/process-manager.test.ts` | Cover the post-spawn hook |
| `src/main/index.pause.test.ts` | Verify orphan detection + persistence wiring in main (or new `src/main/index.persistence.test.ts`) |

## Out of Scope (deferred to later phases)

- **PID inheritance / true reattach** — process trees cannot be inherited across app restarts on Windows. Reattach in v1 = kill+restart. True reattach requires a separate supervisor daemon (out of scope).
- **History panel** (Phase 8) — persistence here only saves last-run.json; the full run history is Phase 8.
- **Resume toast** (Phase 9) — separate event hook.

## Key Risks (mitigated)

1. **Race between persistence write and process spawn** — write last-run.json AFTER `pm.start()` returns ok (so pid is known). If spawn fails, never write.
2. **Stale last-run.json from clean exit** — clear it in `child.on('close')` handler when exit code is 0/null and not user-killed.
3. **Orphan detection false positive (pid reused by unrelated process)** — check process name via `tasklist /FI "PID eq N" /FO CSV` includes `powershell.exe`; if not, treat as dead.
4. **Atomic write failure mid-rename** — same pattern as steps-writer; if rename fails after tmp write, leftover .tmp is harmless (overwritten next write).

## Verification

- Unit: `vitest run src/main src/shared` — 233+N tests pass
- Typecheck: both `tsconfig.node.json` and `tsconfig.web.json` clean
- Manual (deferred): kill app mid-run, restart, confirm dialog appears with correct PID and process name; click "Kill tree", confirm no leftover powershell/node processes.
