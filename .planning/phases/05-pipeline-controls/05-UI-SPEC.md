---
phase: 5
slug: pipeline-controls
artifact: UI-SPEC
status: draft
requirements: [CTRL-01, CTRL-02, CTRL-03, CTRL-04]
shadcn_initialized: false
preset: none
design_system: plain CSS + CSS custom properties (reuses Phase 3 `--sb-*` token set; no component library)
created: 2026-06-22
depends_on: [2, 3, 4]
---

# UI-SPEC — Phase 5 Pipeline Controls

> The **Controls** surface is the "drive the run" half of the app. Where Phase 3's StatusBar
> answers *"what is Claude doing right now"* and Phase 4's QueuePanel answers *"where are we in
> the whole run"*, Phase 5 adds the verbs: **Start, Stop, Pause, and Restart-from-step N**. It is
> a small, dense control bar (replacing the Phase-2 throwaway "Spawn (DryRun)" / "Stop" buttons in
> `App.tsx`) plus a per-row Restart affordance on the existing QueuePanel rows, plus the load-bearing
> **PAUSE copy** that honestly tells the user pause means *"stop after the current step finishes"* —
> never mid-step.
>
> This is a **brownfield** phase. START / STOP / RESTART reuse the **already-shipped**
> `pipeline:start` / `pipeline:stop` IPC, `ProcessManager`, and `buildArgs` (Phase 2). Only **PAUSE**
> adds new surface (a `pipeline:pause` IPC + a 3-line additive run.ps1 change + two additive
> `PipelineStatus` values). The UI reuses Phase 3's `--sb-*` tokens, status hues, glyphs, and pill
> look verbatim — no new design system, no new dependency, no shadcn, no icon library.

---

## 1. Design-system state (detected, not assumed)

| Aspect | Finding (from code) | Decision for Phase 5 |
|---|---|---|
| Component library | None. Repo is electron-vite + React 19 + plain CSS. No `components.json`, no Tailwind/PostCSS/MUI/shadcn (confirmed Phases 3 §1 / 4 §1). | **Plain CSS**, new co-located `Controls.css` with `ctl-*` classes mirroring `sb-*`. No new dependency. shadcn gate → `Tool: none`. |
| Existing tokens | Phase 3 shipped a `--sb-*` token block in `assets/base.css :root` (status hues, surfaces, border, accent, text). `StatusBar.css` / `QueuePanel.css` consume them via `var(--sb-*, fallback)`. | **Reuse the `--sb-*` tokens as-is.** Controls introduces **no new color tokens** — every `ctl-*` class references `--sb-surface*`, `--sb-border`, `--sb-text*`, `--sb-accent`, `--sb-status-*`. |
| Status vocabulary | `StatusBar.tsx` defines `STATUS_GLYPHS` (`○ ● ✓ ✕`) + `STATUS_LABELS`, `sb-pill sb-pill--<status>`, and `sb-dot--pulse` (1.6s `sb-pulse`, reduced-motion gated). Glyph/label maps are **exhaustive over `PipelineStatus`** — adding `stopping`/`paused` to the union will make TS require new map entries. | **Reuse** the same glyph/hue/pulse vocabulary. Extend `STATUS_GLYPHS` / `STATUS_LABELS` with the two new statuses (§5). |
| Buttons (current look) | `App.tsx:73-78` uses inline `<button style={{ padding: '4px 12px' }}>` (browser-default chrome). There is a richer `.action a` pill button in `main.css`, but that is the unused electron-vite splash, **not** the app shell. | Author a small, explicit button style (`ctl-btn`) consistent with the dense dark monospace shell — do NOT inherit the splash `.action` pills. See §6. |
| Font | `StatusBar.css` / `QueuePanel` use `ui-monospace, 'Cascadia Code', Consolas, monospace` (11–12px). `App.tsx` shell wrapper uses `system-ui` 16px. | Control bar labels: **system-ui** (UI chrome, like the shell), 12px, weight 600 — buttons read as UI, not as log text. Tooltip/helper text 11px. |
| Theme | Dark only (`--color-background:#1b1b1f`, `--sb-surface:#202127`). | Dark only. No light theme in scope. |
| Window | Always-on-top, compact (Phase 1). `user-select:none` on shell surfaces. | Control bar must be **compact, single-row**, keyboard-reachable, and never push StatusBar/QueuePanel/log off the small window. |
| IPC shape | `pipeline:start` (invoke), `pipeline:stop` (invoke), `pipeline:state:get`/`changed`, `queue:get`/`changed` all exist. `Api.startPipeline/stopPipeline/getPipelineState/onPipelineState/getQueue/onQueue` exist. | Phase 5 **adds**: `pipeline:pause` (invoke) + `Api.pausePipeline()`; **optionally** `pipeline:resume-cancel` and `pipeline:restart`. START/STOP/RESTART need **no** new channels. See §3. |

**shadcn gate:** Not applicable. Internal single-user Windows dev tool with an explicit minimal-deps
constraint (PROJECT.md); same rationale as Phases 3–4. `Tool: none`. Registry safety: not applicable
(no shadcn, no third-party registries declared or used).

---

## 2. Scope & component breakdown

Phase 5 adds **one new renderer component** and a small affordance on the existing QueuePanel.

| Component | Responsibility | Data | New / changed |
|---|---|---|---|
| `Controls` (new: `Controls.tsx` + `Controls.css`) | The control bar: Start, Pause, Stop, Restart buttons. Self-subscribes to `PipelineState` (pull-on-mount + `onPipelineState`) — derives each button's enabled/disabled/visible from `state.status` (§4). Owns the lightweight Restart-step picker and the inline pause confirmation banner. **No props** (mirrors StatusBar/QueuePanel). | internal `state: PipelineState` | **NEW** |
| `QueuePanel` row (existing) | Gains a per-row **"Restart from here"** affordance on executable rows (icon-button revealed on hover/focus) that triggers `restartFrom(execIndex)`. Read-only status rendering is unchanged. | existing `QueueStep` | **CHANGED** (additive affordance only) |
| `App.tsx` | Replace the Phase-2 `Spawn (DryRun)` / `Stop` `<div>` block (`App.tsx:72-80`) with `<Controls/>`, mounted directly under `<StatusBar/>` and above `<QueuePanel/>`. Delete `handleSpawn`/`handleStop` and the local `status` string state (Controls now owns control state; the log pane keeps its own `buf`). | — | **CHANGED** (remove spike, mount Controls) |

