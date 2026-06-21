# Domain Pitfalls

**Domain:** Electron desktop app that manages a long-running PowerShell pipeline (`run.ps1` + `steps.txt`) on Windows 11
**Researched:** 2026-06-21
**Overall confidence:** MEDIUM-HIGH (process lifecycle, encoding, security, packaging are HIGH — verified against Electron/Node official docs + multiple GitHub issues; state-desync is MEDIUM — pattern-level reasoning, project-specific)

This project has an unusually high concentration of "classic Electron mistakes" because it does the three things Electron process-manager apps most commonly get wrong all at once: (1) spawns a **child process tree** (Electron → `powershell.exe` → `claude` CLI → MCP/node subprocesses), (2) **streams stdout** of a Windows console program, and (3) **tails log files** that another process is actively writing. The single most dangerous fact for this project: on Windows there is **no reliable signal-based child kill, and killing the immediate child does NOT kill its grandchildren** — so orphaned `claude` processes after window close is the #1 risk.

---

## Critical Pitfalls

Mistakes that cause rewrites, data corruption, or orphaned processes consuming a paid Claude session.

### Pitfall 1: Orphaned process tree on window close (the big one)

**What goes wrong:** User closes the Electron window. Electron's main process dies, you call `child.kill()` on the `powershell.exe` you spawned — but `run.ps1` has itself spawned `claude -p`, which has spawned node/MCP subprocesses. On Windows, `child.kill()` (and `process.kill(pid)`) terminate **only the immediate child**, not the tree. Result: a detached `claude` session keeps running invisibly, **burning the user's paid rate-limit budget**, possibly committing to git, with no UI attached to stop it.

**Why it happens:**
- Windows has no process groups / `kill(-pid)` like POSIX. `child.kill('SIGTERM')` on Windows is emulated and unreliable for trees.
- Electron's "children are killed when the app exits" guarantee applies to processes spawned from the **main** process and is itself flaky on Windows (orphaned-process issues recur across Electron versions). It does NOT apply transitively to grandchildren.
- `before-quit` / `will-quit` / `quit` are **not emitted at all** on Windows if the app dies via OS shutdown, logout, Task Manager kill, or a crash — so cleanup code hung on those events silently never runs.

**Consequences:** Invisible Claude session consuming rate limit and money; possible unwanted git commits; `steps.txt` / log state advances with no observer; user must hunt in Task Manager.

**Prevention:**
- Kill the **whole tree** with `taskkill /PID <pid> /T /F` (the `/T` flag kills descendants). This is the documented Windows-reliable approach; Node cannot use Windows Job Objects without a native addon.
- Even better: at spawn time, assign the child to a **Windows Job Object** (via a small native helper or the `windows-kill`/job-object pattern) so the OS guarantees the whole tree dies with the parent — this survives even crash/kill-9 of Electron, which `taskkill`-on-quit does not.
- Treat `before-quit` as best-effort only. Capture the child PID and persist it (e.g. to a pidfile) so a fresh launch can detect and offer to kill a previously-orphaned run.
- Decide the product behavior explicitly: closing the window should either (a) prompt "pipeline still running — stop it or keep it running headless?", or (b) minimize to tray and keep supervising. Silent orphaning is the failure mode.

**Detection (warning signs):** `claude.exe` / `node.exe` / `powershell.exe` lingering in Task Manager after app close; rate-limit budget dropping with the app closed; git commits appearing with no UI open; `logs/stepNN.log` still growing after quit.

**Phase:** Process-control / lifecycle phase (the phase that implements Start/Pause/Stop and spawns `run.ps1`). This must be designed in from the first spawn, not retrofitted.

---

### Pitfall 2: Windows console encoding mangles log/stream output (UTF-8 vs OEM codepage)

**What goes wrong:** Claude output, file paths, progress glyphs, box-drawing characters, em-dashes, or any non-ASCII text show up as `Ð`, `�`, `тАФ`, or mojibake in the live stream and history. Node does **not** auto-detect console encoding; PowerShell 5.1 and the console default to the legacy OEM codepage (e.g. CP437 / CP1251), not UTF-8.

