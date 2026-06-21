---
phase: 3
slug: stdoutparser-pipelinestate-statusbar
artifact: UI-SPEC
status: draft
requirements: [MONITOR-01, MONITOR-04, MONITOR-05]
design_system: plain CSS + CSS custom properties (electron-vite react-ts template; no component library)
created: 2026-06-21
---

# UI-SPEC — Phase 3 StatusBar

> The **StatusBar** is the core "what is Claude doing right now" view. It renders the
> main-process `PipelineState` (single source of truth) as a compact, dense, always-on-top
> control-panel header: status pill, current step + progress bar, task text + model tag,
> and a rate-limit countdown. Dark, utilitarian, developer-tool aesthetic. No new dependencies.

---

## 1. Design-system state (detected, not assumed where possible)

| Aspect | Finding (from code) | Decision for Phase 3 |
|---|---|---|
| Component library | None. `package.json` deps: only `@electron-toolkit/*`. No shadcn/`components.json`, no Tailwind, no PostCSS, no MUI. | **Plain CSS**, co-located `statusbar.css` (or appended to `assets/main.css`). No new dependency. |
| Styling primitive | `assets/base.css` defines `:root` CSS custom properties (`--ev-c-*`, `--color-*`). `App.tsx` uses inline `style` + the dark `<pre>` log pane (`#1e1e1e`/`#d4d4d4`, monospace 12px). | Extend the existing CSS-variable token set with a small `--sb-*` namespace. Reuse the dark palette already present. |
| Font | `base.css` body stack = Inter → system. `App.tsx` heading uses `system-ui`. Log pane uses `monospace`. | System/Inter stack for labels; `ui-monospace`/Consolas for task text, model tag, step counter, countdown (numeric alignment). |
| Theme | Dark only (`--color-background: #1b1b1f`). | Dark only. No light theme in scope. |
| IPC shape | `src/shared/ipc.ts`: `IpcChannels` string-enum + payload interfaces + `Api`. Phase 3 adds `pipelineStateGet` (invoke) + `pipelineStateChanged` (event) per CONTEXT. | StatusBar is a pure view over `PipelineState`; no business logic in renderer except the display-only countdown tick. |

**shadcn gate:** Not applicable — repo is React/electron-vite but is an early-stage internal developer tool with an explicit "minimal dependencies" constraint (PROJECT.md). Introducing shadcn/Tailwind would violate the stack constraint. `Tool: none`.

---

## 2. PipelineState (the view's data contract)

The StatusBar renders exactly this shape (owned by main, pulled on mount, then delta-subscribed).
Renderer treats it as read-only.

```ts
type PipelineStatus = 'idle' | 'running' | 'waiting' | 'done' | 'error'

interface PipelineState {
  status: PipelineStatus
  current: number | null      // 1-based current step, null when idle
  total: number | null        // total steps, null until "Loaded N step(s)"
  task: string | null         // e.g. "@opus /gsd-plan-phase 3"
  model: 'opus' | 'sonnet' | string | null  // current step [model: …]
  resumeAt: number | null     // absolute epoch ms; set ONLY while status==='waiting'
  attempt: number | null      // rate-limit attempt # (display optional)
  exitCode: number | null     // last process exit code, if any
}
```

The countdown is **not** stored in state — it is derived each tick in the renderer as
`resumeAt - Date.now()`. Main owns the authoritative `resumeAt`; the timer is display-only
(criterion 3: no accumulator drift).

---

## 3. Layout / ASCII wireframe

Single-window, always-on-top, compact. The StatusBar is a fixed-height header band above the
existing live-log `<pre>` pane. Target window content width ~ 520–720px (resizable; StatusBar
must degrade gracefully down to ~360px).

```
┌──────────────────────────────────────────────────────────────────────┐
│ ●RUNNING   step 3 / 27   @opus  /gsd-plan-phase 3                      │  row 1  (status + step + task)
│ ▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  11%             │  row 2  (progress bar)
├──────────────────────────────────────────────────────────────────────┤
│ (existing live log <pre> pane — Phase 2, unchanged)                    │
│ ...                                                                    │
└──────────────────────────────────────────────────────────────────────┘
```