`Controls` self-subscribes exactly like the others (the pattern is LOCKED — main is SoT, renderer pulls then subscribes, survives reload):

```tsx
const [state, setState] = useState<PipelineState>(INITIAL_STATE) // status:'idle', ...
useEffect(() => {
  window.api.getPipelineState().then(setState).catch(() => {})
  const unsub = window.api.onPipelineState(setState)
  return unsub
}, [])
const status = state.status   // single source for the enable/disable matrix (§4)
```

The Restart-step source is a QueuePanel row's `execIndex` (1-based) — the exact `N` for `-StartAt N`
(verified 1:1 with run.ps1 step numbering and stdout `=== [N/total] ===`, RESEARCH §CTRL-04). A bare
numeric input is the fallback when no row is chosen.

---

## 3. IPC / data contract (what the UI calls)

The control buttons call these `window.api` methods. **Bold = new in Phase 5.**

| Action | Api call | Channel | Notes |
|---|---|---|---|
| Start | `startPipeline({ workDir, gitCommit })` | `pipeline:start` (exists) | Drop the Phase-2 `dryRun:true`. v1 hardcodes `workDir:'D:\\coding\\claude-session-manager'`, `gitCommit:true` (matches steps.txt header; A3). Resolves `{ ok, pid?, error? }`. |
| Stop | `stopPipeline()` | `pipeline:stop` (exists) | `taskkill /PID <pid> /T /F` (tree-kill, race-safe). Resolves `{ ok, error? }`. **Must be preceded by setting `stopping` intent** so the resulting non-zero exit is not painted as ERROR (§4, Pitfall 2). |
| Pause | **`pausePipeline()`** | **`pipeline:pause`** (NEW, invoke) | Main writes the `PAUSE` sentinel (`node:fs`, hardcoded path `C:\tmp\autopilot\PAUSE` — **never** renderer-supplied). Resolves `{ ok, error? }`. The actual stop happens in run.ps1 at the next loop top. |
| Cancel pause (optional) | **`resumeCancel()`** | **`pipeline:resume-cancel`** (OPTIONAL, invoke) | Main deletes the sentinel if the user un-pauses **before** the current step ends. If un-built, omit the "Cancel pause" button (§7, B-opt). |
| Restart-from-step N | `restartFrom(n)` → `await stopPipeline(); await startPipeline({ startAt:n, workDir, gitCommit })` **OR** `restartPipeline(n)` | `pipeline:stop`+`pipeline:start` (exist) **OR** **`pipeline:restart`** (OPTIONAL, invoke) | Restart = stop-if-running, then respawn with `-StartAt N`. Prefer a **main-composed** `pipeline:restart` for robustness against renderer reload mid-sequence (A6); renderer-sequenced stop→start is an acceptable alternative. |
| Resume from pause (= Restart at recorded N) | `restartFrom(resumeStep)` | same as Restart | After a pause, "Resume" IS Restart with `startAt = N` (the step that would have run next). N comes from the parsed `Paused by request before step N` line (§5). |

**Status union (additive, in `src/shared/ipc.ts`) — REQUIRED for this UI to render correctly:**

```ts
export type PipelineStatus =
  'idle' | 'running' | 'waiting' | 'stopping' | 'paused' | 'done' | 'error'
//                                  ^^^^^^^^^^   ^^^^^^^^  NEW (additive; no removals)
```

- `stopping` — set on the explicit-Stop intent so the UI shows "Stopping…" (not red ERROR) until the
  process tree dies and the run resolves. (Pitfall 2: today user-stop and crash both land on `error`.)
- `paused` — set by the new `paused` ParseEvent (parsed from `Paused by request before step N`),
  preserved across run.ps1's subsequent clean exit-0 (reducer guard mirrors the existing `done`/`error`
  branch). Carries the resume target N.

> **Hard requirement for the UI layer:** `StatusBar.tsx`'s `STATUS_GLYPHS` and `STATUS_LABELS`
> records are typed `Record<PipelineStatus, string>`. Adding `stopping`/`paused` to the union makes
> TypeScript **require** new entries in both maps — see §5 for the exact glyph/label/hue values. This
> is the only forced change to an existing component file.

---

## 4. Status × Control matrix (the contract — derive enable/disable from `state.status`)

This is the load-bearing table the executor builds against. Every control is defined for **every**
status. `disabled` = visible but non-interactive (greyed, `aria-disabled`). `hidden` = not rendered.
The authoritative truth is main (`pm.pid` + `PipelineState`); the UI gates on `state.status` for UX,
with main's double-start / race-safe guards as belt-and-suspenders (RESEARCH §CTRL-01).

| `state.status` | **Start** | **Pause** | **Stop** | **Restart** | Pill shows | Notes |
|---|---|---|---|---|---|---|
| `idle` | **enabled** | disabled | disabled | **enabled** | `○ IDLE` (grey) | Clean slate. Restart enabled = "start at chosen N". Start = start at 1. |
| `running` | disabled | **enabled** | **enabled** | **enabled** | `● RUNNING` (green, pulse) | The primary live state. Pause arms the after-step stop; Stop kills now; Restart = stop+respawn at N. |
| `waiting` (rate-limit) | disabled | **enabled** | **enabled** | **enabled** | `● WAITING ⏳` (amber) | Still an active run (countdown owned by StatusBar). Pause/Stop/Restart behave as in `running`. Pause takes effect after the current step resumes & completes. |
| `stopping` (NEW) | disabled | disabled | disabled | disabled | `◌ STOPPING…` (grey/dim, **no red**) | Transient. All controls locked until the tree dies → resolves to `idle`. Prevents double-kill / restart-mid-kill races. |
| `paused` (NEW) | **enabled** | disabled | disabled | **enabled** (relabelled **Resume from N**) | `⏸ PAUSED` (amber) | Process has exited cleanly after the step. **Resume** = Restart at the recorded N. Start (fresh from 1) also allowed. Stop disabled (nothing alive). |
| `done` | **enabled** | disabled | disabled | **enabled** | `✓ DONE` (green) | Completed. Start = new run; Restart = re-run from N. |
| `error` | **enabled** | disabled | disabled | **enabled** | `✕ ERROR` (red) | Crashed/failed step. Start = new run; **Restart from the failed step N** is the natural recovery. |