**Why it happens:**
- `child.stdout` is a raw byte stream. If you `setEncoding('utf8')` but PowerShell emitted CP1251/OEM bytes, decoding is wrong.
- PowerShell 5.1's `$OutputEncoding` and the console output codepage are independent and both legacy by default. Redirected (piped) output behaves differently from a real console.
- The Claude CLI emits rich UTF-8 (em-dashes, arrows, spinners). On a non-UTF-8 console these corrupt.

**Consequences:** Unreadable logs (the core value prop "see what Claude is doing" breaks); broken parsing if you regex the stream for step/progress markers; history logs saved corrupted permanently.

**Prevention:**
- Force UTF-8 end to end. When spawning, set the child's codepage and PowerShell output encoding, e.g. prefix the command so the session runs `chcp 65001` and `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8` before/around `run.ps1`. Set `env: { ...process.env, PYTHONIOENCODING: 'utf-8' }` defensively for any python subprocesses.
- Do NOT `setEncoding('utf8')` blindly — instead read as `Buffer` and decode deliberately; if a non-UTF-8 codepage is unavoidable, use `iconv-lite` to convert.
- For **log file tailing**, detect/strip a BOM and decode the file with the same encoding `run.ps1` uses when it writes `logs/stepNN.log`. Verify what encoding `Out-File`/`Tee-Object` in the existing `run.ps1` actually produces (PS 5.1 `Out-File` defaults to UTF-16LE!) — this is a common silent corruption source.
- ANSI color/escape codes from the CLI will appear as `\x1b[...` noise — strip them with an ANSI parser or render them with a terminal component (xterm.js) rather than a plain text box.

**Detection:** Garbled characters in stream or history; UTF-16 "every other char is a null/space" pattern (classic sign `Out-File` wrote UTF-16 and you read it as UTF-8); regex step-matchers silently never matching.

**Phase:** Streaming/log-rendering phase. Verify `run.ps1`'s actual write-encoding early — it dictates everything downstream.

---

### Pitfall 3: stdout backpressure / partial-line buffering on high-volume output

**What goes wrong:** Claude sessions produce large, bursty output. If you accumulate stdout into an in-memory string or array without bounds, memory balloons over a long pipeline. Worse, `'data'` events arrive in **arbitrary chunks** — a chunk can split a line in the middle — so naive line-based parsing (splitting each chunk on `\n`) drops or corrupts lines, breaking step/progress detection.

**Why it happens:**
- `child.stdout` is a stream; chunk boundaries are network/pipe-buffer artifacts, not line boundaries.
- IPC-ing every tiny chunk to the renderer floods the event loop and the React render path; the UI janks or freezes under load.
- Unbounded retention of full log text in the renderer for a multi-hour run leaks memory until the renderer is killed.

**Consequences:** UI freeze/jank during heavy output; missed/garbled step markers; memory growth; eventual renderer crash on long runs.

**Prevention:**
- Use a line-splitter that buffers a partial trailing line across chunks (e.g. `readline.createInterface({ input: child.stdout })`, or `split2`, or a manual carry-over buffer). Never `chunk.toString().split('\n')` per-event.
- **Batch + throttle** IPC to the renderer (e.g. coalesce lines every ~50-100ms, or use a ring buffer) instead of one IPC message per line.
- Cap in-memory live-view buffer (ring buffer of N lines); the full record lives in the log file on disk, which the history panel reads on demand.
- Drain/handle backpressure: if you pipe stdout to a file write stream, respect `write()` returning `false`.

**Detection:** Renderer CPU spikes during active steps; growing memory in Task Manager over a run; occasional truncated lines in the live view.

**Phase:** Streaming phase.

---

### Pitfall 4: Insecure renderer (nodeIntegration on / contextIsolation off / exposing raw APIs)

**What goes wrong:** To make spawning and file access "easy," a dev enables `nodeIntegration: true` and `contextIsolation: false`, or exposes `ipcRenderer`/`child_process`/`fs` wholesale to the renderer via the preload. Because this app **executes shell commands and writes `steps.txt`**, that turns any rendered content into potential arbitrary code execution on the user's machine.

**Why it happens:** It's the path of least resistance; tutorials from older Electron versions did it; the renderer "needs" to spawn/read files.

**Consequences:** Remote-code-execution surface. Even a "local only" app renders user-controlled text (Claude output, prompts, handoff.md, log lines). If any of that is rendered as HTML or flows into an exposed API, it's exploitable. Also fails any future security review / signing trust.

