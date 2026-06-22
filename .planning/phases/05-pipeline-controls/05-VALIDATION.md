---
phase: 5
slug: pipeline-controls
status: draft
nyquist_compliant: true
wave_0_complete: false
created: 2026-06-22
---

# Phase 5 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Grounded in `05-RESEARCH.md` → "## Validation Architecture" (HIGH confidence).
> Strategy: **pure-logic-dominant** — all behavior is unit-testable under the existing
> Vitest `node` environment; live windowed-Electron behavior is the only manual gate
> (deferred in this headless session, per the run.ps1 headless contract).

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 3.2.6 `[VERIFIED: package.json]` |
| **Config file** | `vitest.config.ts` — single project, `environment: 'node'`, `include: ['src/shared/**/*.test.ts', 'src/main/**/*.test.ts']` `[VERIFIED]` |
| **Quick run command** | `npx vitest run src/shared/pipeline-state.test.ts src/shared/stdout-parser.test.ts src/main/process-manager.test.ts` |
| **Full suite command** | `npm test` (`vitest run`) |
| **Type gate** | `npm run typecheck` (node tsc + web tsc) `[VERIFIED: package.json]` |
| **Estimated runtime** | ~3 seconds (node-only, no jsdom, no spawned processes) |

> Renderer (`src/renderer/**`) is intentionally **out of test scope** — no jsdom env by design
> (see prior phases). React components are verified manually. This is headless-compatible: all
> Phase 5 *logic* lives in `src/shared` (pure reducers/parser) and `src/main` (process manager +
> IPC handlers), both covered by the node env.

---

## Sampling Rate

