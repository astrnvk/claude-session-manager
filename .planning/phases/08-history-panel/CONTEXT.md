# Phase 8 Context — History Panel

## Goal (from ROADMAP.md)

Give the user a record of past runs and the ability to read any past step's log.

## Requirements

- **HIST-01**: User can see a list of past pipeline runs
- **HIST-02**: User can view the log of any past step from a previous run (reads stepNN.log files)

## Locked Decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | History location: `<userData>/history/<run-id>/` — one directory per past run | Phase 7 already established userData persistence pattern |
| 2 | Run-id format: `<startedAt-ISO>_<pid>` (e.g. `2026-06-22T14-30-00_5432`) — ISO has colons replaced with `-` for Windows filename safety | Unique, sortable, human-readable |
| 3 | Each run dir contains: `meta.json` (LastRun + endedAt + exitCode) + `logs/stepNN.log` files (copied verbatim) | Self-contained run snapshot; safe to delete dir individually |
| 4 | App-side per-run archiving (NOT a run.ps1 change) — on each new pipelineStart, the previous `C:/tmp/autopilot/logs/` directory is moved to history before run.ps1 overwrites it | Preserves PROJECT.md constraint: do not change pipeline format |
| 5 | Archive timing: archive happens INSIDE the pipelineStart handler, BEFORE pm.start — atomic enough; if the move fails, log warning and continue | Avoid losing prior run's logs if user clicks Start quickly |
| 6 | Log files read lazily — main exposes `history:listRuns` and `history:readStepLog(runId, stepNo)`; renderer fetches on click, not eagerly | Bound renderer memory; per ROADMAP Pitfall 8 |
| 7 | Log file read uses `fs.readFileSync` with `{ encoding: 'utf8' }` — small files (< 1MB typical) so sync is fine; if file > 5MB, return truncated tail + warning | Simplicity; Phase 8 is not a log viewer for huge files |
| 8 | History list: sorted by startedAt DESC (most recent first); shows runId, startedAt, exitCode, step count | Standard list UX |
| 9 | No size cap / no auto-cleanup in v1 — user can manually delete `<userData>/history/<run-id>/` dirs | Don't accidentally lose data; Phase 8 is read-only history |
| 10 | History panel: a new top-level renderer component `HistoryPanel.tsx`, mounted below QueuePanel in App.tsx; collapsible to save space | Mirrors existing component pattern |
| 11 | Step log viewer: simple modal-less inline pane (clicking a step row reveals the log inline beneath it); no new modal library | No new dependencies |
| 12 | When pipeline is RUNNING, the history panel is read-only (current run is not yet archived); show "(current run in progress)" pseudo-entry at top | Honest UX — don't hide the current run from history |

## Wave Structure

| Wave | Plan | What it builds | Depends on |
|------|------|----------------|------------|
| 1 | 08-01 | `history-store.ts` (pure logic + fs helpers) + IPC contract (history:listRuns, history:readStepLog) | — |
| 2 | 08-02 | Main wiring — archive prior `C:/tmp/autopilot/logs/` on pipelineStart, register handlers, hook ProcessManager exit to write meta.json | 08-01 |
| 3 | 08-03 | Renderer — HistoryPanel.tsx + StepLogViewer (inline), App.tsx mount | 08-01 + 08-02 |

## File Scope

### NEW

| File | Purpose |
|------|---------|
| `src/main/history-store.ts` | List runs from history dir; read step logs; archive prior logs/ on pipelineStart |
| `src/main/history-store.test.ts` | vi.mock('node:fs') unit tests |
| `src/renderer/src/components/HistoryPanel.tsx` | Renderer list view |
| `src/renderer/src/components/HistoryPanel.css` | Styles |

### MODIFIED

| File | Why |
|------|-----|
| `src/shared/ipc.ts` | Add 2 channels (`history:listRuns`, `history:readStepLog`) + types + 2 Api methods |
| `src/shared/ipc.test.ts` | Channel-name + Api-signature asserts |
| `src/preload/index.ts` | 2 invoke wrappers |
| `src/main/index.ts` | Instantiate HistoryStore; archive in pipelineStart; write meta.json on exit; register handlers |
| `src/renderer/src/App.tsx` | Mount `<HistoryPanel />` |

## Out of Scope (deferred)

- Auto-cleanup of old history (manual delete for v1)
- Log search / filter inside step logs (just raw text in v1)
- Export run as zip
- Resume from a past run (Phase 9+)

## Key Risks (mitigated)

1. **logs/ dir doesn't exist on first run** — archive helper checks `existsSync` before move; no-op if missing.
2. **Move fails (file in use, permissions)** — archive returns `{ok:false, reason}` and main logs to console; pipelineStart proceeds anyway (don't block user).
3. **Reading a huge log file blocks main thread** — readFileSync with size check; if `statSync(path).size > 5MB`, read only the last 5MB (tail).
4. **runId path traversal** — main validates `runId` against `/^[A-Za-z0-9\-_T:]+$/` (ISO chars only) before joining to history dir.
5. **stepNo path traversal** — main validates `stepNo` is `Number.isInteger(stepNo) && stepNo >= 1`.
6. **Disk fills up over many runs** — accept for v1; user controls cleanup. Document the path in HistoryPanel UI.

## Verification

- Unit: `vitest run src/main src/shared` — 279+N tests pass
- Typechecks: both clean
- Manual (deferred — no live desktop): run pipeline twice, confirm `<userData>/history/<runId>/logs/stepNN.log` exists; open HistoryPanel, click a step, see log content.
