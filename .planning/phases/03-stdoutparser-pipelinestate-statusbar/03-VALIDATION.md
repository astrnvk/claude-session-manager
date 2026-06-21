---
phase: 3
slug: stdoutparser-pipelinestate-statusbar
status: draft
nyquist_compliant: true
wave_0_complete: false
created: 2026-06-21
---

# Phase 3 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Unlike Phase 2 (a spike with empirically-observable criteria), Phase 3 is
> **pure-logic-dominant**: the parser (`stdout-parser.ts`) and the state reducer
> (`pipeline-state.ts`) are deterministic, side-effect-free functions that are
> FULLY unit-testable under the existing `node` vitest env. All three monitor
> requirements (MONITOR-01/04/05) reduce to headless unit assertions. The only
> non-headless surface is the `StatusBar.tsx` React view — there is **no jsdom
> env configured** (`vitest.config.ts` is a single `environment: 'node'` project),
> so the component itself is verified manually/visually, NOT by a DOM-render test.
> This is by design: all testable logic lives in the pure shared units.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 3.2.6 (already present; `npm test` → `vitest run`) |
| **Config file** | `vitest.config.ts` — `include: ['src/shared/**/*.test.ts', 'src/main/**/*.test.ts']`, `environment: 'node'` (widened in Phase 2; covers all Phase 3 test placements with NO config edit) |
| **Quick run command** | `node node_modules/vitest/vitest.mjs run src/shared/stdout-parser.test.ts src/shared/pipeline-state.test.ts` |
| **Full suite command** | `node node_modules/vitest/vitest.mjs run src/main src/shared` |
| **Type gates** | `npx tsc --noEmit -p tsconfig.node.json` (main/preload/shared) + `npx tsc --noEmit -p tsconfig.web.json` (renderer + StatusBar) |
| **Estimated runtime** | ~10–20 seconds (unit + dual tsc) |

---

## Sampling Rate

- **After every task commit:** `npx tsc --noEmit -p tsconfig.node.json` + quick Vitest run on the touched pure unit (parser and/or reducer tests).
- **After every plan wave:** Full suite (`run src/main src/shared`) + BOTH tsc gates (node + web — the web gate is what compiles `StatusBar.tsx`).
- **Before `/gsd-verify-work`:** Full suite green AND both tsc gates clean AND a manual `npm run dev` smoke (StatusBar renders step/progress/status pill; trigger a `-DryRun` spawn and confirm the bar advances to Done; reload the renderer mid-run and confirm state is restored from main — criterion 4).
- **Max feedback latency:** ~30 seconds (automated). The reload-survival + visual-color checks are manual/observed (see Manual-Only Verifications).

---

## Per-Task Verification Map

> Task IDs are reconciled against the final `03-NN-PLAN.md` task breakdown.
> The pure parser + reducer cover MONITOR-01/04/05 headlessly. Renderer-only
> behaviors (distinct colors visible, countdown ticking on screen, reload
> restoring state visually) are in Manual-Only Verifications — but their
> underlying LOGIC (resumeAt capture, pct computation, state restore via
> `getPipelineState`) is unit-tested in the pure layer.

| Task ID | Plan | Wave | Requirement | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|-----------------|-----------|-------------------|-------------|--------|
| 03-xx | — | 0 | MONITOR-01/04/05 | N/A (Wave 0 stubs) | unit (stubs) | `node node_modules/vitest/vitest.mjs run src/shared` | ❌ W0 | ⬜ pending |
| 03-xx | — | 1 | MONITOR-01 | parser anchors markers; claude prose → null (no false advance) | unit | `node node_modules/vitest/vitest.mjs run src/shared/stdout-parser.test.ts` | ❌ W0 | ⬜ pending |
| 03-xx | — | 1 | MONITOR-01 | `=== [3/27] ===` → current=3,total=27,task; `Loaded N` → total | unit | `node node_modules/vitest/vitest.mjs run src/shared/pipeline-state.test.ts` | ❌ W0 | ⬜ pending |
| 03-xx | — | 1 | MONITOR-04 | idle→running→waiting→running→done/error machine; terminal sticky | unit | `node node_modules/vitest/vitest.mjs run src/shared/pipeline-state.test.ts` | ❌ W0 | ⬜ pending |
| 03-xx | — | 1 | MONITOR-05 | `Waiting 47 min` → resumeAt = now+47*60000 (now injected, deterministic) | unit | `node node_modules/vitest/vitest.mjs run src/shared/pipeline-state.test.ts` | ❌ W0 | ⬜ pending |
| 03-xx | — | 2 | MONITOR-01/04/05 | main owns state; `state:get` invoke is read-only; `state:changed` one-way push | unit (fake-send tracker) + tsc | `node node_modules/vitest/vitest.mjs run src/main src/shared` | ❌ W0 | ⬜ pending |
| 03-xx | — | 2 | MONITOR-01/04/05 | IPC contract extended additively; channel names + Api signatures asserted | unit (ipc.test) + tsc(web+node) | `npx tsc --noEmit -p tsconfig.web.json` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky · ❌ W0 = file created in Wave 0*

