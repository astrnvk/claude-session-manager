---
phase: 4
slug: queuestore-queuepanel
artifact: UI-SPEC
status: draft
requirements: [MONITOR-03, QUEUE-01]
design_system: plain CSS + CSS custom properties (reuses Phase 3 `--sb-*` token set; no component library)
created: 2026-06-21
depends_on: [3]
---

# UI-SPEC — Phase 4 QueuePanel (read-only)

> The **QueuePanel** is the "where are we in the *whole run*" view. Where Phase 3's StatusBar
> renders the single current step, QueuePanel renders the **entire pipeline** as a vertical,
> scrollable list of executable steps, each with a live per-step status (pending / running /
> done / error / skipped). It is **read-only** — no buttons, no editing, no controls (those are
> Phases 5/6). It reuses Phase 3's StatusBar visual vocabulary verbatim (glyphs, status hues,
> `sb-*` tokens, chip look) so the two components read as one app. No new dependency, no CSS
> framework — plain `QueuePanel.css` with `qp-*` classes mirroring `StatusBar.css`.

---

## 1. Design-system state (detected, not assumed)

| Aspect | Finding (from code) | Decision for Phase 4 |
|---|---|---|
| Component library | None. Repo is electron-vite + React 19 + plain CSS. No shadcn/`components.json`, no Tailwind/PostCSS/MUI (confirmed Phase 3 §1). | **Plain CSS**, co-located `QueuePanel.css`. No new dependency. shadcn gate → `Tool: none`. |
| Existing tokens | Phase 3 shipped a `--sb-*` token block in `assets/base.css :root` (status hues, surfaces, border, accent, text). `StatusBar.css` consumes them via `var(--sb-*, <fallback>)`. | **Reuse the `--sb-*` tokens as-is.** QueuePanel introduces **no new color tokens** — every `qp-*` class references the same `--sb-status-*`, `--sb-surface*`, `--sb-border`, `--sb-text*`, `--sb-accent` values. |
| Status vocabulary | `StatusBar.tsx` defines `STATUS_GLYPHS` (`○ ● ✓ ✕`) + `STATUS_LABELS`, the `sb-pill sb-pill--<status>` BEM-ish scheme, and `sb-dot--pulse` (1.6s `sb-pulse` keyframes, reduced-motion gated). | **Reuse the same glyphs and the same pulse.** QueuePanel maps its 5 per-step statuses onto the same glyph/hue/animation set so the language is identical. |
| Font | `StatusBar.css` uses `ui-monospace, 'Cascadia Code', Consolas, monospace` (12px). `App.tsx` log `<pre>` uses `monospace` 12px on `#1e1e1e`/`#d4d4d4`. `App.tsx` shell uses `system-ui` 16px padding. | Monospace (same stack as StatusBar) for the **task text** so rows align with the log pane; system/monospace mix matches the established look. |
| Theme | Dark only (`--color-background: #1b1b1f`, `--sb-surface: #202127`). | Dark only. No light theme in scope. |
| IPC shape | Phase 4 adds (additive) `queue:get` (invoke) + `queue:changed` (event), `QueueStep`/`QueueState` types, and `Api.getQueue()` + `Api.onQueue(cb)`. Mirrors Phase 3's `getPipelineState()`/`onPipelineState()`. | QueuePanel is a **pure view** over `QueueState`: pull on mount, subscribe to deltas, render. **No timers** (queue has no countdown — unlike StatusBar's `setInterval`). No `Date.now()` in the renderer. |

**shadcn gate:** Not applicable (same rationale as Phase 3 — internal dev tool, "minimal dependencies"
constraint in PROJECT.md). `Tool: none`.

---

## 2. QueueState (the view's data contract)

QueuePanel renders exactly this shape (owned by main = `QueueStore`, mirroring `PipelineTracker`).
Pulled on mount, then delta-subscribed. Renderer treats it as **read-only**.