**Prevention (Electron defaults are correct — keep them):**
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` for the renderer. These are the modern defaults; do not turn them off.
- Expose a **narrow, typed API** via `contextBridge.exposeInMainWorld`, never raw `ipcRenderer` or `fs`. e.g. `window.api = { startPipeline, stopPipeline, onLogLine, addStep, reorderSteps }` — specific verbs, not generic `exec(cmd)`.
- Validate/whitelist everything crossing IPC. The renderer must never pass a raw command string that the main process executes. `addStep` should send `{ model: '@opus'|'@sonnet', prompt: string }` and the **main** process composes the `steps.txt` line — never let the renderer dictate the spawn command line.
- Never render Claude output / log lines / handoff.md as HTML (`innerHTML`, `dangerouslySetInnerHTML`). Render as text. Set a restrictive `Content-Security-Policy`.

**Detection:** `webPreferences` with `nodeIntegration: true` or `contextIsolation: false`; preload doing `contextBridge.exposeInMainWorld('require', require)` or exposing `ipcRenderer` directly; any `innerHTML =` of dynamic content.

**Phase:** Foundation / app-shell phase (window + preload + IPC contract). Set the security posture in the very first phase — retrofitting is painful.

---

## Moderate Pitfalls

### Pitfall 5: State desync — UI queue vs actual `run.ps1` / `steps.txt` state

**What goes wrong:** The UI shows "step 3 of 7 running," but `run.ps1` is the **source of truth** (per project constraint) and may be on step 4, errored, or rate-limit-waiting. Because the UI both *reads* `steps.txt`/logs and *offers editing* (add/reorder/delete), two writers and a stale reader drift apart. Classic case: user reorders the queue in the UI while `run.ps1` is mid-run and re-reads `steps.txt` — now the running pipeline executes a queue the user thinks they changed, or the file is half-written when the script reads it.

**Why it happens:**
- The UI infers state by **parsing logs/stdout**, which lags the real script state and is brittle to format changes.
- `steps.txt` is shared mutable state with no lock; UI writes can race with `run.ps1` reads.
- The existing CLI workflow must keep working — someone may edit `steps.txt` in an editor while the UI is open.

**Consequences:** Misleading status (undermines the whole "see what Claude is doing" value); corrupted/half-written `steps.txt`; user deletes/reorders a step that's currently executing; UI and reality permanently diverge until restart.

**Prevention:**
- Make `run.ps1` (not the UI) the **single writer of run-state**. Strongly consider having `run.ps1` emit a small machine-readable status file (e.g. `status.json`: `{currentStep, total, state, etaResumeAt}`) or structured stdout markers, so the UI reads authoritative state instead of guessing from log text. This is a small, backward-compatible addition to the script and dramatically de-risks the project.
- Enforce the PROJECT constraint that queue editing is **only allowed before the run starts** (requirement already says "before run starts"). Disable add/reorder/delete in the UI while state is `running`/`waiting`.
- Treat `steps.txt` reads/writes atomically: write to a temp file + rename, never partial in-place edits; debounce/serialize writes from the UI.
- Watch `steps.txt` for external changes and reconcile (the CLI user may have edited it).
- Make the file watcher the source of truth for the queue panel, not the UI's last-known in-memory copy.

**Detection:** Progress bar that never matches log content; "running" shown while no child process exists; reorder operations that don't take effect; JSON/format parse errors on `steps.txt`.

**Phase:** Queue-management phase + the process-control phase (status contract). Define the status-reporting contract before building the live view.

---

### Pitfall 6: Log file tailing race conditions and Windows file locking

**What goes wrong:** The UI tails `logs/stepNN.log` while `run.ps1`/`claude` is writing it. On Windows: (a) opening the file with an exclusive/default share mode can **lock** it and make the writer fail, (b) `fs.watch` misses rapid appends or the final flush, (c) on step rollover (`step03.log` → `step04.log`) the watcher is pointed at the wrong/old file, (d) reads can return a partial last line mid-write.

**Why it happens:**
- Windows file sharing is stricter than POSIX; the wrong open mode collides with the writer.
- `fs.watch` is event-coalescing and can drop events; chokidar has documented missed-file and Windows-locking issues. Polling (`fs.watchFile`) is more reliable but CPU-heavier.
- Log files grow and rotate per step — the tailer must follow rotation, like `tail -F`.

**Consequences:** Live view stalls or shows stale content; worst case the UI's lock makes `run.ps1` unable to write its log (breaks the actual pipeline); partial last lines flicker.

**Prevention:**
- Open log files **read-only with full share mode** (`FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE`) so you never block the writer. Prefer a battle-tested tailer (`node-tail` with `follow:true`, or `tail-file`) over hand-rolled `fs.watch`.
- Track file size and read only the new bytes (`fs.read` from last offset); handle truncation (size shrank → file rotated/reset → reset offset).
- Buffer a partial trailing line until a newline arrives (same line-splitting discipline as stdout).
- Handle rotation explicitly: watch the **directory** for new `stepNN.log` files and switch the active tail when the run advances a step (tie this to the authoritative status, not to guessing).
- Consider tailing the file as the *primary* source even when you also have live stdout — the file persists across UI restarts and is what history needs anyway.
- Use polling fallback (`useWatchFile` / `usePolling`) for reliability on Windows network drives or flaky `fs.watch`.

**Detection:** Live view freezes while the log file clearly grows on disk; `run.ps1` errors writing its log when the UI is open; missing content at step boundaries.

**Phase:** Streaming/log-rendering phase; rotation handling ties into the queue/status phase.

---

### Pitfall 7: PowerShell 5.1 spawn invocation gotchas

**What goes wrong:** `spawn('powershell', ['run.ps1'])` fails or behaves oddly: ExecutionPolicy blocks the unsigned script; the user's PowerShell `$PROFILE` injects noise/delays into stdout; `-Command` vs `-File` quoting mangles arguments; `detached: true` for PowerShell on Windows is known-buggy; relative path resolution differs from the user's shell.

**Why it happens:**
- Default ExecutionPolicy (`Restricted`/`RemoteSigned`) blocks running `.ps1`.
- Loading the user profile (`$PROFILE`) is default behavior and can print banners, change encoding, or slow startup — polluting the stream you parse.
- `-File` and `-Command` have different parsing/exit-code/stdin semantics; mixing them up breaks argument passing or stdin piping.
- `child_process` with `detached: true` + PowerShell on Windows has documented failures.

**Consequences:** App "does nothing" on Start (silent ExecutionPolicy block); garbage at the top of every log from profile banners; broken argument passing (e.g. `-StartAt N` for restart-from-step); inconsistent exit codes for error detection.

**Prevention:**
- Spawn explicitly: `powershell.exe -NoProfile -NoLogo -ExecutionPolicy Bypass -File "C:\tmp\autopilot\run.ps1" <args>`. `-NoProfile` keeps the stream clean and fast; `-ExecutionPolicy Bypass` (per-invocation, not machine-wide) avoids the block; `-NoLogo` removes the banner.
- Use the **absolute path** to `powershell.exe` (`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`) to avoid PATH/`pwsh` ambiguity — project explicitly targets 5.1 (`no pwsh`).
- Prefer `-File` for invoking the script with typed args (cleaner than `-Command` string concatenation); reserve stdin piping for cases that need it. Quote paths with spaces; pass args as a real argv array to `spawn`, never a concatenated string (avoids injection + quoting bugs).
- Set `cwd` to the autopilot dir so `run.ps1`'s relative paths (`steps.txt`, `logs\`) resolve as they do from the CLI.
- Capture and surface the **exit code** — that's your reliable error signal, more so than parsing stderr text.
- Verify `-StartAt N` / restart-from-step is passed through correctly with quoting tests.

**Detection:** Start button does nothing with no error; first lines of every log are a profile banner; restart-from-step launches at the wrong step; works in your dev shell but not when spawned.

**Phase:** Process-control / spawn phase.

---

### Pitfall 8: electron-builder packaging breaks what worked in dev

**What goes wrong:** App runs fine via `electron .` but the packaged `.exe` can't find `run.ps1`, can't spawn, or crashes on launch. Common Windows-specific causes: paths assume a dev layout; native modules end up inside the ASAR archive (can't load from inside asar); SmartScreen blocks the unsigned installer ("publisher could not be verified"); antivirus corrupts the NSIS installer; resources not included.

**Why it happens:**
- After packaging, `__dirname` points inside `app.asar`, not the repo. Hardcoded relative paths to scripts/configs break.
- `.node` native binaries can't be `require`d from inside asar → runtime crash only in production.
- Unsigned NSIS installers trigger SmartScreen; AV scanners can lock files during signing or corrupt the output.

**Consequences:** "Works on my machine," ships broken; users get scary SmartScreen warnings reducing trust; crash-on-launch that never appeared in dev.

**Prevention:**
- Reference external resources via absolute, runtime-resolved paths. `run.ps1` lives at a **fixed external path** (`C:\tmp\autopilot\run.ps1`) per project context — good, but don't bundle a copy; read the real one. For any bundled assets use `process.resourcesPath` / `app.getAppPath()`, never naive relative paths.
- If you add native modules (e.g. a Job-Object helper for Pitfall 1, or `node-pty`), configure `asarUnpack` so the `.node` file loads from disk. Test the **packaged** build, not just dev.
- Minimize native deps (project constraint: minimal dependencies) — pure-JS tailing/line-splitting avoids most packaging pain. If you need a terminal renderer (xterm.js) it's pure JS; `node-pty` is native and adds packaging cost.
- Plan for code signing early (even a cheap cert) or at minimum document the SmartScreen "More info → Run anyway" step. Unsigned = persistent trust friction.
- Add an AV/antivirus exclusion note for the build output dir to avoid corrupted installers; verify the produced installer size is sane (a 4GB unpacked → 300MB installer mismatch signals a broken NSIS build).
- Test the full packaged flow on a clean Windows 11 machine/VM before declaring done.

**Detection:** Production-only crash on launch or on Start; `MODULE_NOT_FOUND` / `.node` load errors only in packaged build; SmartScreen warning; installer "corrupt or incomplete" errors.

**Phase:** Packaging/distribution phase (final phase) — but the path-resolution discipline must be followed from the start, and the native-vs-pure-JS dependency choice (Pitfall 1's kill strategy) is decided much earlier.

---

## Minor Pitfalls

### Pitfall 9: stderr treated as fatal error
**What goes wrong:** Many CLIs (and PowerShell) write progress, warnings, and even normal info to stderr. Treating any stderr output as "the pipeline errored" produces false error states in the UI.
**Prevention:** Use the **process exit code** as the error signal, not the presence of stderr. Render stderr interleaved with stdout in the log but don't flip status to "error" on stderr alone.

### Pitfall 10: Windows toast notifications need AppUserModelID
**What goes wrong:** The required "resume after rate-limit" toast silently doesn't appear, or shows as "electron.app.Electron."
**Prevention:** Call `app.setAppUserModelId('com.yourorg.claude-session-manager')` and ensure a Start Menu shortcut exists (toasts on Windows require a registered AUMID / shortcut). Test toasts in the **packaged** app — they often work in dev but not packaged, or vice versa.

### Pitfall 11: Rate-limit countdown drift
**What goes wrong:** The countdown timer is computed in the renderer and drifts when the machine sleeps or the renderer throttles background timers (Chromium throttles timers in hidden/background windows).
**Prevention:** Store the absolute resume timestamp (from `run.ps1`'s authoritative status) and recompute remaining time from `Date.now()` on each tick; never decrement a counter. Account for `app.commandLine` `--disable-background-timer-throttling` only if needed; prefer absolute-time math.

### Pitfall 12: Multiple app instances → two supervisors, one pipeline
**What goes wrong:** User launches the app twice; both try to spawn/control the same `run.ps1`/`steps.txt`, doubling writers and orphaning processes.
**Prevention:** Enforce single instance with `app.requestSingleInstanceLock()`; focus the existing window on second launch.

---

## Phase-Specific Warnings

| Phase Topic | Likely Pitfall | Mitigation |
|-------------|----------------|------------|
| Foundation / app shell + preload + IPC contract | #4 insecure renderer; #12 multi-instance | Keep `contextIsolation:true`/`sandbox:true`/`nodeIntegration:false`; expose narrow typed API; single-instance lock from day one |
| Process control (spawn / Start-Pause-Stop) | #1 orphaned tree; #7 PowerShell invocation | `taskkill /T /F` or Job Object; `-NoProfile -ExecutionPolicy Bypass -File`; absolute `powershell.exe`; persist child PID |
| Stream rendering / live view | #2 encoding; #3 backpressure & partial lines | Force UTF-8 (chcp 65001 + console encoding); readline/line-splitter; throttled batched IPC; ring buffer |
| Log tailing + history | #6 file locking & rotation; #2 file encoding | Read-only full-share-mode open; `node-tail` follow + offset reads; verify `run.ps1` write-encoding (PS5.1 `Out-File`=UTF-16!) |
| Queue management (add/reorder/delete) | #5 state desync; #5 atomic writes | Edit only when not running; atomic temp+rename writes; reconcile on external file change |
| Status / progress / rate-limit indicator | #5 desync; #11 timer drift | Have `run.ps1` emit `status.json`; use absolute resume timestamp |
| Notifications | #10 AUMID | `setAppUserModelId` + Start Menu shortcut; test packaged |
| Packaging / distribution | #8 packaging breaks | `asarUnpack` natives; absolute resource paths; sign or document SmartScreen; test clean-machine packaged build |

---

## Highest-Leverage Recommendation

The two cheapest changes that de-risk the most:
1. **Add a Windows Job Object (or `taskkill /T /F`) kill path from the first spawn** — prevents orphaned paid Claude sessions, the worst failure mode.
2. **Have `run.ps1` emit a small `status.json`** (backward-compatible, doesn't change `steps.txt` format or the CLI workflow) — converts the entire UI from fragile log-parsing/guessing into reading authoritative state, eliminating most of the state-desync class of bugs at once.

---

## Sources

- Electron child process lifecycle / orphaned-on-Windows: [electron/electron #16317](https://github.com/electron/electron/issues/16317), [#6120](https://github.com/electron/electron/issues/6120), [#9862](https://github.com/electron/electron/issues/9862), [Matthew Slipper — Everything About Electron Child Processes](https://www.matthewslipper.com/2019/09/22/everything-you-wanted-electron-child-process.html) — HIGH
- Windows process-tree kill (`taskkill /T /F`, no POSIX groups, Job Objects need native addon): [pnpm #12406](https://github.com/pnpm/pnpm/issues/12406), [Node child_process docs](https://nodejs.org/api/child_process.html), [Killing process families with node (Almenon)](https://medium.com/@almenon214/killing-processes-with-node-772ffdd19aad) — HIGH
- `before-quit`/`will-quit` not firing on Windows shutdown/logout: [Electron app docs](https://www.electronjs.org/docs/latest/api/app), [electron/electron #9613](https://github.com/electron/electron/issues/9613) — HIGH
- Console encoding / chcp 65001 / iconv-lite: [nodejs/help #3781](https://github.com/nodejs/help/issues/3781), [node-v0.x #2190](https://github.com/nodejs/node-v0.x-archive/issues/2190) — MEDIUM-HIGH
- PowerShell invocation (`-NoProfile`, `-ExecutionPolicy Bypass`, `-File` vs `-Command`, detached bug): [about_PowerShell_exe (MS Learn, 5.1)](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_powershell_exe?view=powershell-5.1), [about_Execution_Policies](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies), [node-v0.x #8795 (detached powershell)](https://github.com/nodejs/node-v0.x-archive/issues/8795) — HIGH
- Log tailing / file locking / rotation: [node-tail](https://github.com/lucagrulla/node-tail), [chokidar #1112 (race)](https://github.com/paulmillr/chokidar/issues/1112), [chokidar #446 (Windows locking)](https://github.com/paulmillr/chokidar/issues/446), [LogRocket — Node file locking](https://blog.logrocket.com/understanding-node-js-file-locking/) — MEDIUM-HIGH
- Electron security (contextIsolation/contextBridge/sandbox): [Electron docs via Context7](https://www.electronjs.org/docs/latest/tutorial/context-isolation), [process-model](https://www.electronjs.org/docs/latest/tutorial/process-model) — HIGH
- electron-builder Windows packaging (asarUnpack natives, NSIS, signing/SmartScreen): [electron-builder troubleshooting](https://www.electron.build/docs/troubleshooting/), [#2683](https://github.com/electron-userland/electron-builder/issues/2683), [#8399 (malformed NSIS)](https://github.com/electron-userland/electron-builder/issues/8399) — HIGH