---

## Wave 0 Requirements

- [ ] `src/shared/stdout-parser.ts` + `src/shared/stdout-parser.test.ts` (NEW) — one case per marker (loaded, step, model, shell, committed, noChanges, limit, stopping, complete) + tolerance cases: leading-whitespace markers (`^\s*`), defensive ANSI-prefix strip, non-matching claude prose → `null`, greedy `===` inside task text, the indented `Usage limit hit …` line (run.ps1:241 has a 2-space indent).
- [ ] `src/shared/pipeline-state.ts` + `src/shared/pipeline-state.test.ts` (NEW) — full state machine; terminal stickiness (late `exit` cannot override done/error); exit-code disambiguation (0→done, ≠0→error); `resumeAt` absolute capture with INJECTED `now` (no `Date.now()` inside the reducer); waiting→running cleared on the next event of ANY kind (model/shell/committed/noChanges/step/complete), not just `step` (run.ps1 does NOT re-print the `===` header on retry — Pitfall 2).
- [ ] `src/shared/ipc.ts` (EDIT, additive) — `PipelineStatus`+`PipelineState` types, `pipelineStateGet`/`pipelineStateChanged` channels, 2 `Api` methods. `src/shared/ipc.test.ts` (EDIT) — channel-name assertions + `expectTypeOf` Api-signature checks mirroring the existing 12 tests.
- [ ] `src/main/pipeline-tracker.ts` + (optional) `src/main/pipeline-tracker.test.ts` (NEW) — host class holding `currentState`, `onLine`/`onExit`, pushing `state:changed` through the injected `send` sink; fake-send feed test asserts pushed payloads + `get()` snapshot.
- [ ] `src/main/index.ts` (EDIT) — wrap `send` to feed the tracker; `tracker.reset()` in the `pipelineStart` handler; `ipcMain.handle(IpcChannels.pipelineStateGet, …)`.
- [ ] `src/preload/index.ts` (EDIT, additive) — `getPipelineState` (invoke) + `onPipelineState`/`onStateChanged` (via existing `sub<T>`).
- [ ] `src/renderer/src/components/StatusBar.tsx` (NEW) + `src/renderer/src/App.tsx` (EDIT) — mount above the live pane. NOT unit-tested (no jsdom env).
- [ ] Framework install: NONE — vitest, react, electron all already present; **no new dependencies**.

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Status pill shows DISTINCT colors per state (idle/running/waiting/done/error) | MONITOR-04 (visual) | Color rendering is a visual property; logic (status value) is unit-tested but the rendered hue is not | `npm run dev`; trigger `-DryRun` spawn; observe pill cycles idle→running→done with visibly different colors + a non-color label/glyph cue |
| Countdown visibly ticks down each second while waiting | MONITOR-05 (visual) | `setInterval` + on-screen mm:ss is a DOM/timer effect; the `resumeAt - now` math is unit-tested but the on-screen tick is not | With a real (rate-limited) or simulated waiting state, observe `resume in mm:ss` decrement once per second and not drift after backgrounding |
| Renderer reload mid-run restores state from main | criterion 4 | Requires a live Electron window + `location.reload()`; state ownership is structurally unit-testable (tracker `get()`), but the pull-on-mount round-trip is observed live | During a `-DryRun`/real run, press Ctrl+R in the window; StatusBar must re-populate (step/status) from `getPipelineState()`, not reset to idle |
| Progress bar fill width matches step/total | MONITOR-01 (visual) | `pct` math is unit-testable; the rendered bar width is visual | Observe the bar fill advance as steps progress; at step N of N the bar is ~full |

---

## Validation Sign-Off

- [ ] All tasks have an `<automated>` verify or a Wave 0 dependency
- [ ] Sampling continuity: no 3 consecutive tasks without an automated verify
- [ ] Wave 0 covers all MISSING references (parser + reducer + tracker + ipc extension + StatusBar)
- [ ] No watch-mode flags (use `run`, not `--watch`)
- [ ] Feedback latency < 30s (automated); reload/color/countdown visual checks are observed
- [ ] BOTH tsc gates (node + web) included in the wave-merge + phase gates
- [ ] `nyquist_compliant: true` set in frontmatter
- [ ] No new dependencies introduced (pure logic + one React component + two IPC channels)

**Approval:** pending