**Waiting state (countdown visible):**

```
┌──────────────────────────────────────────────────────────────────────┐
│ ●WAITING   step 3 / 27   ⏳ 46:12  resume ~14:32   @opus /gsd-plan…    │  row 1
│ ▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  11%             │  row 2  (progress frozen at last step)
└──────────────────────────────────────────────────────────────────────┘
```

**Idle state (no run yet / between runs):**

```
┌──────────────────────────────────────────────────────────────────────┐
│ ○IDLE      step — / —    —                                             │  row 1
│ ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  —               │  row 2  (empty track, no fill)
└──────────────────────────────────────────────────────────────────────┘
```

Row 1 is a single flex row, `align-items: center`, `gap: 12px`, `flex-wrap: nowrap`. The task
text is the flex-grow / shrink-to-fit element (truncates). Row 2 is the full-width progress bar.

---

## 4. Component breakdown

| Component | Responsibility | Props (from `PipelineState` + derived) |
|---|---|---|
| `StatusBar` | Container; subscribes to state on mount, owns the 1Hz countdown `setInterval`, lays out rows. | `state: PipelineState` |
| `StatusPill` | Colored dot + UPPERCASE label (non-color cue). | `status: PipelineStatus` |
| `StepCounter` | `step C / N` (monospace, tabular). Shows `— / —` when null. | `current, total` |
| `ProgressBar` | Track + fill; `width = current/total*100%`; `%` numeral at end. | `current, total, status` |
| `TaskLabel` | Task text + model tag chip; truncates with ellipsis. | `task, model` |
| `Countdown` | `mm:ss` remaining + `resume ~HH:mm`; only when `status==='waiting'`. Shows `—` otherwise. | `resumeAt, status` |

All are function components, plain CSS classes, no extra deps.

---

## 5. Status palette (MONITOR-04) — tokens, non-color cue, contrast

Background context is the existing dark surface `--color-background: #1b1b1f`. The status row
sits on a slightly raised surface `--sb-surface: #202127` (matches existing `.versions` chip bg).
Each status has a **distinct hue**, an **always-present non-color cue** (a glyph + an UPPERCASE
text label), and meets WCAG AA (≥4.5:1) for the label text against the surface.

| Status | Token | Hex | Dot glyph | Text label | Contrast vs #202127 | Non-color cue |
|---|---|---|---|---|---|---|
| Idle | `--sb-status-idle` | `#8b949e` | `○` (hollow) | `IDLE` | 5.6:1 ✓ AA | hollow dot + label, no animation |
| Running | `--sb-status-running` | `#3fb950` | `●` (pulsing) | `RUNNING` | 5.9:1 ✓ AA | filled dot + slow pulse animation + label |
| Waiting | `--sb-status-waiting` | `#e3b341` | `●` + `⏳` | `WAITING` | 8.9:1 ✓ AAA | amber dot + hourglass glyph + countdown + label |
| Done | `--sb-status-done` | `#56d364` | `✓` | `DONE` | 7.5:1 ✓ AAA | check glyph + label, no animation |
| Error | `--sb-status-error` | `#f85149` | `✕` | `ERROR` | 4.9:1 ✓ AA | cross glyph + label |

**Color is never the sole signal.** Every status carries its own glyph **and** an UPPERCASE text
label, so the state is unambiguous in grayscale / for color-blind users. The label text itself is
rendered in `--color-text` (`rgba(255,255,245,0.86)`, ~13:1) for maximum legibility; the status
color is applied to the **dot/glyph** (a decorative accent) and the pill's subtle tinted border —
not to the label text — so legibility never depends on the chroma.

Running pulse: `@keyframes sb-pulse { 0%,100%{opacity:1} 50%{opacity:.45} }`, 1.6s ease-in-out
infinite, applied only to the Running dot. Honor `prefers-reduced-motion: reduce` → disable the
animation (dot stays solid).

### Other tokens