```ts
// per-step status — the 5 LOCKED statuses, precedence: error > done > running > skipped > pending
type QueueStepStatus = 'pending' | 'running' | 'done' | 'error' | 'skipped'

// per-executable-step display kind (run.ps1 classification — display only)
type QueueStepKind = 'model' | 'shell' | 'plain'

interface QueueStep {
  execIndex: number          // 1-based execution index (only executable lines have one)
  status: QueueStepStatus
  kind: QueueStepKind        // 'model' | 'shell' | 'plain'
  model?: 'opus' | 'sonnet' | 'haiku' | string  // present iff kind==='model'
  task: string               // display text (marker stripped: the claude task or shell command)
}

interface QueueState {
  steps: QueueStep[]         // executable steps in execution order; [] before any steps.txt is loaded
  total: number | null       // total executable steps (== steps.length once loaded); null when empty
  startAt: number | null     // 1-based "Starting at M" from `loaded`; steps with execIndex < M are skipped
}
```

Notes for the view:
- **`steps` is already filtered to executable lines.** The lossless model (every physical line +
  raw text, comments/blanks preserved) lives in main for Phase 6; **Phase 4's QueuePanel never sees
  or renders comment/blank physical lines** (see §6 for the contract on comments).
- The renderer does **not** compute status — main's `reduceQueue` already applied the
  `loaded/step/committed/noChanges/stopping/exit` event grammar (CONTEXT §"reducer's grammar") and
  the precedence rule. QueuePanel just maps `status → glyph/hue/class`.
- Empty `steps: []` (and `total: null`) = the **no-pipeline-loaded** state (§5, §7).

---

## 3. Layout / ASCII wireframe

QueuePanel mounts in `App.tsx` **below `<StatusBar/>`** and near the existing live-log `<pre>` pane.
It is a bounded, vertically scrollable list. Target the same width band as StatusBar/the log pane.

```
┌──────────────────────────────────────────────────────────────────────┐
│ ●RUNNING  step 3 / 27 …                          (StatusBar, Phase 3) │
├──────────────────────────────────────────────────────────────────────┤
│  Pipeline · 3 / 27                                       (qp-header)  │   header: total + done count
│ ┌────────────────────────────────────────────────────────────────┐   │
│ │ ✓  1  [opus]  /gsd-discuss-phase 4                              │   │ done
│ │ ✓  2  [shell] cd C:\tmp\autopilot                              │   │ done
│ │ ●  3  [opus]  /gsd-plan-phase 4                                 │   │ running (● pulse, accent)
│ │ ○  4  [sonnet] /gsd-execute-phase 4 — task 1 of th…            │   │ pending (dim)
│ │ ○  5         npm test                                           │   │ pending
│ │ …                                                                │   │ (scrolls)
│ │ ○ 27  [opus]  /gsd-verify-phase 4                               │   │ pending
│ └────────────────────────────────────────────────────────────────┘   │
├──────────────────────────────────────────────────────────────────────┤
│ (existing live-log <pre> pane — App.tsx, unchanged: #1e1e1e/#d4d4d4)  │
└──────────────────────────────────────────────────────────────────────┘
```

Each row is a single flex line, `align-items: center`, `gap`, `flex-wrap: nowrap`:
```
[glyph]  [execIndex]  [kind affordance]  [task text (flex-grow, truncates →…)]
```
- **glyph** — fixed-width status icon (`○ ● ✓ ✕`, or skipped treatment), colored by status hue.
- **execIndex** — right-aligned tabular number (e.g. ` 3`, `27`), `--sb-text-dim`, fixed gutter
  width (`min-width: 2.5ch; text-align: right; font-variant-numeric: tabular-nums`) so digits align.
- **kind affordance** — model chip (reuses `sb-model-chip` look) for `kind==='model'`; a shell glyph
  (`$` or `»`) for `kind==='shell'`; nothing for `kind==='plain'` (fixed-width slot so tasks align).
- **task text** — the only shrinking element (`flex: 1 1 auto; min-width: 0`), monospace, truncates
  with ellipsis; full text via native `title` + `aria-label` (mirrors `sb-task`).

The list container (`qp-list`) is `max-height`-bounded and `overflow-y: auto` (§9). The `qp-header`
is a one-line summary above the list (non-interactive).

