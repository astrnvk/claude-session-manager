# Feature Landscape

**Domain:** Developer tool — desktop dashboard that monitors and controls an AI coding pipeline (`run.ps1` + `steps.txt` autopilot orchestrator)
**Researched:** 2026-06-21
**Overall confidence:** MEDIUM-HIGH (feature taxonomy from established tools is HIGH; AI-pipeline-specific differentiators are MEDIUM — inferred from project context + Temporal/observability patterns)

---

## How to Read This

This is a **single-pipeline, single-user, local, always-on-top control panel** — not a multi-tenant CI/CD SaaS. That framing matters enormously for what counts as table stakes vs. anti-feature. Jenkins/GitHub Actions are team CI systems with auth, RBAC, and parallel fan-out; PM2/supervisor are long-running daemon managers; Temporal is a durable-execution observability UI. This tool sits closest to **PM2's process control + Temporal's run-history timeline**, scoped to one sequential queue.

The features users *universally* expect collapse to four primitives, observed across every tool surveyed:

1. **See current state** (what's running now, is it healthy)
2. **See output** (live logs)
3. **Control execution** (start / stop / restart)
4. **See history** (what ran before, did it pass)

Everything else is layered on top of those four.

---

## Table Stakes

Miss these and the tool feels broken or pointless — users go back to tailing log files in a terminal (the exact pain this replaces). Every comparable tool (Jenkins, GH Actions, PM2, supervisor, Temporal) has all four primitives.

| Feature | Why Expected | Complexity | Dependencies / Notes |
|---------|--------------|------------|----------------------|
| **Current step + progress indicator** ("step 3 of 7" with bar) | The #1 reason this app exists ("see what Claude is doing right now"). Every CI UI leads with current-stage status. | Low | Parse `steps.txt` for total; detect active step from `run.ps1` stdout markers or `logs/stepNN.log` mtime. Needs a reliable "current step" signal — see PITFALLS. |
| **Live log streaming** | Universal. PM2, GH Actions, Jenkins console, Temporal all stream live output. Without it the user still opens a terminal. | Medium | Tail `logs/stepNN.log` via `fs.watch` + incremental read, OR capture `run.ps1` child-process stdout/stderr. Must handle large/fast logs without UI jank (virtualized list, backpressure). |
| **Per-step status in queue** (pending / running / done / error) | Color-coded status list is in literally every tool. This is the "at a glance health" view. | Low-Medium | Derive from log presence + exit markers. Error detection is the hard part (Claude errors vs. shell-passthrough non-zero exits vs. rate-limit pauses). |
| **Start / Stop pipeline controls** | Baseline of any process-control UI (PM2 start/stop/restart). A read-only viewer fails the "control" half of the value prop. | Medium | Spawn `run.ps1` as child process; Stop = kill the process tree (PowerShell + spawned `claude` children — tree-kill is non-trivial on Windows). |
| **Pause / Resume** | Project requirement; aligns with the rate-limit-wait model. | Medium-High | Real pause of a `claude -p` mid-turn is not possible; "pause" realistically means "stop after current step completes." Set expectation in UI copy. Depends on run.ps1 cooperation or a between-steps gate. |
| **Run history list** | Jenkins build history, GH Actions runs list, Temporal workflow list — universal. "Did last night's run finish?" is the morning question. | Medium | Persist run metadata (start/end, steps, outcome). Logs already on disk per step; need run-level grouping + a small local store (JSON/SQLite). |
| **View logs of a past run** | History is useless if you can't open the logs. Every tool lets you click a past run → see its console. | Low-Medium | Read archived `stepNN.log`. Requires per-run log retention strategy (run.ps1 currently overwrites `logs/stepNN.log` — see dependency note). |
| **Rate-limit status + countdown** | Project-specific table stake — this is the autopilot's defining behavior. No generic tool has it, but for *this* user it's expected, not differentiating. | Medium | Parse run.ps1's rate-limit-wait output for the resume timestamp; render a live countdown. Tightly coupled to run.ps1 log format. |
| **Auto-scroll + scroll-lock on logs** | Tiny but universally expected: logs auto-follow, but pause-follow when user scrolls up. Absent = infuriating. | Low | Standard "stick to bottom unless user scrolled." Cheap, high annoyance-if-missing. |
| **Clear visual run state** (idle / running / waiting / errored) | The glanceable signal that justifies "always-on-top." User should read status from across the room. | Low | Single prominent status badge driven by the same state machine as the queue. |

**Table-stakes summary:** current step, live logs, per-step status, start/stop, history + history logs. The rate-limit countdown is the one domain-specific addition that's mandatory *here*.

---

## Differentiators

These create competitive advantage over "just tail the log." Most are cheap-to-medium and lean directly into what makes an *AI coding pipeline* different from a generic CI job. Prioritize the ones marked ★.

| Feature | Value Proposition | Complexity | Dependencies / Notes |
|---------|-------------------|------------|----------------------|
| ★ **Form-based queue editing** (add step w/ @opus/@sonnet dropdown, reorder, delete before run) | Already a project requirement and a genuine differentiator: no comparable tool lets you safely compose the next run via form. Prevents malformed `steps.txt`. | Medium | Read/write `steps.txt` preserving exact line format (shell passthroughs, @model prefixes, GSD commands). Must round-trip losslessly — see PITFALLS. |
| ★ **Restart from step N** (analog of `-StartAt N`) | Huge for AI pipelines: a step fails, you fix a prompt, re-run from there without redoing 1–N. Temporal's replay-from-event is the spiritual sibling. | Low-Medium | Pass `-StartAt N` to run.ps1. Mostly UI + arg plumbing since the capability already exists in the orchestrator. |
| ★ **Windows toast on resume-after-rate-limit** | The autopilot's killer ergonomic: walk away, get pinged when it wakes up. Project requirement. | Low | Electron Notification API / Windows toast. Trigger off the rate-limit-resume event already being parsed. Add notify-on-error and notify-on-complete cheaply too. |
| ★ **handoff.md live viewer** | *Unique to this domain.* Render the cross-session `handoff.md` (Claude's between-step state) live, rendered as markdown. This is the "what is Claude thinking" view no generic tool can offer. | Low-Medium | `fs.watch` on `handoff.md` + a markdown renderer. Pure differentiator — directly exploits the AI-pipeline nature. |
| ★ **Inline error surfacing / jump-to-error** | When a step errors, jump straight to the failing tail of the log instead of scrolling. GH Actions auto-expands failed steps; this is the analog. | Low-Medium | Heuristic error detection in log stream (exit codes, error patterns, Claude error strings). Pairs with per-step error status. |
| **Per-step duration + run timeline** | "Step 4 took 22 min, step 5 is hung." Temporal's timeline view; Jenkins stage timing. Helps spot stuck steps. | Medium | Timestamp step transitions; render a simple horizontal timeline. Needs reliable transition detection. |
| **Token / cost attribution per step** | claude-devtools already does per-turn token tracking; surfacing $/step makes cost visible per pipeline run. Strong AI-specific differentiator. | High | Requires parsing token usage — either from `claude` output, devtools data, or session JSON. May not be reliably available from `claude -p` output; verify before committing. Defer if data source is unclear. |
| **Step output preview / collapsible log sections** | GH Actions groups output by step; collapsing per-step keeps a 7-step run navigable. | Medium | Requires clean step-boundary markers in the combined stream. Easier if you keep per-step log files separate (which run.ps1 already does). |
| **Search / filter within logs** | Temporal filters by event type; long Claude logs benefit from in-log search. | Low-Medium | Client-side search over the buffered log. Cheap value-add once logs are virtualized. |
| **Dry-run / preview next run** | Show the resolved step list (with models) before clicking Start — "this is what will run." Reduces fat-finger autopilot launches. | Low | Render parsed `steps.txt` as a confirm-able plan. Reuses queue parser. |
| **Re-queue a failed step / edit-and-retry** | Failed step → tweak prompt → re-run just that step. The AI-pipeline version of "rerun failed jobs" in GH Actions. | Medium | Combines restart-from-N + form editing. Powerful once both exist. |
| **Desktop status in tray / mini-mode** | Collapse to a compact always-on-top widget (status badge + countdown) when not actively managing. Fits the always-on-top design intent. | Medium | Electron tray + a minimal window mode. Polish feature; ship after core. |
| **Git-commit visibility** | run.ps1 optionally git-commits after each step; showing "committed abc123" per step closes the loop on what landed. | Low-Medium | Parse run.ps1 commit output or shell out to `git log` for the run window. |

**Differentiator strategy:** the AI-pipeline-native features (handoff.md viewer, restart-from-step, resume toast, form-based queue, jump-to-error) are where this tool wins. They're mostly low/medium complexity because the orchestrator already does the hard parts. Token/cost attribution is the highest-ceiling differentiator but the riskiest (data availability) — gate it behind verification.

---

## Anti-Features

Things to deliberately NOT build for this scoped, single-user, local tool. Building these adds maintenance burden, contradicts the constraints, or solves problems this user doesn't have. Several are already correctly marked Out of Scope in PROJECT.md — restated here with reasoning so the roadmap doesn't drift back into them.

| Anti-Feature | Why Avoid | What to Do Instead |
|--------------|-----------|--------------------|
| **Auth / users / RBAC** | Single local user on their own machine. Login screens are pure friction. (Jenkins/GH need it; this doesn't.) | No auth. OS-level access is the boundary. |
| **Web/browser server version** | Already out of scope. Adds an HTTP server, ports, CORS, security surface — contradicts "no browser overhead, always-on-top native." | Electron desktop only. |
| **Multi-project / parallel pipeline view** | Already deferred. Parallel orchestration of multiple `run.ps1` instances multiplies state-machine complexity before the single-pipeline pattern is proven. | Single pipeline for v1; design the run model so multi can be added later, but don't build it. |
| **Raw `steps.txt` text editor in UI** | Already out of scope, and correctly so. A free-text editor reintroduces the malformed-queue problem the form prevents. | Form-based add/reorder/delete only. |
| **Spawning `claude` directly** | Violates the core constraint: run.ps1 stays the source of truth (rate-limit logic, temp-file/stdin piping, commit handling all live there). Reimplementing it is a second codebase to keep in sync. | UI spawns `run.ps1` and tails it. Never bypass the orchestrator. |
| **Defining a new pipeline/DSL format** | Constraint: `steps.txt` line format stays as-is. A new format breaks the CLI-only workflow the UI must coexist with. | Read/write the existing format losslessly. |
| **Editing/pausing a Claude step mid-turn** | Technically infeasible — `claude -p` is a one-shot non-interactive call. Promising "pause now" creates a broken expectation. | "Pause" = stop after current step. Make the semantics explicit in UI copy. |
| **Cron / scheduling / triggers** | This is operator-driven autopilot, not event-triggered CI. No git-push or webhook triggers needed; scheduling is a different product. | Manual Start (and resume-after-rate-limit, which already exists). |
| **Cloud sync / remote dashboards / SSH sessions** | Already out of scope (local only v1). Adds network, secrets, and a backend to maintain. | Local files only. |
| **Heavy metrics/charts (CPU/mem time-series, Grafana-style)** | PM2 has these because it manages long-lived daemons; this runs a finite sequential queue. Time-series graphs are noise here. | Per-step duration + status is enough observability. |
| **Plugin system / extensibility framework** | Premature for a single-purpose v1 tool. Plugin APIs are a tax paid forever. | Hardcode the features; revisit only if a second use case appears. |
| **Approval gates / manual-approval-between-stages UI** | CI/CD concept for prod deploys with reviewers. This is one user running their own automation. | If a between-step gate is ever needed, run.ps1's shell-gate mechanism covers it. |
| **In-app prompt-engineering IDE / template library** | Scope creep toward a different product (prompt management). The form just needs model + prompt text. | Plain prompt textarea + model dropdown. |

---

## Feature Dependencies

```
Reliable "current step" detection  ──┬──> Progress bar (step N of M)
   (from run.ps1 stdout markers      │
    or per-step log files)           ├──> Per-step status (pending/running/done/error)
                                     │
                                     ├──> Run-state badge (idle/running/waiting/error)
                                     │
                                     └──> Per-step duration / timeline

Spawn run.ps1 as child process  ─────┬──> Live log streaming
                                     ├──> Start / Stop / Pause controls
                                     └──> Restart-from-step N (-StartAt arg)

steps.txt lossless parse/write  ─────┬──> Form-based add / reorder / delete
                                     ├──> Dry-run / preview next run
                                     └──> Edit-and-retry a step

Rate-limit log parsing  ─────────────┬──> Countdown timer
                                     └──> Resume toast notification  ──> (also: error toast, complete toast)

Per-run log retention  ──────────────┬──> Run history list
                                     └──> View past run logs

Log stream buffer  ──────────────────┬──> Auto-scroll / scroll-lock
                                     ├──> In-log search/filter
                                     └──> Jump-to-error
```

**Critical dependency:** almost everything hangs off two foundations — **(1) reliable current-step / state detection** from run.ps1 output, and **(2) lossless steps.txt parsing**. Build and harden these first; they're the load-bearing walls. A weak state-detection layer makes every status/progress feature flaky.

**Watch-out dependency:** run.ps1 currently writes `logs/stepNN.log` (overwritten per run). Run history + past-run logs require either per-run log archiving or a coordination change. Decide early whether the UI archives logs after each run or run.ps1 is adjusted to write run-scoped paths.

---

## MVP Recommendation

Ship the four universal primitives + the two domain-mandatory items, then one or two cheap differentiators that exploit the AI-pipeline nature.

**MVP (must ship together — partial is not usable):**
1. Current step + progress bar (table stakes, anchors the value prop)
2. Live log streaming with auto-scroll/scroll-lock (table stakes)
3. Per-step queue with pending/running/done/error status (table stakes)
4. Start / Stop / Pause controls (table stakes)
5. Rate-limit status + countdown (domain table stakes)
6. Resume-after-rate-limit toast (★ cheap differentiator, defining ergonomic)

**Fast-follow (high value / low cost, builds on MVP foundations):**
7. Form-based queue editing (★ differentiator, already a requirement)
8. Restart-from-step N (★ differentiator, mostly arg plumbing)
9. handoff.md live viewer (★ unique differentiator, ~low effort)
10. Run history + view past-run logs (table stakes, needs log-retention decision)

**Defer (verify viability or wait for a second use case):**
- Token/cost attribution per step — **verify the data source exists** in `claude -p` output before committing; high ceiling, high risk.
- Per-step timeline, in-log search, tray/mini-mode, git-commit visibility — polish after the loop is solid.
- Multi-project — explicitly out of scope until single-pipeline pattern is proven.

**Reasoning:** the table-stakes six replace the terminal entirely (the whole point). The resume toast is included in MVP despite being a "differentiator" because it's near-free and is the behavior that lets the user actually walk away — the emotional payoff of the product. Form editing + restart-from-step are deferred to fast-follow only because the queue can ship read-only-with-start first and still be useful; they're the next dollar of value after the core loop works.

---

## Sources

- [PM2 Monitoring docs](https://pm2.keymetrics.io/docs/usage/monitoring/) — process control (start/stop/restart/scale), log streaming, auto-restart policies (HIGH)
- [pm2.web (oxdev03)](https://github.com/oxdev03/pm2.web) — community dashboard: process actions, log viewing, status list (MEDIUM)
- [Temporal Event History Timeline View](https://temporal.io/changelog/updated-event-history-timeline-view-is-now-available) — timeline, filter by event/failed-only, pending-attempt + next-retry display, pause-live-events (HIGH)
- [Temporal Timeline View blog](https://temporal.io/blog/lets-visualize-a-workflow) — failures/retries/completions readable at a glance; replay-to-reproduce, inspect inputs/outputs (HIGH)
- [Spacelift: GitHub Actions vs Jenkins](https://spacelift.io/blog/github-actions-vs-jenkins) — dashboard status, build history, results-next-to-PR, DAG/stage visualization (MEDIUM)
- [GitHub Actions vs Jenkins 2026 (Northflank)](https://northflank.com/blog/github-actions-vs-jenkins) — CI dashboard expectations, pipeline health-at-a-glance (MEDIUM)
- Project context: `D:\coding\claude-session-manager\.planning\PROJECT.md` — constraints, run.ps1 model, handoff.md, out-of-scope decisions (HIGH, authoritative for this domain)
- claude-devtools (referenced in PROJECT.md) — per-turn token attribution precedent informing the cost-attribution differentiator (MEDIUM, training+context)