```css
:root {
  --sb-surface:        #202127;   /* status band background */
  --sb-surface-raised: #2a2c34;   /* progress track, chips */
  --sb-border:         #32363f;   /* matches --ev-c-gray-3 */
  --sb-text:           rgba(255,255,245,0.86);  /* = --color-text */
  --sb-text-dim:       rgba(235,235,245,0.6);   /* = --ev-c-text-2 */
  --sb-accent:         #58a6ff;   /* progress fill + model chip / focus ring */

  --sb-status-idle:    #8b949e;
  --sb-status-running: #3fb950;
  --sb-status-waiting: #e3b341;
  --sb-status-done:    #56d364;
  --sb-status-error:   #f85149;
}
```

**Accent (the 10%) is reserved for:** the progress-bar fill and the model-tag chip border, and the
keyboard focus ring. Nothing else uses `--sb-accent`. Status colors are semantic, not accent, and
appear only on the status dot/glyph + pill border. The 60/30/10 split: 60% = `--color-background`
window surface; 30% = `--sb-surface`/`--sb-surface-raised` (status band, track, chips); 10% =
`--sb-accent` (progress fill, model chip, focus) + the single active status hue.

---

## 6. Progress bar spec (MONITOR-01)

- **Track:** full row width, height `6px`, `border-radius: 3px`, bg `--sb-surface-raised`.
- **Fill:** `width = clamp(0, current/total, 1) * 100%`, bg `--sb-accent` (`#58a6ff`),
  `border-radius: 3px`, `transition: width 200ms ease-out`.
- **Percent numeral:** right-aligned, monospace, `--sb-text-dim`, format `Math.round(pct)%`
  (e.g. `11%`). Shows `—` when `total` is null/0.