---

## 4. Component breakdown

| Component | Responsibility | Data |
|---|---|---|
| `QueuePanel` | Container. Subscribes to `QueueState` on mount (pull-then-subscribe, **no timer**). Renders header + scrollable list. Self-subscribes — **no props** (mirrors StatusBar). | internal `state: QueueState` |
| `QueueHeader` (inline) | One-line summary: `Pipeline · {doneCount} / {total}` (done count derived from `steps`). Shows `Pipeline · no steps loaded` when empty. | derived from `state` |
| `QueueRow` (inline / `.map`) | One executable step: status glyph + execIndex + kind affordance + task. Pure presentational. | `step: QueueStep` |

All function components, plain `qp-*` CSS classes, no extra deps. `QueueRow` may be an inline
`steps.map(...)` rather than a separate component file — keep it minimal, mirror StatusBar's
single-file approach.

**Self-subscription effect (mirror StatusBar exactly, minus the countdown):**
```tsx
const [state, setState] = useState<QueueState>(INITIAL_QUEUE)  // { steps: [], total: null, startAt: null }

useEffect(() => {
  window.api.getQueue().then(setState).catch(() => {})
  const unsub = window.api.onQueue(setState)
  return unsub
}, [])
```
No second `useEffect`, no `setInterval`, no `Date.now()` — the queue has no countdown (LOCKED).

---

## 5. Per-step status palette (MONITOR-03) — reused Phase 3 tokens

QueuePanel **reuses Phase 3's exact token values** (quoted from `StatusBar.css` / `assets/base.css`
`:root`). No new hexes are introduced. Color is **never the sole signal** — every status carries a
distinct glyph (and skipped additionally carries a muted "skipped" tag / strikethrough), so state is
unambiguous in grayscale and for color-blind users. Glyphs match StatusBar's `STATUS_GLYPHS`.

| Per-step status | Reused token | Hex (from `StatusBar.css`) | Glyph | Non-color cue | Maps to StatusBar concept |
|---|---|---|---|---|---|
| **pending** | `--sb-status-idle` | `#8b949e` | `○` (hollow) | hollow dot, dim text, no animation | StatusBar `idle` glyph/hue |
| **running** | `--sb-status-running` | `#3fb950` | `●` (filled, **pulse**) | filled dot + **`sb-dot--pulse`** (1.6s, reduced-motion gated) | StatusBar `running` |
| **done** | `--sb-status-done` | `#56d364` | `✓` | check glyph, no animation | StatusBar `done` |
| **error** | `--sb-status-error` | `#f85149` | `✕` | cross glyph, full-opacity text | StatusBar `error` |
| **skipped** | `--sb-text-dim` | `rgba(235,235,245,0.6)` | `○` (hollow, dimmed) | **muted `skipped` tag** + strikethrough task text, lowest visual weight | (new per-step concept; no StatusBar pill — uses dim token) |

**Why these mappings:**
- pending reuses the **idle** grey (`#8b949e`) + hollow `○` — a not-yet-reached step is the
  whole-run analogue of idle.
- running reuses the **running** green (`#3fb950`) + filled `●` + the **same `sb-dot--pulse`
  animation** so the live step pulses identically to the StatusBar dot.
- done reuses the brighter **done** green (`#56d364`) + `✓` — disambiguated from running's `●` by
  glyph + the absence of pulse (the same green-vs-green disambiguation StatusBar already uses, §A3 P3).
- error reuses the **error** red (`#f85149`) + `✕`.
- skipped is intentionally the **lowest-weight** treatment: it is not a failure and not a success, so
  it uses the dim text token (no saturated hue), a muted `skipped` tag, and strikethrough on the task
  text. This keeps skipped rows visually recessive (they were deliberately not run via `Starting at M`).

### Token block (already present from Phase 3 — DO NOT redefine, reference only)