**Derivation helper (single source of truth, pure — unit-testable):**

```ts
// Controls.tsx (or extracted to src/shared for a unit test)
const ACTIVE = (s: PipelineStatus) => s === 'running' || s === 'waiting'
const startEnabled   = (s) => s === 'idle' || s === 'paused' || s === 'done' || s === 'error'
const pauseEnabled   = (s) => ACTIVE(s)
const stopEnabled    = (s) => ACTIVE(s)
const restartEnabled = (s) => s !== 'stopping'   // disabled only during the transient kill
```

Rationale highlights:
- **`stopping` locks everything** — it is the one transient where issuing any new command races the
  in-flight tree-kill. Hold all buttons until exit resolves to `idle` (A4).
- **Restart is broadly enabled** (every state except `stopping`) because it is *self-sequencing*
  (stop-if-running then respawn). It is the universal recovery verb — including from `error`
  (restart-from-failed-step) and `paused` (resume).
- **Pause is only meaningful while a step can still finish** (`running`/`waiting`). It is disabled
  everywhere else because there is no current step to let complete.

---

## 5. Pill vocabulary for the new statuses (extend, don't replace)

`StatusBar.tsx` must add map entries for the two new statuses. Reuse the existing glyph/pill grammar
so the bar reads identically. **Critically: `stopping` MUST NOT use the error red — it is an
intentional stop, not a crash** (Pitfall 2). Choose grey/dim. `paused` reuses the amber "attention
but not error" hue already in the token set (`--sb-status-waiting`), disambiguated from `waiting` by a
distinct glyph and label.

| Status | `STATUS_GLYPHS` | `STATUS_LABELS` | Hue (reused token) | Pulse? | Non-color cue |
|---|---|---|---|---|---|
| `stopping` (NEW) | `◌` (dotted circle) | `STOPPING…` | `--sb-status-idle` (`#8b949e`) **or** `--sb-text-dim` — **never** `--sb-status-error` | no | dotted glyph + "…" + grey (recessive, clearly *not* red) |
| `paused` (NEW) | `⏸` (pause bars) | `PAUSED` | `--sb-status-waiting` (`#e3b341`, amber) | no | pause glyph + amber + "PAUSED" word |

Add a `sb-pill--stopping` (idle-grey) and `sb-pill--paused` (amber) class to `StatusBar.css`, mirroring
the existing `sb-pill--<status>` color rules. No new keyframes (neither new status pulses). Reduced
motion is honored for free (no animation added).

> **Disambiguation guarantees (color-blind / grayscale safe):**
> `stopping` (◌ grey) vs `error` (✕ red): different glyph **and** different hue.
> `paused` (⏸ amber) vs `waiting` (● amber + ⏳): different glyph; `waiting` adds the countdown chip
> and the ⏳; `paused` shows neither. The status **word** in the pill plus the row `aria-label`
> always disambiguates without relying on color.

---

## 6. Control bar — layout, anatomy, button styling

### Layout (ASCII wireframe)

Mounts in `App.tsx` directly **below `<StatusBar/>`**, above `<QueuePanel/>`:

```
┌──────────────────────────────────────────────────────────────────────┐
│ ●RUNNING  step 3/27  ……                              (StatusBar P3)  │
├──────────────────────────────────────────────────────────────────────┤
│ [▶ Start]  [⏸ Pause]  [■ Stop]   │   Restart from [ 3 ▾] [↻ Restart]  │  ← Controls (P5)
├──────────────────────────────────────────────────────────────────────┤
│  Queue · 2 / 27                                       (QueuePanel P4)  │
│  ✓ 1 …    ✓ 2 …    ● 3 …  [↻]   ○ 4 …  [↻]  …       (per-row Restart) │
├──────────────────────────────────────────────────────────────────────┤
│ (live-log <pre> pane — App.tsx, unchanged)                            │
└──────────────────────────────────────────────────────────────────────┘
```

Single flex row, `align-items:center`, `gap:8px`, `flex-wrap:nowrap`, dense. A thin vertical
divider (`│`, 1px `--sb-border`) separates the **run group** (Start/Pause/Stop) from the **restart
group** (step picker + Restart). The control bar background is `--sb-surface` with a
`border-bottom:1px solid --sb-border` so it stacks seamlessly between StatusBar and QueuePanel.

### Button anatomy & labels

Each button = leading glyph + label (system-ui, 12px, weight 600). Labels are explicit verb-first:

| Button | Glyph | Label (active) | Label (paused state) | Variant |
|---|---|---|---|---|
| Start | `▶` | **Start** | **Start** (fresh from 1) | default |
| Pause | `⏸` | **Pause** | — (disabled) | default |
| Stop | `■` | **Stop** | — (disabled) | **destructive** (red border/text on hover) |
| Restart | `↻` | **Restart** | **Resume from N** | default (destructive-when-running, see §8) |

### `ctl-btn` styling (new, in `Controls.css` — reuse tokens, don't invent colors)

