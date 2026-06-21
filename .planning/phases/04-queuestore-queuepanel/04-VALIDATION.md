---
phase: 4
slug: queuestore-queuepanel
status: draft
nyquist_compliant: true
wave_0_complete: false
created: 2026-06-21
---

# Phase 4 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Phase 4 is **pure-logic-dominant** in exactly the Phase 3 mould: the file parser
> (`steps-parser.ts`) and the per-step status reducer (`queue-state.ts`) are
> deterministic, side-effect-free functions FULLY unit-testable under the existing
> `node` vitest env. The main-owned host (`queue-store.ts`) is unit-tested with an
> injected `send` sink and a `vi.mock`-ed `node:fs` — the SAME way Phase 3 unit-tested
> `pipeline-tracker.ts` (capturing-`send` spy + line feed). Both requirements
> (MONITOR-03 per-step status, QUEUE-01 lossless list) reduce to headless unit
> assertions. The only non-headless surface is the `QueuePanel.tsx` React view — there
> is **no jsdom env configured** (`vitest.config.ts` is a single `environment: 'node'`
> project whose include globs cover `src/shared/**` + `src/main/**` but NOT
> `src/renderer/**`), so the component itself is verified manually/visually, NOT by a
> DOM-render test. This is by design — exactly as Phase 3 treated `StatusBar.tsx`.
>
> **LOCKED (supersedes ROADMAP):** there is NO chokidar / `fs.watch` / `state/*.DONE`.
> "Done" is verified purely by asserting `reduceQueue` maps the REUSED `parseLine`'s
> `committed`/`noChanges` events to per-step `done`. There is no file-watch to test —
> the single disk read is `readFileSync` of `steps.txt` on pipeline start, mocked in the
> `queue-store` unit test.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 3.2.6 (already present; `npm test` → `vitest run`) |
| **Config file** | `vitest.config.ts` — `include: ['src/shared/**/*.test.ts', 'src/main/**/*.test.ts']`, `environment: 'node'` (covers BOTH new shared units AND the main-side `queue-store.test.ts` with NO config edit; renderer is deliberately NOT included → `QueuePanel.tsx` is manual-only) |
| **Quick run command** | `node node_modules/vitest/vitest.mjs run src/shared/steps-parser.test.ts src/shared/queue-state.test.ts` |
| **Full suite command** | `node node_modules/vitest/vitest.mjs run src/main src/shared` |
| **Pure units (unit-testable)** | `src/shared/steps-parser.ts` (`parseSteps`) + `src/shared/queue-state.ts` (`reduceQueue`/`seedQueue`/`initialQueueState`) — no electron/fs import; run under `node` env |
| **Main host (unit-testable, mocked fs)** | `src/main/queue-store.ts` — injected `send` sink + `vi.mock('node:fs')`-stubbed `readFileSync`; mirrors how Phase 3 unit-tested `pipeline-tracker.ts` with a capturing send spy |
| **Manual-only (no jsdom)** | `src/renderer/src/components/QueuePanel.tsx` — verified via `npm run dev`, mirroring Phase 3's `StatusBar.tsx` |
| **Type gates (DUAL)** | `npx tsc --noEmit -p tsconfig.node.json` (shared + main + preload) **and** `npx tsc --noEmit -p tsconfig.web.json` (renderer + `QueuePanel.tsx`/`App.tsx`) |
| **Estimated runtime** | ~10–20 seconds (unit + dual tsc) |

> **Phase 3 precedent followed:** Phase 3 DID unit-test its main-owned host
> (`pipeline-tracker.ts`, optional `pipeline-tracker.test.ts`) via a fake-`send` feed
> rather than via full integration. Phase 4 follows that precedent: `QueueStore` is
> unit-tested with a capturing `send` spy + a mocked `node:fs`, NOT deferred to the
> manual end-to-end check. The manual check exists only for the React render surface.

---

## Sampling Rate

