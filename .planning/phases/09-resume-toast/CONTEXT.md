# Phase 9 Context — Resume Toast Notification

## Goal (from ROADMAP.md)

Deliver the defining walk-away ergonomic — a native Windows toast when the pipeline resumes after a rate-limit wait.

## Requirements

- **NOTIF-01**: User receives a Windows toast notification when the pipeline resumes after a rate-limit wait

## Locked Decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | Toast implementation: Electron's built-in `Notification` API | Native, no new deps; works on Windows via toast XML |
| 2 | Trigger point: pipeline-tracker observes a state transition from `status: 'waiting'` to `status: 'running'` | Authoritative — fires exactly once per resume event |
| 3 | Implementation: add a transition observer to `PipelineTracker`'s reduce loop; notify via callback injected into Tracker constructor | Pattern matches existing `send` callback DI; testable without booting Electron |
| 4 | AUMID: `app.setAppUserModelId('com.ilya.claude-session-manager')` is ALREADY set in index.ts line 107 (Phase 1) | No-op for Phase 9 — verify it's still there in the wiring |
| 5 | Toast content: `title = "Claude resumed"`, `body = "Step N of M is running again"` (filled from current state) | Minimal, useful, no PII |
| 6 | Toast icon: app icon from `resources/icon.png` (already used by BrowserWindow on Linux) | Reuse existing asset; Windows toast can show it if registered |
| 7 | No click-to-focus behavior in v1 — toast is fire-and-forget | Simplest correctness; Phase 10 can add `notification.on('click', ...)` to focus window |
| 8 | Suppress when window is focused: do NOT skip the toast (user may have walked away mentally but window is foregrounded); show it always — they wanted to know | Honesty over cleverness |
| 9 | Suppress in dev mode: NO — fire in dev too so we can verify the trigger | Matches Phase 1-8 testability discipline |
| 10 | Permission: Electron `Notification.isSupported()` gate — if false (rare on Windows 10+), log warning and no-op | Don't crash on unsupported envs |
| 11 | Test the trigger via the transition detector (pure function) — not the actual `new Notification()` call which can't run in vitest node env | Test the observable behavior, not the framework call |

## Wave Structure

| Wave | Plan | What it builds | Depends on |
|------|------|----------------|------------|
| 1 | 09-01 | Pure transition detector + Tracker integration (pure logic, no Electron) | — |
| 2 | 09-02 | Main wiring — instantiate Notification on transition; verify AUMID; index.ts integration | 09-01 |

## File Scope

### NEW

| File | Purpose |
|------|---------|
| (none — additive only) | |

### MODIFIED

| File | Why |
|------|-----|
| `src/main/pipeline-tracker.ts` | Add `onResume` callback DI; fire when waiting→running transition occurs |
| `src/main/pipeline-tracker.test.ts` | Cover the transition detection |
| `src/main/index.ts` | Wire the `onResume` callback to `new Notification({...}).show()` |
| `src/main/index.resume-toast.test.ts` (new) | Verify wiring: when transition fires, Notification is constructed with the right title/body |

## Out of Scope

- Click-to-focus the window
- Custom toast actions (Stop, Pause)
- Sound customization
- Cross-platform (Windows-only target for v1)

## Key Risks (mitigated)

1. **False positives — every model/step/shell event from waiting clears `status` to running** — that's the design; ONE toast per real rate-limit resume, fired on the first transition.
2. **Double-fire — if state observer is called twice with the same transition** — track previous status inside the observer, only fire on actual diff.
3. **Notification.isSupported() = false** — guard with `if (!Notification.isSupported()) return; ` log warning.
4. **AUMID not set in dev** — `electronApp.setAppUserModelId(...)` from `@electron-toolkit/utils` is in index.ts line 107; verify with a grep in the wiring tests.

## Verification

- Unit: `vitest run src/main src/shared` — N+ tests pass
- Typechecks: both clean
- Manual (deferred): trigger a real rate-limit wait, see Windows toast pop on resume.