```css
/* assets/base.css :root  — shipped by Phase 3; QueuePanel only consumes these */
--sb-surface:        #202127;   /* panel/header surface */
--sb-surface-raised: #2a2c34;   /* row hover, chips, kind affordance bg */
--sb-border:         #32363f;   /* row separators, panel border */
--sb-text:           rgba(255, 255, 245, 0.86);  /* task text */
--sb-text-dim:       rgba(235, 235, 245, 0.6);   /* execIndex, skipped, meta */
--sb-accent:         #58a6ff;   /* model-chip border tint, focus ring */

--sb-status-idle:    #8b949e;   /* pending */
--sb-status-running: #3fb950;   /* running */
--sb-status-waiting: #e3b341;   /* (unused by QueuePanel — queue has no 'waiting' per-step status) */
--sb-status-done:    #56d364;   /* done */
--sb-status-error:   #f85149;   /* error */
```

**Accent (the 10%) stays reserved** for the model-chip border tint and the focus ring — exactly as
Phase 3 reserved it. Status hues are semantic and appear only on the per-row glyph. The 60/30/10
split is unchanged: 60% window surface (`--color-background`), 30% panel/row surfaces
(`--sb-surface` / `--sb-surface-raised`), 10% accent + the per-row active status hue.

`--sb-status-waiting` (amber) is **not used** by QueuePanel — the queue has no per-step "waiting"
state. A usage-limit (`limit{…}`) keeps the step **running** (CONTEXT: waiting is a pipeline-level
concept owned by StatusBar). The amber pill lives in StatusBar; QueuePanel does not duplicate it.

---

## 6. Comments & blank lines — the rendering contract (DECIDED)

**Contract: QueuePanel renders ONLY executable steps.** The read-only list is driven entirely by
`QueueState.steps`, which main has already filtered to executable lines (each with an `execIndex`).