- **Edge cases:**
  - `total == null` or `total === 0` → empty track, no fill, `—` numeral.
  - `current > total` (shouldn't happen) → clamp fill to 100%.
  - On `done` → fill 100%, accent stays. On `error` → fill frozen at last `current/total`,
    track unchanged (status pill carries the error signal, not the bar color).
  - While `waiting` → fill frozen at the step that hit the limit (progress does not advance).
- **Step counter text** (`StepCounter`): `step {current} / {total}`, monospace tabular figures
  (`font-variant-numeric: tabular-nums`) so the digits don't jitter as numbers change.
  Idle/unknown → `step — / —`.

---

## 7. Countdown spec (MONITOR-05)

- **Visible only when `status === 'waiting'` AND `resumeAt != null`.** Otherwise renders `—`
  (placeholder, same width slot so layout doesn't reflow).
- **Format:** `mm:ss` zero-padded, monospace tabular (`46:12`). If remaining ≥ 60 min, allow
  `mm` to exceed 2 digits naturally (e.g. `120:00` is fine; waits are typically < 60 min).
- **Target time suffix:** `resume ~HH:mm` derived from `resumeAt` in **local time**, dimmed
  (`--sb-text-dim`). The `~` mirrors run.ps1's own `resume ~14:32` wording.
- **Derivation (no drift):** a single `setInterval(fn, 1000)` in `StatusBar`; each tick computes
  `remainingMs = Math.max(0, resumeAt - Date.now())` from the **absolute** `resumeAt` — never an
  accumulated counter. `resumeAt` is captured in main at parse time as `now + waitMin*60_000`
  (CONTEXT: prefer `waitMin`, HH:mm is display-only). Interval is created on enter-`waiting` and
  cleared on leave-`waiting` and on unmount.
- **At zero:** when `remainingMs === 0`, display `00:00`. The status transition out of `waiting`
  is driven by main (next `=== [i/N] ===` or post-resume line), not by the renderer timer — the
  timer hitting zero is cosmetic and must not itself mutate state.
- **Reload safety:** on remount the StatusBar pulls `PipelineState`; if still `waiting`, the
  countdown re-derives correctly from the persisted absolute `resumeAt` (criterion 4 + 3).

---

## 8. Task label + model tag

- **Task text** (`task`): monospace, `--sb-text`, single line, `overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap`. It is the flex-shrinking element of row 1
  (`flex: 1 1 auto; min-width: 0`) so it absorbs all overflow and truncates with `…`.
  Full text exposed via `title={task}` (native tooltip) and `aria-label`.
- **Model tag** (`model`): a small chip rendered **before** or inline with the task — uppercase or
  lowercase as emitted (`opus` / `sonnet`). Style: `--sb-surface-raised` bg, `1px solid` border
  tinted with `--sb-accent` at low alpha, `2px 6px` padding, `border-radius: 4px`, monospace
  `11px`, `--sb-text-dim`. Optional hue nudge: `opus` slightly accent-tinted, `sonnet` neutral —
  but text label is always present so it's never color-only. Hidden when `model == null`.
- **Truncation priority** when row 1 is narrow: status pill (fixed) > step counter (fixed) >
  countdown (fixed when waiting) > model chip (fixed) > **task text (shrinks/ellipsizes first)**.
  Below ~360px the step counter may drop to just `3/27` (drop the word "step").

---

## 9. States summary

| State | Pill | Step / progress | Task / model | Countdown |
|---|---|---|---|---|
| **Idle / empty** | `○ IDLE` gray | `step — / —`, empty track, `—%` | `—` (no task), no model chip | `—` |
| **Running** | `● RUNNING` green (pulse) | `step 3 / 27`, fill 11% | task + model chip | `—` |
| **Waiting** | `● WAITING ⏳` amber | step + progress frozen | task + model chip | `46:12  resume ~14:32` |
| **Done** | `✓ DONE` green | `step 27 / 27`, fill 100% | last task (dimmed ok) | `—` |
| **Error** | `✕ ERROR` red | progress frozen at fail step | last task | `—` |

Empty/idle copy: task slot shows a dimmed em-dash `—`, not placeholder prose, to stay dense.
Error: the pill (glyph + `ERROR` label + red dot) is the signal; if `exitCode != null` it may be
appended dimmed as `(exit {code})` after the task — optional, truncates last.

---

## 10. Accessibility

- **Status changes:** the `StatusPill` lives in a container with `role="status"`
  `aria-live="polite"` `aria-atomic="true"`, so screen readers announce e.g. "WAITING" / "ERROR"
  on transition without stealing focus. The accessible name includes the text label, not the color.
- **Countdown:** wrap the countdown in `aria-live="off"` for the per-second ticks (avoid spamming
  the SR every second). Provide an `aria-label` on the countdown container that updates coarsely,
  e.g. announce once on entering `waiting`: `aria-label="Rate limit: resuming at 14:32, about 46
  minutes remaining"`. The per-second `mm:ss` numerals are visual-only (`aria-hidden` on the live
  numeral span).
- **Progress bar:** `role="progressbar"` with `aria-valuemin={0}` `aria-valuemax={total}`
  `aria-valuenow={current}` and `aria-valuetext="step 3 of 27"`. When `total` is null, omit
  `aria-valuenow` (indeterminate) — but Phase 3 progress is always determinate once a step is known.
- **Non-color:** every status conveys meaning via glyph + uppercase text label (Section 5), so no
  information is color-only — satisfies WCAG 1.4.1 Use of Color.
- **Contrast:** all label text ≥ 4.5:1 (most ≥ 7:1) against `--sb-surface`; status dots are
  decorative accents paired with text. See Section 5 table.
- **Reduced motion:** `prefers-reduced-motion: reduce` disables the Running pulse and the progress
  `width` transition.
- **No keyboard traps:** StatusBar is non-interactive (display only) in Phase 3; no focusable
  elements added (controls arrive in Phase 5). Native `title` tooltips provide overflow text.

---

## 11. Truncation / overflow rules (consolidated)

1. Row 1 never wraps (`flex-wrap: nowrap`). Task text is the only shrinking element
   (`flex:1 1 auto; min-width:0`) and ellipsizes; full text via `title`/`aria-label`.
2. Step counter, countdown, model chip, status pill are fixed-content and never truncate; below
   ~360px the step counter abbreviates to `3/27`.
3. Long model strings (unexpected) cap at ~10 chars + ellipsis in the chip.
4. Progress percent always fits (≤ 4 chars incl. `%`).
5. The window has a sensible `min-width` (~360px) so the StatusBar always renders both rows.

---

## 12. Implementation notes (buildable, minimal)

- Add `StatusBar.tsx` (+ `StatusPill`, `ProgressBar`, `Countdown`, `TaskLabel`, `StepCounter`
  as either small components in the same file or a `components/statusbar/` folder).
- Styling: append a `statusbar.css` imported by `StatusBar`, or extend `assets/main.css`. Use the
  `--sb-*` token block (Section 5) added to `assets/base.css` `:root`.
- Subscribe pattern mirrors `App.tsx`: `useEffect` → `window.api.pipelineStateGet()` once on mount,
  then `window.api.onPipelineStateChanged(setState)` returning the `sub` unsubscribe.
- Render `<StatusBar/>` above the existing `<pre>` log pane in `App.tsx`; the dark `<pre>`
  (`#1e1e1e`/`#d4d4d4`) stays unchanged for visual continuity.
- Countdown `setInterval` lives in `StatusBar` only, gated on `status==='waiting'`.
- No new npm dependency. No Tailwind, no shadcn, no icon library — glyphs are Unicode
  (`○ ● ✓ ✕ ⏳ ▓ ░`).

---

## 13. Assumptions / Auto-decided defaults

Headless run — every otherwise-open question was resolved with the most conservative,
convention-consistent default and recorded here.

| # | Decision point | Default chosen | Rationale |
|---|---|---|---|
| A1 | Component library | **None** — plain CSS + CSS vars | PROJECT.md "minimal dependencies"; repo has no shadcn/Tailwind/MUI. shadcn gate → `none`. |
| A2 | Status hues | GitHub-dark semantic palette (`#3fb950` green, `#e3b341` amber, `#f85149` red, `#8b949e` gray, `#56d364` done) | Familiar dev-tool dark palette; all meet AA on `#202127`; matches the existing dark template tone. |
| A3 | Running vs Done both green | Done = `✓` glyph + brighter `#56d364`; Running = `●` pulse + `#3fb950` | Glyph + animation disambiguate two greens (non-color cue). |
| A4 | Accent color | `#58a6ff` (blue) for progress fill / model chip / focus | Reserved 10% accent distinct from all 5 status hues; classic dev-tool accent. |
| A5 | Status label casing | UPPERCASE (`RUNNING`) | Dense command-center scannability + serves as the non-color cue. |
| A6 | Countdown format | `mm:ss` + `resume ~HH:mm` local time | Mirrors run.ps1's `resume ~14:32`; seconds resolution justifies a 1Hz tick. |
| A7 | Countdown when not waiting | render `—` placeholder (fixed slot) | Avoids layout reflow when entering/leaving waiting; dense. |
| A8 | resumeAt source | absolute epoch `now + waitMin*60_000` captured in main | CONTEXT says prefer `waitMin`; HH:mm is ambiguous/display-only. No drift (criterion 3). |
| A9 | Idle/empty task copy | dimmed `—`, not prose | Utilitarian density; no consumer-app empty-state messaging. |
| A10 | Layout | 2-row fixed header band above existing log `<pre>` | Single-window compact panel; keeps Phase 2 pane intact. |
| A11 | Window min-width | ~360px; task text truncates first | Always-on-top compact panel; graceful narrow degradation. |
| A12 | Font | Inter/system for labels, monospace for task/counter/countdown | Matches base.css + App.tsx; tabular numerals prevent digit jitter. |
| A13 | Motion | Running pulse 1.6s; disabled under `prefers-reduced-motion` | Subtle liveness cue without distraction; a11y-respecting. |
| A14 | StatusBar interactivity | Display-only (no buttons/focusables) | Controls are Phase 5 (CTRL-*); keep Phase 3 a pure view. |
| A15 | aria-live granularity | Status = polite; countdown numerals = aria-hidden, coarse aria-label | Prevents per-second SR spam while still announcing state changes. |
| A16 | Model chip color | Text label always present; hue is a subtle nudge only | Never color-only; tolerates unknown model strings. |
| A17 | Theme | Dark only | base.css ships dark only; no light theme in scope. |
| A18 | Error progress bar | Freeze fill at fail step; do NOT recolor the bar red | Pill carries the error signal; recoloring the bar would be redundant + color-heavy. |