- **After every task commit:** Run the **quick run command** above + `npm run typecheck`
  (the executor's per-task `tsc --noEmit` gate already exists in `steps.txt` L92).
- **After every plan wave:** Run `npm test` (full suite) — must be green.
- **Before `/gsd-verify-work`:** Full suite green **AND** the Manual-Only integration checklist
  executed once on a real Windows desktop (or honestly marked DEFERRED if no live run is possible).
- **Max feedback latency:** ~5 seconds (quick run + typecheck).

> Sampling continuity holds: every implementation task below has an automated verify; there is no
> run of 3+ consecutive tasks relying solely on manual checks.

---

## Per-Task Verification Map

> Task IDs are provisional (planner assigns final NN-NN). Each row pins a Phase-5 behavior to its
> automated check. Threat refs use ASVS V5 (input validation) — the only relevant category here
> (no auth/session/crypto surface; see RESEARCH A4).

| # | Requirement | Threat Ref | Secure / Correct Behavior | Test Type | Automated Command | File |
|---|-------------|------------|---------------------------|-----------|-------------------|------|
| V-01 | CTRL-01 | — | `buildArgs({startAt:N,workDir,gitCommit})` emits discrete argv items (`-StartAt`,`N`,`-WorkDir`,…), no shell metachars / no string concat | unit (pure) | `npx vitest run src/main/process-manager.test.ts` | exists; extend |
| V-02 | CTRL-01 | ASVS V5.1 | StartAt/N validation: accept int `1..total`; reject NaN, ≤0, float, > total | unit (pure) | quick run | new validator/handler test |
| V-03 | CTRL-01 | ASVS V5.1 | `pipeline:start` handler clears any stale `PAUSE` sentinel and validates opts before spawn | unit (mock `node:fs` + pm) | quick run | new main test |
| V-04 | CTRL-01 | — | Double-start guard returns `{ok:false}` when already running | unit | `process-manager.test.ts` (exists ~L209) | exists |
| V-05 | CTRL-02 | — | `stop` issues `taskkill /PID <pid> /T /F`, race-safe (no throw if already exited) | unit (mock exec) | `process-manager.test.ts` (exists ~L124-168) | exists |
| V-06 | CTRL-02 | — | `reducePipeline` keeps user-stop intent (`stopping`) and does NOT clobber to `error` on the resulting exit | unit (pure) | `npx vitest run src/shared/pipeline-state.test.ts` | extend |
| V-07 | CTRL-03 | ASVS V5.3 | `pause` handler writes the `PAUSE` sentinel to the **hardcoded** path only (no caller-supplied path) | unit (mock `node:fs`) | quick run | new main test |
| V-08 | CTRL-03 | — | `parseLine` recognizes `"Paused by request before step N"` → `{kind:'paused',step:N}` and does NOT also match `RE_STOPPING` | unit (pure) | `npx vitest run src/shared/stdout-parser.test.ts` | extend |
| V-09 | CTRL-03 | — | `reducePipeline` `paused` event → `status:'paused'`, `current:N` | unit (pure) | `pipeline-state.test.ts` | extend |
| V-10 | CTRL-03 | — | After `paused`, the trailing clean exit-0 ("Pipeline complete.") keeps `status:'paused'` (does not flip to `idle`/`error`) | unit (pure) | `pipeline-state.test.ts` | extend |
| V-11 | CTRL-04 | — | `reduceQueue` on `loaded{startAt:N}` marks rows `1..N-1` as `skipped` (restart visual); N is 1-based `execIndex` | unit (pure) | `npx vitest run src/shared/queue-state.test.ts` | exists `[VERIFIED: queue-state.ts:49-61]` |
| V-12 | CTRL-04 | ASVS V5.1 | Restart composes stop → respawn with `-StartAt N`; N validated identically to V-02 | unit (pure + mock) | quick run | new/extend |

*Status legend: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky — all ⬜ at plan time.*

---

## Wave 0 Requirements

No framework install needed — Vitest + node env already cover `src/shared/**` and `src/main/**`
`[VERIFIED]`. Wave 0 here = test-surface extensions the planner must schedule **before or alongside**
the implementing task (so each behavior lands red-then-green):

- [ ] Extend `src/shared/stdout-parser.test.ts` — `paused` marker recognition + non-collision with `RE_STOPPING` (V-08).
- [ ] Extend `src/shared/pipeline-state.test.ts` — `paused` case (V-09), exit-after-pause persistence (V-10), and `stopping`-intent preservation (V-06).
- [ ] New `src/main/*` test for the `pause` handler (mock `node:fs`) — sentinel-to-hardcoded-path only (V-07).
- [ ] New `src/main/*` test for `pipeline:start` stale-`PAUSE` clear + opts validation (V-03).
- [ ] Add/extend `startAt`/N bounds validation test (V-02) — colocated with whichever module owns the validator (shared validator if extracted, else the main handler test).

*`src/shared/queue-state.test.ts` (V-11), `src/main/process-manager.test.ts` (V-01/04/05) already exist — extend in place, no new infrastructure.*

---

## Manual-Only Verifications

These require a live windowed Electron session + a real `run.ps1` execution — **not runnable in this
headless session** (no display server, no live pipeline). They are the phase-gate integration check;
mark DEFERRED honestly if no interactive Windows desktop is available at verify time.

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Start spawns `powershell`; RUNNING pill + "Loaded N step(s)" appears in live pane | CTRL-01 | Needs window + live spawn | `npm run dev`, click Start, observe StatusBar + live pane |
| After Stop, orphan-check returns ZERO leftover claude/node/powershell rows | CTRL-02 | Needs live process tree | Run `Get-CimInstance Win32_Process` audit (see RESEARCH); confirm no autopilot-tied rows |
| Stop mid-step terminates ~1s; pill shows Stopping→Stopped (not crash-Error) | CTRL-02 | Needs live step | Start a real step, click Stop, watch pill |
| Pause lets current step finish, then run.ps1 prints "Paused by request before step N", exits 0; pill shows PAUSED | CTRL-03 | Needs multi-step live run | Start multi-step run, click Pause mid-step, wait for step end |
| Resume/Restart from step N respawns with `-StartAt N`; rows `1..N-1` show `skipped` | CTRL-03 + CTRL-04 | Needs live respawn | Click Resume/Restart, observe new run + greyed rows |
| Restart-from-step K (QueuePanel row) greys `1..K-1` and begins at K | CTRL-04 | Needs window interaction | Pick a QueuePanel row, Restart, observe |

---

## Validation Sign-Off

- [x] All tasks have an `<automated>` verify or a Wave 0 test dependency (Per-Task Verification Map).
- [x] Sampling continuity: no 3 consecutive tasks without automated verify (every CTRL-* behavior has a unit check).
- [x] Wave 0 covers all MISSING test references (5 extensions/new tests enumerated above).
- [x] No watch-mode flags (all commands use `vitest run`, not `vitest`/`--watch`).
- [x] Feedback latency < 5s (node-only quick run + typecheck).
- [x] `nyquist_compliant: true` set in frontmatter.

**Approval:** pending