```css
.ctl-btn {
  display: inline-flex; align-items: center; gap: 6px;
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; /* UI chrome, not log text */
  font-size: 12px; font-weight: 600; letter-spacing: 0.02em;
  padding: 4px 12px;                       /* matches the existing Phase-2 button padding */
  border: 1px solid var(--sb-border, #32363f);
  border-radius: 4px;                      /* same radius as sb-pill / chips */
  background: var(--sb-surface-raised, #2a2c34);
  color: var(--sb-text, rgba(255,255,245,0.86));
  cursor: pointer;
  transition: background 0.1s, border-color 0.1s;
}
.ctl-btn:hover:not(:disabled)  { background: #32363f; }           /* gray-3 */
.ctl-btn:disabled,
.ctl-btn[aria-disabled="true"] { opacity: 0.4; cursor: not-allowed; }
.ctl-btn:focus-visible         { outline: 2px solid var(--sb-accent, #58a6ff); outline-offset: 1px; }

/* Primary affordance: Start is the accent-tinted default action */
.ctl-btn--primary             { border-color: rgba(88,166,255,0.45); }
.ctl-btn--primary:hover:not(:disabled) { background: #2a3140; }

/* Destructive: Stop (and Restart while running) tint red ON HOVER only, never at rest */
.ctl-btn--danger:hover:not(:disabled) {
  border-color: var(--sb-status-error, #f85149);
  color: var(--sb-status-error, #f85149);
}
```

Notes:
- **Accent (the 10%) stays reserved** for: the primary Start button's border tint, the focus ring,
  and the progress-bar fill (Phase 3). Destructive red (`--sb-status-error`) is reserved for Stop
  (and Restart-while-running) hover state + the ERROR pill. Status hues (green/amber/red/grey) remain
  semantic and confined to the pill + per-row glyphs. The 60/30/10 split is unchanged: 60% window
  surface, 30% panel/control surfaces, 10% accent + active status hue.
- Buttons render `disabled` (greyed at 0.4 opacity) per the §4 matrix — **never hidden** (a stable,
  predictable bar; the user always sees the full vocabulary and learns which verb is available when).
  The single exception: the **Restart label swaps to "Resume from N"** in `paused` (relabel, not hide).

### Restart-step picker

- A compact numeric chooser next to the Restart button: a `<select>`/numeric `<input>` bound to N,
  defaulting to the current/last step (or 1). Range validated `[1, total]` (`total` from
  `QueueState.total`); out-of-range or empty → Restart disabled with a tooltip "Enter a step 1–{total}".
- The **primary** way to pick N is clicking a QueuePanel row's per-row Restart affordance (§9), which
  pre-fills the picker and fires Restart in one action. The picker is the keyboard/explicit fallback.

---

## 7. PAUSE — the load-bearing copy (honest, expectation-setting)

Pause is *"let the current step finish, then stop before the next one."* Mid-step pause is
**structurally impossible** — each step is one blocking `claude -p` call with no yield point
(RESEARCH §CTRL-03). The UI copy must state this plainly so the user never expects an instant stop.

### Exact strings (LOCKED copy — executor uses verbatim)

| Surface | Copy | Where |
|---|---|---|
| **Button label** | `Pause` | the Pause button |
| **Button tooltip / helper** (`title` + `aria-label` suffix) | `Pause: finishes the current step, then stops before the next one. Mid-step pause isn't possible — use Stop to kill immediately.` | `title` on the Pause button; also the `aria-describedby` text |
| **Inline confirmation banner** (shown immediately after Pause is clicked, while still `running`/`waiting`) | `Pausing — will stop after step {N} finishes…` | a dismissible inline banner in the control bar; `{N}` = the current step (`state.current`) |
| **Banner sub-line** (if Cancel-pause is built) | `The current step is still running. [Cancel pause]` | secondary line under the banner; the action clears the sentinel (`resume-cancel`) and returns to plain `running` |
| **Terminal PAUSED state** (pill + bar) | Pill: `⏸ PAUSED` · helper line: `Paused before step {N}. [Resume from {N}]` | StatusBar pill + a Controls helper line; pairs with run.ps1 printing `Paused by request before step {N}.` in the log pane |
| **Resume action label** | `Resume from {N}` (the Restart button, relabelled in `paused`) | restarts with `-StartAt N` |

### The pause lifecycle the UI renders

1. User clicks **Pause** while `running`/`waiting` → `pausePipeline()` writes the sentinel →
   UI shows the inline banner **`Pausing — will stop after step N finishes…`**. Status **stays
   `running`/`waiting`** (the step is still executing — do NOT flip to `paused` yet; that would lie).
2. The current step finishes. run.ps1 checks the sentinel at the top of the next loop iteration,
   prints **`Paused by request before step N. Resume with: -StartAt N`**, removes the sentinel, and
   exits cleanly (0). The parser emits a `paused` event → status flips to **`paused`** (preserved over
   the trailing exit-0). The banner is replaced by the terminal **`⏸ PAUSED`** pill + the
   **`Paused before step N. [Resume from N]`** helper.
3. User clicks **Resume from N** → Restart with `-StartAt N`; QueuePanel greys rows `1..N-1` as
   `skipped` (free, via the existing `reduceQueue` `loaded{startAt:N}` path).

**Copy guardrails:** The word "Pause" must **always** be accompanied (in tooltip or banner) by the
"after the current step" qualifier on first/primary surface — never present a bare "Pause" that
implies an instant stop. The banner uses the present-progressive **"Pausing — will stop after…"**
(action pending, honest), and the terminal pill uses the settled **"PAUSED"** + a concrete resume
target. These two are distinct on purpose.

---

## 8. Stopping vs Error — the distinction (never paint a user-stop red)

A user-initiated Stop must **never** show as a red ERROR. Today `taskkill` exits non-zero → reducer's
`exit` case → `error` (Pitfall 2). The fix (RESEARCH §State Model Deltas): set the `stopping` **intent
status** when Stop is clicked, so the ensuing exit is interpreted as an intentional stop.