- **Blank lines:** NOT rendered. (Preserved in main's lossless model for Phase 6 round-trip only.)
- **Comment lines (`#…`):** NOT rendered as rows in Phase 4. (Also preserved in main's lossless model
  for Phase 6.) This is the simplest correct option and avoids any mismatch between displayed row
  numbers and `execIndex` (stdout `step N` = Nth **executable** line, never physical line N — CONTEXT
  §grammar). Rendering only executable steps guarantees the displayed list is 1:1 with `execIndex`.

**Rationale (locked):** Phase 4 must NOT be required to render every physical line. Mapping comments
to rows would either (a) break the `execIndex ↔ row` alignment, or (b) require a second numbering
scheme — both add risk for zero read-only value. Section-header comments as group dividers are an
**explicit non-goal for Phase 4** (deferred; see below). The lossless model exists to *enable* Phase 6
editing, not to drive Phase 4 rendering.

**Optional, nice-to-have (NOT required — do not block on it):** if it is cheap, a leading
section-header comment block (`# === Plan ===`) MAY be shown as a non-interactive `qp-divider` row
(dim, no glyph, no execIndex, `aria-hidden` or `role="separator"`). This is purely decorative grouping
and must never alter `execIndex` numbering. If there is any implementation friction, **omit it** —
the executable-only list is the contract.

---

## 7. States table

| State | `QueueState` | Header | List body |
|---|---|---|---|
| **Empty / no pipeline loaded** | `steps: []`, `total: null` | `Pipeline · no steps loaded` (dim) | Placeholder row: `(no pipeline loaded)` dim, centered — mirrors App.tsx's `(output will appear here)`. No glyphs. |
| **Loading / loaded, not started** | `steps: [...]`, all `status: 'pending'`, `startAt: 1` | `Pipeline · 0 / N` | All rows `○` pending (dim grey). No pulse anywhere. |
| **Running** | rows 1..C-1 `done`, row C `running`, rows C+1..N `pending` | `Pipeline · {C-1} / N` (done count) | rows 1..C-1 `✓` green; row C `●` green **pulsing**; rows C+1..N `○` dim. |
| **Skipped-prefix run (`Starting at M`, M>1)** | `startAt: M`; rows 1..M-1 `skipped`; row ≥M progress as running | `Pipeline · {done} / N` | rows 1..M-1 = dim `○` + muted `skipped` tag + strikethrough task; row M onward run normally (`✓`/`●`/`○`). |
| **Error** | running row → `error`; run stopped | `Pipeline · {done} / N` (count frozen) | the failed row shows `✕` red (full opacity); earlier `✓`/`skipped` unchanged; later rows stay `○` pending (unreached — they do NOT become skipped or error). |
| **Complete** | all reachable rows `done`; any never-reached stay `pending`; skipped stay `skipped` | `Pipeline · N / N` (or `Pipeline · {reached} / N` if a tail was unreached) | rows `✓` green; no pulse; skipped rows remain dim `skipped`. |

Copywriting (dense, utilitarian — matches Phase 3 §9 tone):
- **Empty placeholder:** `(no pipeline loaded)` — parenthetical dim, parallels App.tsx.
- **Header label:** `Pipeline · {done} / {total}` (the `·` separator and the done/total counter).
  When empty: `Pipeline · no steps loaded`.
- **Skipped tag:** the literal word `skipped` (lowercase, dim, small), placed after the task text or as
  a trailing chip; the task itself is strikethrough.
- No prose error message in the panel — the **failed row's `✕` + red** is the signal; StatusBar's
  `✕ ERROR` pill (Phase 3) owns the run-level error announcement. (No destructive actions exist in this
  read-only phase, so no confirmation copy is needed.)

---

## 8. Row anatomy — kind affordance + task

- **execIndex** — leading gutter, `--sb-text-dim`, `tabular-nums`, right-aligned, fixed width
  (`min-width: 2.5ch`) so 1-digit and 2-digit indices align. Always shown (1-based exec index).
- **Kind affordance** (occupies a fixed-width slot so task text starts at the same column on every row):
  - `kind: 'model'` → a **model chip** reusing the `sb-model-chip` look: `--sb-surface-raised` bg,
    `1px solid rgba(88,166,255,0.25)` border (the accent-at-low-alpha border, copied verbatim from
    `StatusBar.css`), `border-radius: 4px`, `padding: 1px 6px`, `11px`, `--sb-text-dim`, `max-width:
    10ch` ellipsis. Text = the model (`opus`/`sonnet`/`haiku`). Class `qp-model-chip` (may even alias
    `sb-model-chip` styles to guarantee identical rendering).
  - `kind: 'shell'` → a small shell glyph `$` (or `»`), `--sb-text-dim`, in the same fixed slot. The
    task text is the raw command (`cd …`, `npm test`, `bash …`).
  - `kind: 'plain'` → empty affordance slot (reserves the same width), task text follows.
- **Task text** — `qp-task`, monospace, `--sb-text` (or `--sb-text-dim`+strikethrough when skipped),
  `flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap`.
  Full text via `title={step.task}` and `aria-label` (mirrors `sb-task` truncation behavior exactly).
- **Row hover (optional):** subtle `--sb-surface-raised` background on `:hover` for scannability —
  purely cosmetic, no interactivity (read-only).

Truncation priority within a row: glyph (fixed) > execIndex (fixed) > kind affordance (fixed) >
**task text shrinks/ellipsizes first** — identical philosophy to StatusBar row 1 (Phase 3 §11).

---

## 9. Layout & scrolling

- **Container `qp-root`:** `background: var(--sb-surface)`, `border: 1px solid var(--sb-border)`,
  matching StatusBar's surface so the two stack seamlessly. Sits below `<StatusBar/>` in `App.tsx`.
- **`qp-list`:** `overflow-y: auto`, **`max-height` bounded** to roughly match the log `<pre>`
  (`App.tsx` uses `maxHeight: 400`). Recommend `max-height: 320px` (a touch shorter than the log pane
  so both fit the always-on-top compact window); the exact value is a tuning detail, not a contract —
  but it MUST be bounded so a 27+ step run scrolls rather than pushing the log pane off-screen.
- **Rows:** fixed line-height, `padding: 2px 8px`, optional `1px solid var(--sb-border)` separators
  (or none — keep dense). Monospace, `12px`, matching StatusBar/log density.
- **Font:** task text monospace (`ui-monospace, 'Cascadia Code', Consolas, monospace`) so rows align
  visually with the `#1e1e1e` log `<pre>` directly below.
- **Auto-scroll-to-running (NICE-TO-HAVE, not required):** when the running row changes, the panel MAY
  `scrollIntoView({ block: 'nearest' })` the running row so it stays visible in long pipelines (mirrors
  App.tsx auto-scrolling the `<pre>` to bottom). This is **optional**; a static scroll position is an
  acceptable Phase 4 implementation. If implemented, it must not steal focus and must respect that the
  list is the only scroll owner.

---

## 10. Accessibility

- **List semantics:** `qp-list` is `role="list"`; each row is `role="listitem"`. Each row's accessible
  name (via `aria-label` on the row) conveys all non-color info: e.g.
  `aria-label="step 3, running, /gsd-plan-phase 4"` →
  `aria-label={`step ${execIndex}, ${status}, ${task}`}` (status word + step number + task — never
  color-dependent). For model/shell rows include the kind:
  `step 2, done, shell, cd C:\tmp\autopilot`.
- **Live region — do NOT spam the SR.** StatusBar already owns the polite live region announcing the
  current step / run-level transitions (Phase 3 §10). To avoid double-announcing on every queue delta,
  **QueuePanel's list is NOT a live region** (`aria-live="off"` / omit it on `qp-list` and rows).
  - Optional single **summary** live region: a visually-hidden `aria-live="polite"` element that
    updates **coarsely** (e.g. `"Pipeline 3 of 27, 1 running"`), debounced to status-change boundaries,
    NOT per row. If there's any doubt, omit it — StatusBar is the authoritative announcer. The
    per-row updates themselves must be `aria-live` off so a 27-row repaint doesn't flood the SR.
- **Glyphs are decorative:** mark the status glyph `aria-hidden="true"` (the row's `aria-label`
  carries the status word). Same pattern StatusBar uses (`aria-hidden` on `sb-dot`).
- **Non-color:** every status conveys meaning via glyph + the status word in the row `aria-label`
  (and the visible `skipped` tag / strikethrough for skipped). Satisfies WCAG 1.4.1 Use of Color.
- **Contrast:** task text uses `--sb-text` (~13:1 on `--sb-surface`); execIndex/skipped use
  `--sb-text-dim` (≥4.5:1). Status hues sit on the glyph (decorative) paired with text — same
  contrast posture Phase 3 verified.
- **Reduced motion:** the running-row pulse reuses `sb-dot--pulse`, which is already gated by
  `@media (prefers-reduced-motion: reduce)` in `StatusBar.css` (animation: none). No new animation is
  introduced, so reduced-motion is honored for free. Any optional auto-scroll should use default
  (non-smooth) scrolling under reduced motion.
- **No keyboard traps / no focusables:** QueuePanel is **display-only** in Phase 4 (controls are
  Phase 5). No buttons, no tab stops. Native `title` tooltips provide overflow text.

---

## 11. Implementation notes (buildable, minimal)

- Add `src/renderer/src/components/QueuePanel.tsx` + co-located `QueuePanel.css`. Mirror
  `StatusBar.tsx` structure: top-level `STATUS_GLYPHS`/`INITIAL_QUEUE` consts, a single
  pull-then-subscribe `useEffect`, a `.map` over `state.steps`.
- **Reuse, don't redefine, tokens.** `QueuePanel.css` references `var(--sb-status-*)`,
  `var(--sb-surface*)`, `var(--sb-border)`, `var(--sb-text*)`, `var(--sb-accent)` — all already in
  `assets/base.css :root` from Phase 3. Do NOT add a new token block.
- **Reuse the pulse.** Apply the existing `sb-dot--pulse` class to the running row's glyph (or define
  `qp-dot--pulse` that reuses the same `@keyframes sb-pulse`). Do not author a second keyframe.