> **Nyquist framing.** The "signal" is the per-step status machine: a set of discrete
> state transitions driven by distinct `ParseEvent` kinds. Each executable step moves
> through `pending → running → done` (the happy path), with branch transitions
> `pending → skipped` (pre-`startAt`) and `running → error` (`stopping` / non-zero
> `exit`). The Nyquist rate here means: **every distinct event kind that changes state
> must have ≥1 test**, and the execIndex-alignment invariant (stdout `step N` ↔ the
> `QueueStep` whose `execIndex === N`) must be sampled too. Under-sampling (e.g. testing
> `committed → done` but never `noChanges → done`, or never the `exit 0` no-op) would
> alias a broken transition as "passing". The planned tests sample ALL of them — see the
> "signal" enumeration in the Per-Task Verification Map.

- **After every task commit:** `npx tsc --noEmit -p tsconfig.node.json` + quick Vitest run on the touched pure unit (`steps-parser.test.ts` and/or `queue-state.test.ts`).
- **After every plan wave:** Full suite (`run src/main src/shared`) + BOTH tsc gates (node + web — the web gate is what compiles `QueuePanel.tsx`/`App.tsx`).
- **Before `/gsd-verify-work`:** Full suite green AND both tsc gates clean AND the manual `npm run dev` checkpoint (Task 4 in 04-02-PLAN): QueuePanel lists all 27 executable rows pending; trigger a `-DryRun`/real run and watch rows transition pending→running→done; confirm exec 8 = `/gsd-plan-phase 4`; reload the renderer mid-run and confirm state is restored from main (not reset to pending).
- **Max feedback latency:** ~30 seconds (automated). The visual-color / row-transition / reload-survival checks are manual/observed (see Manual-Only Verifications).

---

## The "signal" — every state-changing transition that MUST be sampled (Nyquist enumeration)

| Event kind (from REUSED `parseLine`) | Transition it drives | Sampled by |
|---|---|---|
| `step{current}` | step `current` → **running** | `queue-state.test.ts` (step→running by execIndex) + `queue-store.test.ts` (`=== [2/3] … ===` → exec-2 running) |
| `committed{step}` | step `step` → **done** | `queue-state.test.ts` (committed→done) + `queue-store.test.ts` (`Committed step 2.` → exec-2 done) |
| `noChanges{step}` | step `step` → **done** | `queue-state.test.ts` (noChanges→done) + `queue-store.test.ts` (`Step 1 made no file changes…` → exec-1 done) |
| `loaded{startAt}` | steps with execIndex `< startAt` → **skipped** | `queue-state.test.ts` (loaded{startAt:4} → exec 1,2,3 skipped) |
| `stopping` | current running step → **error** | `queue-state.test.ts` (stopping→error) |
| `exit{code≠0}` | current running step → **error** | `queue-state.test.ts` (exit≠0→error) + `queue-store.test.ts` (onExit(1) → running step error) |
| `exit{code=0}` / `complete` | **no per-step change** (unreached STAY pending) | `queue-state.test.ts` (exit0/complete no-op; unreached pending) — the most-likely-to-be-wrong arm |
| (any) → **no change** | reducer returns SAME reference | `queue-state.test.ts` (`reduceQueue(s,e) === s`) + `queue-store.test.ts` (duplicate `committed` → exactly ONE `send`) |
| **execIndex alignment** | stdout `step N` ↔ `QueueStep.execIndex === N` | `steps-parser.test.ts` real-file fixture (27 executable; exec 8 = physical line 79) + `queue-store.test.ts` (`[2/3]` lights exec 2, not physical line 2) |

All nine rows have ≥1 named test → the status machine is sampled at (≥) the Nyquist rate. The `model`/`shell`/`limit` events are explicitly the *ignored* (no-status) arms and are covered by the same-reference no-op assertion.

---

## Per-Task Verification Map