| Dimension | **User Stop** | **Crash / step Error** |
|---|---|---|
| Trigger | User clicks **Stop** | Step fails / run.ps1 `…Stopping.` / non-zero exit not preceded by a stop intent |
| Pill (during) | `◌ STOPPING…` grey/dim (§5) | — (goes straight to error on exit) |
| Pill (settled) | `○ IDLE` grey (clean slate) | `✕ ERROR` red |
| Color | grey / dim — **no red anywhere** | red (`--sb-status-error`) |
| QueuePanel | active row stops; later rows stay `pending` (unreached, NOT error) | failed row shows `✕` red; later rows stay `pending` |
| Copy | no error prose; transient "STOPPING…" then idle | StatusBar `✕ ERROR` pill owns the run-level error; failed row's `✕` is the per-step signal |
| Recovery affordance | Start (fresh) or Restart from N | **Restart from failed step N** (the natural recovery), or Start |

Mechanism (executor): on Stop click, transition status to `stopping` **before/at** the `stopPipeline()`
call (an explicit-intent reducer event from the Stop handler, not from the parser), then on the
resulting `pipeline:exit` resolve `stopping → idle` (the reducer must treat an exit while `stopping` as
an intentional stop, not a crash). Terminal-state-after-stop = **`idle`** (clean slate for the next
Start; A5).

---

## 9. Restart-from-step — affordance & preview

Two entry points, both producing the same `restartFrom(N)`:

1. **Per-row affordance on QueuePanel (primary).** Each executable row gains a small, low-emphasis
   **`↻` icon-button** revealed on row hover/focus (`opacity:0` → `1`; always present for keyboard via
   focus). Clicking it sets the picker to that row's `execIndex` and fires Restart. Tooltip:
   `Restart from step {execIndex}`. The button is a real `<button>` (focusable, `aria-label="Restart
   from step {execIndex}: {display}"`), placed at the row's trailing edge so it never shifts the
   status/index/task columns. It is **disabled during `stopping`** (matrix §4).
2. **Control-bar picker (fallback).** Numeric chooser + Restart button (§6).

**Preview (free, via existing reducer):** When Restart fires with `startAt:N`, run.ps1 emits
`Loaded {total} step(s). Starting at {N}.` → `reduceQueue` marks rows `1..N-1` as **`skipped`**
(dim `○`, strikethrough task, `skipped` tag — Phase 4 §5). So "rows 1..N-1 greyed/skipped" is rendered
automatically; Phase 5 adds no new preview code. Before the respawn confirms, the picker MAY optimistically
dim rows `1..N-1` as a hint, but the authoritative greying comes from the `loaded` event.

**Sequencing (Pitfall 5):** Restart = `await stop()` (if a process is alive) **then**
`start({startAt:N})`, because `pm.start` refuses while `pid != null`. Prefer a **main-composed**
`pipeline:restart` so the sequence survives a renderer reload mid-restart (A6); a renderer
`await stop(); await start()` is acceptable. While the stop half runs, status is `stopping` and the bar
is locked (§4) — the user cannot fire a second restart into the kill.

---

## 10. Destructive-action guards (lightweight but safe)

This is a **personal, single-user, always-on-top control panel** — not a multi-user app. Guards lean
minimal but must prevent the one expensive mistake: killing a live paid Claude run by a stray click.

| Action | Kills a running tree? | Guard | Rationale |
|---|---|---|---|
| **Start** | No | None | Non-destructive; main's double-start guard handles re-clicks. |
| **Pause** | No (graceful, after step) | None | Non-destructive by design; reversible via Cancel pause (if built). |
| **Stop** | **Yes** (`taskkill /T /F`) | **Inline 2-step confirm** when status is `running`/`waiting`: first click → button morphs to **`■ Confirm stop`** (red) for ~3s; second click within the window actually stops. Click elsewhere / timeout reverts. **No modal dialog.** | Prevents an accidental kill of a live run; stays lightweight (no blocking modal on an always-on-top panel). Idle/done/error → Stop is disabled anyway (§4), so no confirm needed there. |
| **Restart** (while `running`/`waiting`) | **Yes** (stop+respawn) | **Same inline 2-step confirm** — button morphs to **`↻ Confirm restart from N`** (danger tint). When status is `idle`/`done`/`error`/`paused` (nothing live to kill) → Restart fires immediately, **no confirm**. | Restart-while-running silently discards the in-flight step (and `-GitCommit` would `reset --hard` the partial work). Guard only when something live would die. |

**Confirm pattern detail (no modal):** the destructive button toggles to a `--danger` "Confirm …"
label with a brief `aria-live="polite"` announcement (`"Confirm stop — click again to kill the run"`);
a 3s timeout or blur cancels. This is the lightest guard that still requires intent, appropriate for a
solo always-on-top tool. (A7: 2-step inline confirm chosen over a modal and over no-guard.)

---

## 11. Accessibility (keyboard / focus for an always-on-top panel)

The window is small and always-on-top; keyboard operability is essential (the user may drive it
without reaching for the mouse).

- **All controls are real `<button>`s** — natively focusable, Enter/Space activate. Logical tab order:
  Start → Pause → Stop → Restart picker → Restart → (then QueuePanel per-row `↻` buttons in row order).
- **Focus ring:** `:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px }` on
  every control (accent reused). Never remove the outline.
- **Disabled state:** use the `disabled` attribute (and/or `aria-disabled="true"` where a tooltip must
  still be reachable). Disabled buttons are skipped in tab order; their unavailability is conveyed by
  reduced opacity **and** an explanatory `title` (e.g. Pause when idle: `title="Pause is available
  while the pipeline is running"`).
- **Status announcements:** StatusBar already owns the single polite `aria-live` region for run-level
  transitions (Phase 3 §10). Controls must **not** add a competing live region for status. The
  pause-confirmation banner and the destructive 2-step confirm each get a **scoped, transient**
  `aria-live="polite"` announcement (the banner text; `"Confirm stop — click again to kill the run"`),
  cleared after action/timeout — these are user-initiated, low-frequency, so they won't flood the SR.
- **Glyphs decorative:** button leading glyphs (`▶ ⏸ ■ ↻`) are `aria-hidden="true"`; the visible text
  label + `aria-label` carry meaning (e.g. `aria-label="Stop the pipeline (kills the running process
  tree)"`). The per-row `↻` icon-button is icon-only, so it **requires** an `aria-label`:
  `aria-label="Restart from step {N}: {display}"`.