- **Reuse the chip.** For `kind:'model'`, reuse `sb-model-chip` styling (same bg/border/padding/size)
  so model chips look identical in StatusBar and QueuePanel.
- Mount in `App.tsx` **below `<StatusBar/>`** and above (or beside) the `<pre>` log pane:
  ```tsx
  <StatusBar />
  <QueuePanel />
  <h1 …>Claude Session Manager</h1>
  … existing <pre> …
  ```
- **No timer, no `Date.now()`** in QueuePanel (queue has no countdown — LOCKED). The only `useEffect`
  is the subscription.
- **No new npm dependency**, no Tailwind/shadcn/icon library. Glyphs are Unicode (`○ ● ✓ ✕`), already
  used by StatusBar. Optional shell glyph `$`/`»` and skipped strikethrough via plain CSS.
- **Read-only:** no `<button>`, no `onClick`, no mutation of `steps.txt`. QueuePanel renders only.

---

## 12. Manual-verification checklist (NO jsdom env — verify MANUALLY)

Pure logic (`parseSteps`, `reduceQueue`) is unit-tested under the `node` vitest env. `QueuePanel.tsx`
has **no jsdom env** → verified manually, exactly like Phase 3's StatusBar. Run a pipeline (or feed
known stdout) and confirm by eye:

- [ ] **Empty:** before any run, the panel shows header `Pipeline · no steps loaded` and a dim
      `(no pipeline loaded)` placeholder — no rows, no glyphs.
- [ ] **Loaded, idle:** after `steps.txt` is parsed but before `step 1`, all N rows show `○` dim
      (pending); header `Pipeline · 0 / N`; nothing pulses.
- [ ] **27-step run mid-flight:** with a 27-step run at step 3 — rows 1–2 show `✓` **green** (done),
      row 3 shows `●` **green pulsing** (running), rows 4–27 show `○` **dim** (pending); header
      `Pipeline · 2 / 27`.
- [ ] **Done markers drive done:** when run.ps1 prints `Committed step 3.` (or `Step 3 made no file
      changes…`), row 3 flips from `●` running to `✓` done **without regressing** later; row 4 then
      goes `●` pulsing when `=== [4/27] … ===` arrives.
- [ ] **Starting at 3 (skipped prefix):** a `Loaded 27 step(s). Starting at 3.` run shows rows 1–2 as
      **skipped** (dim `○`, strikethrough task, muted `skipped` tag) and row 3 onward running normally.
- [ ] **Error:** on `… Stopping.` / non-zero exit while step 5 is running, row 5 shows `✕` **red**
      (full opacity); rows 1–4 unchanged; rows 6–27 stay `○` pending (NOT error, NOT skipped); the run
      does not advance.
- [ ] **Complete:** on `Pipeline complete.` / exit 0, all reached rows show `✓` green, no pulse;
      header `Pipeline · 27 / 27`; any skipped rows remain dim `skipped`.
- [ ] **Kind affordances:** an `@opus …` line shows a model chip identical in look to StatusBar's
      chip; a `cd …` / `npm …` / `bash …` line shows the shell glyph; plain lines have no affordance
      but their task text still aligns to the same column.
- [ ] **Truncation:** a very long task ellipsizes with `…`; hovering shows the full text via the
      native `title` tooltip (matches StatusBar `sb-task`).
- [ ] **Scrolling:** with 27+ steps the list scrolls inside its bounded `max-height` and does NOT
      push the log `<pre>` pane off-screen; StatusBar above stays fixed.
- [ ] **execIndex alignment:** single- and double-digit indices (` 3` vs `27`) line up in the gutter
      (tabular, right-aligned); displayed numbering is 1:1 with execIndex (comments/blanks not shown).
- [ ] **Reduced motion:** with `prefers-reduced-motion: reduce`, the running row's dot is solid (no
      pulse) — inherited from the existing `sb-dot--pulse` media query.
- [ ] **Reload safety:** `location.reload()` mid-run repaints the full correct list (state pulled from
      main via `getQueue()` on mount) — rows reflect the current per-step statuses, not a reset.
- [ ] **Visual cohesion:** placed below StatusBar, the panel reads as one app — same surface, same
      border, same status hues/glyphs, same model-chip look, monospace aligned with the log pane.

---

## 13. Assumptions / Auto-decided defaults

