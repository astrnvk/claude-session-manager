---
phase: 2
slug: processmanager-stdout-passthrough-spike
status: draft
nyquist_compliant: true
wave_0_complete: false
created: 2026-06-21
---

# Phase 2 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> This phase is a **spike**: several success criteria are *empirically observable*
> (must be confirmed by running real `run.ps1`, not asserted) rather than reducible
> to a headless unit test. The validation strategy therefore combines automated
> unit tests (decoder, line-buffer, argv-builder, taskkill-race) with a **gating
> empirical deliverable** (`EMPIRICAL-FINDINGS.md`).

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest (scaffolded in Phase 1, 01-PLAN-01) |
| **Config file** | electron-vite react-ts template config — confirm in Wave 0; if absent, `npm install -D vitest` |
| **Quick run command** | `node node_modules/vitest/vitest.mjs run src/main src/shared` (run from project dir; CWD-sensitive) |
| **Full suite command** | `node node_modules/vitest/vitest.mjs run` + `npx tsc --noEmit -p tsconfig.node.json` |
| **Estimated runtime** | ~10–20 seconds (unit) |

---

## Sampling Rate

- **After every task commit:** Run `npx tsc --noEmit -p tsconfig.node.json` + quick Vitest run (decoder / line-buffer / argv-builder / taskkill-race unit tests)
- **After every plan wave:** Full suite + a manual `-DryRun` spawn smoke (criterion 1 banners visible live + criterion 4 clean exit, no orphans)
- **Before `/gsd-verify-work`:** Full suite green AND `EMPIRICAL-FINDINGS.md` exists and is complete (encoding evidence + marker timeline + recommended decoder + surprises)
- **Max feedback latency:** ~30 seconds (automated); empirical phase-gate run is manual/observed

---

## Per-Task Verification Map

> Task IDs below are reconciled against the final `02-NN-PLAN.md` task breakdown.
> Empirical criteria (1–3, orphan-absence half of 4) are validated by the observed
> phase-gate run, not by a headless test — see Manual-Only Verifications.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 02-xx | — | 0 | MONITOR-02 | — | N/A | unit (Wave 0 stubs) | `node node_modules/vitest/vitest.mjs run src/main` | ❌ W0 | ⬜ pending |
| 02-xx | — | 1 | MONITOR-02 | T-2-01 (no shell:true injection) | argv array spawn, no shell interpolation | unit | `node node_modules/vitest/vitest.mjs run src/main` | ❌ W0 | ⬜ pending |
| 02-xx | — | 1 | MONITOR-02 | — | StringDecoder holds partial multibyte; no mojibake on split | unit | `node node_modules/vitest/vitest.mjs run src/main` | ❌ W0 | ⬜ pending |
| 02-xx | — | 1 | MONITOR-02 | — | line-buffer splits on /\r?\n/, retains trailing fragment, flushes on close | unit | `node node_modules/vitest/vitest.mjs run src/main` | ❌ W0 | ⬜ pending |
| 02-xx | — | 1 | MONITOR-02 | T-2-02 (orphan tree) | taskkill /PID /T /F; exit 128 treated as success | unit (mocked exec) | `node node_modules/vitest/vitest.mjs run src/main` | ❌ W0 | ⬜ pending |
| 02-xx | — | 1 | MONITOR-02 | T-2-03 (renderer privilege) | typed contextBridge event, no nodeIntegration leak | tsc + unit | `npx tsc --noEmit -p tsconfig.node.json` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky · ❌ W0 = file created in Wave 0*

---

## Wave 0 Requirements

- [ ] `src/main/process-manager.ts` — unit under test (NEW): argv builder, StringDecoder wrapper, line buffer, taskkill stop
- [ ] `tests/process-manager.test.ts` (or co-located `src/main/*.test.ts`) — split-mid-multibyte decode test, line-reassembly test (chunk boundaries not line-aligned), taskkill-race test (mocked `exec`, exit 128 → ok), argv-builder test (flags + no shell injection)
- [ ] Confirm Vitest config/runner from Phase 1 scaffold; if absent: `npm install -D vitest`
- [ ] `EMPIRICAL-FINDINGS.md` (phase dir) — empirical deliverable: detected encoding + hex evidence, marker timeline (live vs step-end), recommended decoder, surprises. NOT an automated test but IS a gating artifact.

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Banners stream live into the renderer pane while process alive | MONITOR-02 (criterion 1) | Requires a real `run.ps1` spawn; a synthetic `echo` does not reproduce run.ps1 buffering | `startPipeline({ dryRun:true })` against `C:\tmp\autopilot\run.ps1`; observe `Loaded N step(s)` / `=== [i/N] ... ===` appear in the pane before process exit |
| Correct decoding, no mojibake, on real pipe bytes | MONITOR-02 (criterion 2) | Pipe encoding (UTF-8 vs OEM vs UTF-16LE) is unknown until measured on real output | Hex-dump first stdout chunk + first claude-body chunk; verify chosen decoder produces correct glyphs |
| Streaming granularity documented (live banners vs step-end body burst) | MONITOR-02 (criterion 3) | DryRun never invokes claude; needs a real/limited run across ≥1 full step incl. a claude body | Timestamped transcript: banner lines arrive live, claude body arrives as one burst at step-end; record in `EMPIRICAL-FINDINGS.md` |
| No orphaned process tree after stop | MONITOR-02 (criterion 4, empirical half) | Requires observing real grandchildren (cmd→claude→node) post-kill | During a real run call `stopPipeline()`, then `tasklist \| findstr /i "powershell claude node"` → expect none |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references (process-manager.ts + tests + EMPIRICAL-FINDINGS.md)
- [ ] No watch-mode flags (use `run`, not `--watch`)
- [ ] Feedback latency < 30s (automated); empirical gate run is observed
- [ ] `EMPIRICAL-FINDINGS.md` present and complete before phase verify
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