- **Pause tooltip is reachable, not hover-only:** the "finishes the current step…" qualifier lives in
  the button's `aria-describedby` text, not only a hover `title`, so SR/keyboard users get it.
- **Non-color:** every control state is conveyed by label text + enabled/disabled + glyph, never color
  alone (WCAG 1.4.1). Destructive intent is text ("Confirm stop") + glyph, with red as reinforcement.
- **Reduced motion:** no new animations are introduced; the StatusBar pulse is already reduced-motion
  gated. The destructive-confirm revert is a state change, not an animation.
- **No keyboard traps:** the inline confirm and the pause banner are inline, not focus-trapping modals;
  Esc cancels the destructive confirm (returns the button to its resting label).

---

## 12. Copywriting contract (consolidated)

| Element | Copy |
|---|---|
| Primary CTA (idle/done/error/paused) | **Start** (glyph `▶`) |
| Pause button | **Pause** (glyph `⏸`) |
| Pause tooltip/helper | `Pause: finishes the current step, then stops before the next one. Mid-step pause isn't possible — use Stop to kill immediately.` |
| Pause inline banner (pending) | `Pausing — will stop after step {N} finishes…` |
| Cancel-pause action (optional) | `Cancel pause` |
| Terminal paused pill | `⏸ PAUSED` |
| Terminal paused helper | `Paused before step {N}. [Resume from {N}]` |
| Resume action | **Resume from {N}** |
| Stop button | **Stop** (glyph `■`) |
| Stop confirm (running) | **Confirm stop** — live: `Confirm stop — click again to kill the run` |
| Stopping pill | `◌ STOPPING…` |
| Restart button | **Restart** (glyph `↻`); in paused → **Resume from {N}** |
| Restart confirm (running) | **Confirm restart from {N}** — live: `Confirm restart — this stops the current run and restarts at step {N}` |
| Restart picker out-of-range | tooltip: `Enter a step 1–{total}` |
| Per-row restart affordance | `aria-label`/tooltip: `Restart from step {N}: {display}` |
| Empty state (no pipeline loaded) | Start enabled; bar shows only `▶ Start` actionable; helper (optional): `No run yet — press Start to launch the pipeline.` |
| Error recovery hint (in `error`) | helper (optional): `Step {N} failed. Restart from step {N} to retry, or Start a fresh run.` |
| Start failure (main returns `{ok:false}`) | inline: `Couldn't start: {error}` (e.g. `already running`) — transient, dismiss on next action |

Tone: dense, utilitarian, lowercase-ish, matching Phases 3–4 (`Pipeline · 3 / 27`, `(no pipeline
loaded)`). No marketing voice — this is a personal cockpit.

---

## 13. Color (60 / 30 / 10) — unchanged, reused

| Role | Value (reused token) | Usage in Phase 5 |
|---|---|---|
| Dominant (60%) | `--color-background` `#1b1b1f` | window / shell |
| Secondary (30%) | `--sb-surface` `#202127`, `--sb-surface-raised` `#2a2c34` | control bar surface, button bg, picker |
| Accent (10%) | `--sb-accent` `#58a6ff` | **reserved for:** primary Start border tint, focus rings, progress fill (P3). Nothing else. |
| Destructive | `--sb-status-error` `#f85149` | **reserved for:** Stop hover + Restart-while-running hover/confirm, ERROR pill. Never on Stopping. |
| Status hues (semantic) | `--sb-status-idle/running/waiting/done/error` | pill + per-row glyphs only; `stopping`→idle-grey, `paused`→amber. |

No new color tokens. `--sb-status-error` is reused for the destructive button hover/confirm (it was
previously only on the ERROR pill/glyph) — this is the same hex, not a new token, and is explicitly
reserved to destructive surfaces here.

---

## 14. Implementation notes (buildable, minimal)

- **New files:** `src/renderer/src/components/Controls.tsx` + co-located `Controls.css` (`ctl-*`
  classes; reference `var(--sb-*)` tokens — do **not** add a token block).