Headless run — every otherwise-open question resolved with the most conservative, Phase-3-consistent
default and recorded here.

| # | Decision point | Default chosen | Rationale |
|---|---|---|---|
| B1 | Color system | **Reuse Phase 3 `--sb-*` tokens verbatim** — no new tokens | LOCKED: reuse StatusBar vocabulary, no new color system. |
| B2 | Component | Single `QueuePanel.tsx` + `QueuePanel.css`, `qp-*` classes | LOCKED: plain CSS file mirroring `StatusBar.css`; minimal-deps. |
| B3 | Props | **None** — self-subscribes via `getQueue()` + `onQueue()` | Mirrors StatusBar's `getPipelineState()`/`onPipelineState()` pattern; survives reload (state in main). |
| B4 | Timers | **No `setInterval`, no `Date.now()`** | LOCKED: queue has no countdown; pure view over `queue:changed`. |
| B5 | pending hue/glyph | reuse `--sb-status-idle` (`#8b949e`) + `○` | A not-yet-reached step is the whole-run analogue of StatusBar `idle`. |
| B6 | running hue/glyph/anim | reuse `--sb-status-running` (`#3fb950`) + `●` + **`sb-dot--pulse`** | Identical to StatusBar's live dot; reuses existing keyframes + reduced-motion gate. |
| B7 | done hue/glyph | reuse `--sb-status-done` (`#56d364`) + `✓` | Disambiguated from running's `●` by glyph + no pulse (same green/green split Phase 3 §A3). |
| B8 | error hue/glyph | reuse `--sb-status-error` (`#f85149`) + `✕` | Matches StatusBar `error`. |
| B9 | skipped treatment | `--sb-text-dim`, dim `○`, strikethrough task + muted `skipped` tag | Skipped is neither success nor failure → lowest visual weight, no saturated hue; non-color cue via tag + strikethrough. |
| B10 | Comments/blank lines | **Render ONLY executable steps**; comments/blanks preserved in main's model, not shown | Simplest correct option; guarantees displayed row ↔ `execIndex` 1:1; section-dividers are an optional non-goal (§6). |
| B11 | Section-header dividers | **Optional / deferred** — omit if any friction | Not required for read-only; lossless model exists for Phase 6, not Phase 4 rendering. |
| B12 | List bound | `qp-list` `overflow-y:auto`, `max-height ~320px` | Must be bounded (App.tsx log pane is `maxHeight:400`); keeps both panes + StatusBar on the always-on-top compact window. |
| B13 | Task font | monospace (StatusBar/log stack) | Aligns rows with the `#1e1e1e` log `<pre>` directly below; tabular execIndex prevents digit jitter. |
| B14 | Model chip | reuse `sb-model-chip` look (incl. `rgba(88,166,255,0.25)` border) | Identical chip in both components; accent stays the reserved 10%. |
| B15 | Shell affordance | small `$` (or `»`) glyph, `--sb-text-dim` | Cheap, unambiguous, no icon library; matches CONTEXT's `[shell]` classification. |
| B16 | a11y live region | list `aria-live` off; StatusBar owns the polite announcer; optional coarse summary live region | Prevents 27-row repaints from flooding the SR (Phase 3 already announces run-level transitions). |
| B17 | Auto-scroll-to-running | **Nice-to-have, optional** (`scrollIntoView block:'nearest'`) | Helpful for long pipelines; a static scroll is an acceptable Phase 4 impl. |
| B18 | Unreached-after-error rows | stay `pending` (NOT skipped, NOT error) | Skipped means deliberately bypassed via `Starting at M`; unreached-after-failure is a different concept — keep them pending per CONTEXT (only the failed step → error). |
| B19 | `--sb-status-waiting` (amber) | **unused** by QueuePanel | A usage-limit keeps the step `running` (CONTEXT); waiting is a pipeline-level concept owned by StatusBar. |
| B20 | Theme / interactivity | dark-only; display-only (no buttons/focusables) | base.css ships dark only; controls are Phase 5 — QueuePanel is a pure read-only view. |