> Task IDs reconciled against `04-01-PLAN.md` (Wave 1, pure core + additive IPC) and
> `04-02-PLAN.md` (Wave 2, main host + preload + renderer). Every `must_have` truth from
> both plans maps to a verification method below. The #1 correctness invariant — stdout
> `step N` ↔ Nth executable `QueueStep.execIndex` — has an explicit, named pin
> (real-file fixture: 27 executable, exec 8 = physical line 79). Renderer-only behaviors
> (distinct colors, pulse, reload repaint) are in Manual-Only Verifications, but their
> underlying LOGIC (lossless model, per-step status, main-owned state via `getQueue`) is
> unit-tested in the pure + host layers.

| Task ID | Plan | Wave | Requirement | Secure Behavior (must_have truth) | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|-----------------------------------|-----------|-------------------|-------------|--------|
| 04-01-T1 | 01 | 1 | QUEUE-01 | `parseSteps` LOSSLESS: every physical line preserved; `map(s=>s.raw).join('\n')+'\n'` round-trips the BOM-stripped input | unit | `node node_modules/vitest/vitest.mjs run src/shared/steps-parser.test.ts` | ❌ W0 | ⬜ pending |
| 04-01-T1 | 01 | 1 | QUEUE-01 | **execIndex invariant (#1):** ONLY executable lines get a 1-based execIndex; real file → 27 executable, exec 8 = physical line 79 | unit (real-file fixture pin) | `node node_modules/vitest/vitest.mjs run src/shared/steps-parser.test.ts` | ❌ W0 | ⬜ pending |
| 04-01-T1 | 01 | 1 | QUEUE-01 | classify model/shell/plain/comment/blank; task line containing `===` stays ONE plain step (no false split) | unit | `node node_modules/vitest/vitest.mjs run src/shared/steps-parser.test.ts` | ❌ W0 | ⬜ pending |
| 04-01-T1 | 01 | 1 | QUEUE-01 | BOM strip (leading `﻿#…` = comment, count stays 27 not 28); CRLF tolerance; trailing-newline → no phantom blank | unit | `node node_modules/vitest/vitest.mjs run src/shared/steps-parser.test.ts` | ❌ W0 | ⬜ pending |
| 04-01-T2 | 01 | 1 | MONITOR-03 | `reduceQueue`: `step`→running, `committed`/`noChanges`→done by execIndex; `loaded{startAt}`→earlier skipped | unit | `node node_modules/vitest/vitest.mjs run src/shared/queue-state.test.ts` | ❌ W0 | ⬜ pending |
| 04-01-T2 | 01 | 1 | MONITOR-03 | `stopping`/`exit≠0`→current running step error; `exit0`/`complete`→NO per-step change (unreached STAY pending) | unit | `node node_modules/vitest/vitest.mjs run src/shared/queue-state.test.ts` | ❌ W0 | ⬜ pending |
| 04-01-T2 | 01 | 1 | MONITOR-03 | precedence error>done>running>skipped>pending; no done→running regress; duplicate `committed` idempotent; same-ref-when-unchanged (`reduceQueue(s,e)===s`) | unit (reference-equality) | `node node_modules/vitest/vitest.mjs run src/shared/queue-state.test.ts` | ❌ W0 | ⬜ pending |
| 04-01-T2 | 01 | 1 | QUEUE-01/MONITOR-03 | `reduceQueue` consumes the SAME `ParseEvent` union (`import type … from './stdout-parser'`) — no second live parser | unit + tsc(node) | `npx tsc --noEmit -p tsconfig.node.json` | ❌ W0 | ⬜ pending |
| 04-01-T2 | 01 | 1 | QUEUE-01/MONITOR-03 | IPC extended ADDITIVELY: `queueGet`/`queueChanged` channels, `QueueStep`/`QueueState` types, `getQueue`/`onQueue` Api; Phase 3 contract unchanged | unit (`ipc.test.ts`) + tsc(node+web) | `npx tsc --noEmit -p tsconfig.web.json` | ❌ W0 | ⬜ pending |
| 04-02-T1 | 02 | 2 | MONITOR-03 | `QueueStore.reset()` `readFileSync`→`seedQueue` (mocked fs, all pending); missing/unreadable → `initialQueueState`, NO throw (graceful degradation) | unit (mocked `node:fs`) | `node node_modules/vitest/vitest.mjs run src/main/queue-store.test.ts` | ❌ W0 | ⬜ pending |
| 04-02-T1 | 02 | 2 | MONITOR-03 | **execIndex alignment end-to-end:** `onLine('=== [2/3] … ===')` lights exec-2 (NOT physical line 2); `Committed step 2.`→exec-2 done | unit | `node node_modules/vitest/vitest.mjs run src/main/queue-store.test.ts` | ❌ W0 | ⬜ pending |
| 04-02-T1 | 02 | 2 | MONITOR-03 | ref-dedupe: feeding the SAME `committed` line twice → exactly ONE `send(queueChanged, …)`; `onExit≠0`→running step error | unit (send-spy call count) | `node node_modules/vitest/vitest.mjs run src/main/queue-store.test.ts` | ❌ W0 | ⬜ pending |
| 04-02-T2 | 02 | 2 | MONITOR-03/QUEUE-01 | `QueueStore` wired into the EXISTING `send()` seam (stdout guard) + `ipcMain.handle(queueGet)` + `queueStore.reset()` on start; Phase 3 wiring + `webPreferences` untouched | tsc(node) + full suite | `node node_modules/vitest/vitest.mjs run src/main src/shared` | ❌ W0 | ⬜ pending |
| 04-02-T2 | 02 | 2 | MONITOR-03/QUEUE-01 | preload exposes `getQueue`/`onQueue` over contextBridge reusing `sub<T>`; no fs/ipcRenderer/Node reaches renderer | tsc(node) | `npx tsc --noEmit -p tsconfig.node.json` | ❌ W0 | ⬜ pending |
| 04-02-T3 | 02 | 2 | QUEUE-01/MONITOR-03 | `QueuePanel.tsx` renders only executable steps (execIndex != null) in order, per-status visuals; pull-on-mount-then-subscribe; mounted below `<StatusBar/>` | tsc(web) + MANUAL (no jsdom) | `npx tsc --noEmit -p tsconfig.web.json` | ❌ W0 | ⬜ pending |
| 04-02-T4 | 02 | 2 | MONITOR-03/QUEUE-01 | end-to-end visual: real 27-step run, rows transition pending→running→done; reload survives; exec 8 = `/gsd-plan-phase 4` | MANUAL (`npm run dev`) | (manual — see Manual-Only Verifications) | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky · ❌ W0 = file created in Wave 0/this phase (does not exist at plan time)*

---

## Wave 0 Requirements

> Phase 4 has no separate "Wave 0 stub" step — like Phase 3, the parser + reducer + host
> + IPC extension + component are all NEW files created by the phase's own waves. The
> entries below enumerate every MISSING reference the phase must create, so the checker
> can confirm each exists and is exercised.

- [ ] `src/shared/steps-parser.ts` + `src/shared/steps-parser.test.ts` (NEW, Wave 1) — lossless `parseSteps(text) → QueueStep[]`; execIndex ONLY on executable lines mirroring run.ps1 L93-94; classify model/shell/plain/comment/blank; BOM strip via the REUSED `stripBom` (count stays 27, NOT 28); CRLF tolerance (`/\r?\n/`); trailing-newline → no phantom blank; task line containing `===` stays one plain step. **Real-file fixture test pins executable count === 27 AND the execIndex===8 step has lineNo===79** (the stdout-N ↔ execIndex invariant). No electron/`node:fs` import (pure, node env).
- [ ] `src/shared/queue-state.ts` + `src/shared/queue-state.test.ts` (NEW, Wave 1) — `initialQueueState`, `seedQueue(steps)`, pure `reduceQueue(state, event)` consuming the SAME `ParseEvent` union from `./stdout-parser` (NO second live parser, NO `Date.now()`). Maps `step`→running, `committed`/`noChanges`→done, `loaded{startAt}`→earlier skipped, `stopping`/`exit≠0`→running-step error, `exit0`/`complete`→NO per-step change (unreached stay pending). Precedence error>done>running>skipped>pending; no done→running regress; duplicate `committed` idempotent; returns SAME reference on no-op (so the host can skip a redundant push).
- [ ] `src/shared/ipc.ts` (EDIT, additive) — `QueueStepKind`/`QueueStepStatus`/`QueueStep`/`QueueState` types, `queueGet` (`'queue:get'`) / `queueChanged` (`'queue:changed'`) channels, `getQueue`/`onQueue` `Api` methods. `src/shared/ipc.test.ts` (EDIT) — channel-name assertions + `expectTypeOf` Api-signature checks mirroring the existing Phase 3 tests. Nothing in the Phase 3 contract changes.
- [ ] `src/main/queue-store.ts` + `src/main/queue-store.test.ts` (NEW, Wave 2) — main-owned host mirroring `PipelineTracker`: `constructor(send)`, `get()`, `reset()` (`readFileSync` `steps.txt` → `seedQueue`, try/catch → `initialQueueState`, NO throw), `onLine`/`onExit`, `apply` with `next === this.state` ref-dedupe pushing `queueChanged`. Test uses `vi.mock('node:fs')` + a capturing `send` spy (the Phase 3 fake-send precedent).
- [ ] `src/main/index.ts` (EDIT, additive) — instantiate `new QueueStore(send)` beside the tracker; feed `queueStore.onLine`/`onExit` on the EXISTING `send()` stdout/exit guard; `queueStore.reset()` in the `pipelineStart` handler beside `tracker.reset()`; `ipcMain.handle(IpcChannels.queueGet, …)`. `webPreferences` + Phase 3 channels untouched.
- [ ] `src/preload/index.ts` (EDIT, additive) — `getQueue` (invoke) + `onQueue` (via existing `sub<T>`); `type QueueState` added to the ipc import. contextBridge/`index.d.ts` untouched.
- [ ] `src/renderer/src/components/QueuePanel.tsx` + `QueuePanel.css` (NEW) + `src/renderer/src/App.tsx` (EDIT) — mount below `<StatusBar/>`. NOT unit-tested (no jsdom env). Reuses `--sb-*` tokens.
- [ ] Framework install: NONE — vitest, react, electron all already present; **no new dependencies**. Specifically NO chokidar / `fs.watch` / `state/*.DONE` (CONTEXT criterion 3 supersedes ROADMAP).

---

## Manual-Only Verifications

> The `QueuePanel.tsx` render surface has no jsdom env, so its visual behaviors are
> observed via `npm run dev` (04-02-PLAN Task 4, a blocking human-verify checkpoint).
> Each item's underlying LOGIC is already unit-tested in the pure/host layers; only the
> on-screen rendering and the live Electron round-trip are manual. Items are drawn from
> 04-UI-SPEC §12 (the QueuePanel manual-verification checklist) plus the end-to-end run.

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Per-step status shows DISTINCT colors+glyphs (pending `○` dim / running `●` green pulse / done `✓` green / error `✕` red / skipped dim+strikethrough) | MONITOR-03 (visual) | Hue + glyph + pulse are rendered properties; the `status` value is unit-tested, the rendered appearance is not | `npm run dev`; load `steps.txt` then run a `-DryRun`/real pipeline; observe each status renders with its distinct glyph AND a non-color cue (glyph/strikethrough), per UI-SPEC §5 |
| End-to-end: real 27-step pipeline in dryRun — rows transition pending→running→done as `=== [N/27] ===` / `Committed step N.` print | MONITOR-03 + QUEUE-01 (integration) | Requires a live run.ps1 spawn feeding real stdout through the whole main→IPC→renderer path | Start the pipeline; watch the running row advance and each row flip to `✓` on its `Committed step N.`; confirm the running row matches StatusBar's `[i/N]` |
| execIndex alignment ON SCREEN: the row that lights up is the Nth EXECUTABLE step, not physical line N | MONITOR-03 (#1 invariant, visual) | The fixture test pins exec 8 = line 79 in logic; confirming the SAME row lights live closes the loop | Before start, spot-check exec step 8 reads `/gsd-plan-phase 4`; during the run confirm `[8/27]` lights that row, not physical line 8 |
| Renderer reload mid-run repaints the SAME live statuses (state survives, not reset) | criterion 1 / main-owned SoT | Requires a live Electron window + `location.reload()`; main ownership is structurally unit-tested (`QueueStore.get()`), but the pull-on-mount repaint is observed live | During a run press Ctrl+R; QueuePanel must re-populate from `getQueue()` with current per-step statuses, NOT reset to all-pending |
| Skipped-prefix run (`Starting at M`, M>1) shows rows 1..M-1 dim+strikethrough `skipped` | MONITOR-03 (visual) | The `loaded{startAt}`→skipped mapping is unit-tested; the dim/strikethrough rendering is visual | Run with `-StartAt 3` (or simulate); rows 1–2 show the muted `skipped` treatment, row 3 onward run normally |
| Comments/blank lines are NOT shown as rows; displayed numbering is 1:1 with execIndex | QUEUE-01 (visual) | The lossless model keeps comments/blanks in main; the render-filter (`execIndex != null`) is a view concern | Confirm section-header comments + blanks do NOT appear; only the 27 executable rows show |
| Read-only: NO buttons/controls; reduced-motion disables the running pulse; scrolls within bounded `max-height` | MONITOR-03 (visual) | DOM presence of controls + the `prefers-reduced-motion` media query + scroll bounding are rendered/CSS properties | Confirm no `<button>`; set reduced-motion and confirm the dot is solid (no pulse); with 27 rows the list scrolls and does not push the log pane off-screen |
| Graceful degradation: missing `steps.txt` → empty/loading panel, no crash | MONITOR-03 (robustness) | The try/catch is unit-tested with a mocked fs; confirming the live app survives a real missing file is observed | Temporarily rename `steps.txt`, start: app must not crash; QueuePanel shows the empty placeholder |

---

## Dual tsc Gate

Both TypeScript project configs MUST pass `--noEmit` as part of validation — a renderer-only type error will NOT surface under the node config and vice-versa:

- `npx tsc --noEmit -p tsconfig.node.json` — compiles `src/shared/**` (parser, reducer, additive `ipc.ts`), `src/main/**` (`QueueStore`, `index.ts` wiring), `src/preload/**` (the `getQueue`/`onQueue` edit).
- `npx tsc --noEmit -p tsconfig.web.json` — compiles `src/renderer/**` (`QueuePanel.tsx`, `App.tsx` mount). This is the ONLY gate that type-checks the React component (which is otherwise manual-only).

Both gates run at every wave-merge and at the phase gate.

---

## Validation Sign-Off

- [ ] All tasks have an `<automated>` verify or a manual checkpoint (Task 4) with a documented gate
- [ ] Sampling continuity: no 3 consecutive tasks without an automated verify
- [ ] Wave coverage spans all MISSING references (steps-parser + queue-state + ipc extension + queue-store + preload + QueuePanel)
- [ ] Every state-changing transition in the "signal" enumeration has ≥1 named test (Nyquist rate met)
- [ ] The #1 invariant (stdout `step N` ↔ `execIndex === N`) has an explicit named pin (real-file fixture: 27 executable, exec 8 = line 79) AND an end-to-end host test (`[2/3]` lights exec 2)
- [ ] `exit0`/`complete` no-op (unreached stay pending) is explicitly asserted — NOT aliased
- [ ] No watch-mode flags (use `run`, not `--watch`)
- [ ] Feedback latency < 30s (automated); color/transition/reload visual checks are observed
- [ ] BOTH tsc gates (node + web) included in the wave-merge + phase gates
- [ ] NO chokidar / `fs.watch` / `state/*.DONE` anywhere; done verified via `reduceQueue(committed/noChanges)→done`
- [ ] `nyquist_compliant: true` set in frontmatter
- [ ] No new dependencies introduced (pure logic + one main host + two IPC channels + one React component + one `readFileSync`)

**Approval:** pending