- **Changed files:**
  - `App.tsx` — delete `handleSpawn`/`handleStop` + the local `status` string + the Phase-2 button
    `<div>` (`:72-80`); mount `<Controls/>` under `<StatusBar/>`, above `<QueuePanel/>`. Keep the log
    `<pre>` + `buf`/`onStdout`/`onExit` wiring as-is.
  - `StatusBar.tsx` — add `stopping`/`paused` to `STATUS_GLYPHS` (`◌`/`⏸`) and `STATUS_LABELS`
    (`STOPPING…`/`PAUSED`) — **required** once the union grows (exhaustive `Record` typing).
  - `StatusBar.css` — add `.sb-pill--stopping` (idle-grey) and `.sb-pill--paused` (amber) color rules.
  - `QueuePanel.tsx` / `QueuePanel.css` — add the per-row trailing `↻` Restart icon-button (hover/
    focus reveal; `aria-label`; calls a `onRestartFrom?(n)` prop **or** an injected handler). If wired
    via a prop, `QueuePanel` gains its first prop; alternatively expose a tiny shared event bus — prefer
    the explicit prop for testability (A8).
  - `src/shared/ipc.ts` — additive: `PipelineStatus` += `stopping|paused`; `IpcChannels.pipelinePause`
    (+ optional `pipelineResumeCancel`, `pipelineRestart`); `Api.pausePipeline()` (+ optional
    `resumeCancel`, `restartPipeline(n)`). Optional additive `PipelineState.resumeStep:number|null`.
  - `src/preload/index.ts` — expose the new Api method(s) via the existing narrow bridge `sub<T>`.
  - `src/main/index.ts` — `pipeline:pause` handler (writes hardcoded `C:\tmp\autopilot\PAUSE` via
    `node:fs`, never a renderer path); clear any **stale** PAUSE on `pipeline:start` (Pitfall 6);
    set `stopping` intent in the stop path; (optional) `pipeline:restart` main-composed stop→start.
  - `src/shared/stdout-parser.ts` — additive `{kind:'paused',step:N}` for `^\s*Paused by request
    before step (\d+)\.` (checked **before** the unanchored `RE_STOPPING` so it doesn't collide).
  - `src/shared/pipeline-state.ts` — additive `paused` reducer case + guard exit-after-pause keeps
    `paused`; treat exit-while-`stopping` as intentional → resolve to `idle`.
  - `run.ps1` (`C:\tmp\autopilot\run.ps1`) — the 3-line additive between-steps sentinel check at the
    top of the `for` body (RESEARCH §CTRL-03 snippet). Backward-compatible no-op when no PAUSE file.
- **No new npm dependency.** Glyphs are Unicode (`▶ ⏸ ■ ↻ ◌`). No icon library, no Tailwind, no shadcn.
- **No timers** in Controls (the countdown is StatusBar's; the destructive-confirm 3s revert is a
  single `setTimeout` cleared on action/blur — acceptable, not a render-driving interval).

---

## 15. Manual-verification checklist (NO jsdom env — verify MANUALLY on a live Windows desktop)

Pure logic (status→enable derivation if extracted, the `paused`/`stopping` reducer cases, the parser
`paused` marker, `reduceQueue` skipped-prefix) is unit-tested under the `node` vitest env. `Controls.tsx`
has no jsdom env → verified manually, like StatusBar/QueuePanel. The live tree-kill and graceful-pause
need a real run.ps1 (out of reach headless) — these are phase-gate manual checks (mark DEFERRED honestly
if no live run is possible, per the headless contract).

- [ ] **Start (real):** with status `idle`, click Start → run.ps1 spawns; pill flips to `● RUNNING`
      with `Loaded N step(s). Starting at 1.` in the log; Start disables, Pause/Stop/Restart enable.
- [ ] **No DryRun:** the spawned argv contains **no** `-DryRun` (the Phase-2 spike is gone); it does
      contain `-WorkDir D:\coding\claude-session-manager -GitCommit`.
- [ ] **Matrix — idle:** Start + Restart enabled; Pause + Stop disabled (greyed 0.4), with tooltips.
- [ ] **Matrix — running:** Start disabled; Pause/Stop/Restart enabled.
- [ ] **Matrix — stopping:** during the kill, **all four** controls are disabled until exit → idle.
- [ ] **Matrix — paused:** Start enabled; Restart relabels to **Resume from N**; Pause + Stop disabled.
- [ ] **Stop confirm:** clicking Stop while running shows **`■ Confirm stop`** (red) and does NOT kill;
      a second click within ~3s kills the tree; waiting/clicking-away reverts the label.
- [ ] **Stop ≠ Error:** after a confirmed Stop, the pill shows `◌ STOPPING…` (grey, **no red**) then
      settles to `○ IDLE` — **never** `✕ ERROR`; orphan-check query returns ZERO autopilot processes.
- [ ] **Pause copy:** the Pause tooltip reads the exact "finishes the current step… use Stop to kill
      immediately." string; clicking Pause mid-step shows `Pausing — will stop after step N finishes…`
      while status **stays RUNNING** (does not lie/flip to paused early).
- [ ] **Pause completes:** the current step finishes, run.ps1 prints `Paused by request before step N.`
      and exits 0; pill flips to `⏸ PAUSED`; helper shows `Paused before step N. [Resume from N]`.
- [ ] **Resume from N:** clicking Resume respawns with `-StartAt N`; QueuePanel rows 1..N-1 show
      `skipped`; run begins at N.
- [ ] **Restart from row (per-row ↻):** hovering/focusing a QueuePanel exec row reveals `↻`; clicking
      it (while running) shows **`↻ Confirm restart from K`**, then on confirm stops + respawns at K,
      greying rows 1..K-1.
- [ ] **Restart no-confirm when idle:** Restart from K while `idle`/`done`/`error`/`paused` fires
      immediately (no confirm) since nothing live dies.
- [ ] **Restart from failed step:** after an `error`, Restart from the failed step N is offered and
      retries from N.
- [ ] **Stale PAUSE cleared:** leaving a stray `C:\tmp\autopilot\PAUSE`, then clicking Start, does NOT
      immediately pause at step 1 (start handler deletes the stale sentinel).
- [ ] **Picker bounds:** entering N=0 or N>total disables Restart with the `Enter a step 1–{total}`
      tooltip; a valid N enables it.
- [ ] **Keyboard:** Tab reaches Start→Pause→Stop→picker→Restart→row ↻ buttons in order; Enter/Space
      activate; focus ring (accent) visible; Esc cancels a pending destructive confirm.
- [ ] **Reload safety:** `location.reload()` mid-run repaints the correct button enable/disable from
      `getPipelineState()` (state in main) — controls reflect the live status, not a reset to idle.
- [ ] **Visual cohesion:** the control bar sits between StatusBar and QueuePanel on one compact row,
      same surface/border/tokens; buttons read as UI chrome (system-ui), not as log text.
- [ ] **Reduced motion:** no new animation; existing pulse stays gated; destructive-confirm revert is
      instantaneous.

---

## 16. Assumptions / Auto-decided defaults

Headless run, **no CONTEXT.md for Phase 5** — every otherwise-open question resolved with the most
conservative, convention-matching default and recorded here. (Mirrors RESEARCH §"Open Questions" /
"Assumptions Log".)

| # | Decision point | Default chosen | Rationale |
|---|---|---|---|
| A1 | Design system | Reuse Phase 3 `--sb-*` tokens; new `Controls.css` with `ctl-*` classes; no shadcn/lib | LOCKED minimal-deps; consistent with Phases 3–4; `Tool: none`. |
| A2 | Buttons render disabled vs hidden | **Disabled** (greyed, tooltip) per the §4 matrix; never hidden (except Restart→Resume relabel) | Stable, learnable bar on a tiny always-on-top panel; predictable affordance set. |
| A3 | START opts | Hardcode `workDir:'D:\\coding\\claude-session-manager'`, `gitCommit:true`, no `dryRun` | Matches steps.txt header; UI WorkDir/GitCommit toggles deferred to Phase 7 (persistence). RESEARCH A3. |
| A4 | `stopping` transient locks all controls | Yes — every button disabled during `stopping` | Avoids double-kill / restart-into-kill races; resolves to idle on exit. RESEARCH §State Model. |
| A5 | Terminal state after Stop | `stopping` → on exit → **`idle`** (clean slate) | RESEARCH Open-Q2 recommendation; simplest for the next Start. |
| A6 | Restart sequencing | **Main-composed `pipeline:restart`** preferred (renderer-sequenced stop→start acceptable) | Robust against renderer reload mid-restart. RESEARCH Open-Q3 / Pitfall 5. |
| A7 | Destructive guard | **Inline 2-step "Confirm" toggle** (3s, Esc/blur cancels), NOT a modal, only when a live run would die | Lightweight + safe for a solo always-on-top tool; no blocking dialog; no guard when nothing dies. |
| A8 | Per-row Restart wiring | QueuePanel gains an explicit `onRestartFrom?(n)` prop (over a shared event bus) | Testable, explicit data flow; minimal new surface; affordance is additive (read-only rendering unchanged). |
| A9 | Cancel-pause | **Optional** — build `pipeline:resume-cancel` + the `[Cancel pause]` sub-line if cheap; otherwise omit | Nice-to-have reversibility; the core pause lifecycle works without it. RESEARCH §State Model (optional channel). |
| A10 | `paused` hue/glyph | amber `--sb-status-waiting` + `⏸` (vs `waiting`'s `●`+⏳) | Reuses an existing token; disambiguated by glyph + label + absence of countdown. |
| A11 | `stopping` hue/glyph | idle-grey `--sb-status-idle`/`--sb-text-dim` + `◌`; **never** error red | Pitfall 2 — a user-stop must not read as a crash. |
| A12 | Restart enabled in nearly all states | Enabled everywhere except `stopping` | Restart is self-sequencing (stop-if-running + respawn) and is the universal recovery verb. |
| A13 | Pause disabled outside running/waiting | Yes | No current step to let finish → pause is meaningless; honest affordance. |
| A14 | Restart-while-running discards in-flight step | Accepted; guarded by the confirm; `-GitCommit` would `reset --hard` the partial anyway | RESEARCH §CTRL-04 / run.ps1 reset-before-retry. |
| A15 | run.ps1 editability | Assume the 3-line additive Option-A change is acceptable (no-op without sentinel) | RESEARCH A2 / Open-Q1. If run.ps1 is frozen, **CTRL-03 descopes to Stop-only** with explicit copy: replace Pause with a disabled button tooltip'd "Pause requires a run.ps1 update (not enabled)". Flagged, not assumed-away. |
| A16 | Button label font | system-ui (UI chrome), not the monospace log font | Buttons should read as controls, not as terminal text; matches the App shell wrapper. |
| A17 | Empty/no-pipeline state | Start enabled; bar otherwise quiet; optional helper "No run yet — press Start…" | Parallels Phase 4's `(no pipeline loaded)` tone; Start is always the entry point. |

---

## Design System

| Property | Value |
|----------|-------|
| Tool | none |
| Preset | not applicable |
| Component library | none (plain CSS + `--sb-*` custom properties) |
| Icon library | none (Unicode glyphs: `▶ ⏸ ■ ↻ ◌ ○ ● ✓ ✕`) |
| Font | system-ui (control labels) + `ui-monospace, 'Cascadia Code', Consolas, monospace` (status/log) |

## Spacing Scale

| Token | Value | Usage |
|-------|-------|-------|
| xs | 4px | button glyph→label gap, row padding |
| sm | 8px | inter-button gap, control-bar padding |
| md | 12px | button horizontal padding (matches existing `4px 12px`), bar→panel rhythm |

Exceptions: none (dense compact tool; values are multiples of 4).

## Typography

| Role | Size | Weight | Line Height |
|------|------|--------|-------------|
| Button label | 12px | 600 | 1 (single-line) |
| Pill / status | 11px | 600 | 1 |
| Tooltip / helper / banner | 11px | 400 | 1.4 |
| Log / monospace body | 12px | 400 | 1.5 |

## Color

| Role | Value | Usage |
|------|-------|-------|
| Dominant (60%) | `#1b1b1f` | window / shell background |
| Secondary (30%) | `#202127` / `#2a2c34` | control bar surface, button bg, picker |
| Accent (10%) | `#58a6ff` | Start primary border tint, focus rings, progress fill (P3) |
| Destructive | `#f85149` | Stop hover + Restart-while-running hover/confirm, ERROR pill |

Accent reserved for: primary **Start** button border tint, `:focus-visible` rings, and the Phase-3
progress-bar fill — nothing else. Destructive red reserved for: **Stop** hover/confirm, **Restart**
hover/confirm while a run is live, and the `✕ ERROR` pill. `stopping` uses grey, never red.

## Copywriting Contract

| Element | Copy |
|---------|------|
| Primary CTA | **Start** |
| Empty state heading | (no heading — dense bar) |
| Empty state body | `No run yet — press Start to launch the pipeline.` |
| Error state | `Step {N} failed. Restart from step {N} to retry, or Start a fresh run.` |
| Destructive confirmation | **Stop:** click → `Confirm stop` (red); 2nd click within 3s kills the tree. **Restart (running):** click → `Confirm restart from {N}`; 2nd click stops + respawns at N. Esc/blur/timeout cancels. |

## Registry Safety

| Registry | Blocks Used | Safety Gate |
|----------|-------------|-------------|
| (none) | none | not applicable — no shadcn, no third-party registries |

## Checker Sign-Off

- [ ] Dimension 1 Copywriting: PASS
- [ ] Dimension 2 Visuals: PASS
- [ ] Dimension 3 Color: PASS
- [ ] Dimension 4 Typography: PASS
- [ ] Dimension 5 Spacing: PASS
- [ ] Dimension 6 Registry Safety: PASS

**Approval:** pending
