# Empirical Findings — DryRun Stdout Spike

## Measurement Method

Node.js probe (`C:\tmp\probe-dryrun.js`) spawning `powershell.exe -NoProfile -NoLogo -ExecutionPolicy Bypass -File C:\tmp\autopilot\run.ps1 -DryRun` with the same `spawn()` options as `ProcessManager` (`cwd: 'C:\tmp\autopilot'`, `windowsHide: true`, `stdio: ['ignore','pipe','pipe']`). Run inside the project dir on 2026-06-21.

---

## Detected Encoding

**UTF-8 (plain ASCII subset for DryRun output)**

First-chunk hex (first 32 bytes):
```
4c6f6164656420323720737465702873292e205374617274696e672061742031
```

Decoded: `Loaded 27 step(s). Starting at 1` — plain ASCII, no BOM prefix.

| Check | Result |
|-------|--------|
| UTF-8 BOM (`ef bb bf`) | ❌ absent |
| UTF-16LE BOM (`ff fe`) | ❌ absent |
| Null-byte interleave (UTF-16 signature) | ❌ absent |
| Encoding per run.ps1 line 55 | `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8` |

**Conclusion:** PowerShell is writing UTF-8 without BOM, as configured by the script itself.

---

## Recommended Decoder

`StringDecoder('utf8')` from Node.js `string_decoder` module. This is the correct choice:
- Handles chunk boundaries for multi-byte characters (e.g. em-dashes in banner lines)
- No BOM stripping needed at the stream level (no BOM emitted)
- `splitLines()` BOM stripping on individual lines is a safety net and does not trigger in practice

**Do not use:** `toString('utf8')` on raw buffers — unsafe across chunk boundaries for multi-byte chars.
**Do not use:** `toString('utf16le')` — no UTF-16 output observed.

---

## Marker Timeline (LIVE vs STEP-END)

DryRun produces 140 chunks across 27 steps in 252ms total. All chunks arrive between 215–241ms (tight burst at process end since DryRun completes instantly).

Chunk size distribution: `[33, 1, 1, 43, 1, 33, 1, 1, 38, 1, ...]`

The pattern `(N, 1, 1, M, 1)` maps to:
- `N` = step header body (e.g. `Loaded 27 step(s). Starting at 1.`)
- `1` = `\n` (end of `Write-Host` line)  
- `1` = `\n` (blank line from `Write-Host ""`)
- `M` = step task text (`=== [i/27] ... ===`)
- `1` = `\n` (the `(dry run - not invoking claude)` line)

**In DryRun:** No LIVE vs STEP-END distinction — all chunks are tiny (≤95 bytes) and arrive nearly simultaneously.

**In a real run (extrapolated from source analysis):**
- `Write-Host "=== [i/N] task ==="` → LIVE, per-step banner, tiny chunk, arrives before claude launches
- claude session stdout → LIVE streaming lines during the session
- `Write-Host "Pipeline complete."` → STEP-END marker, after all steps finish

---

## Largest Single-Burst Body Size

**DryRun measured:** 95 bytes (longest step header: `=== [4/27] cd /d D:\coding\claude-session-manager && npx tsc --noEmit -p tsconfig.node.json ===`)

**Real run estimate (unmeasured):** claude session output will produce multi-KB bursts per output flush, bounded by the 200KB renderer cap.

---

## Surprises

1. **Extremely fine-grained pipe writes:** Each `Write-Host` call generates 2–3 separate pipe write events (the text, then `\n`, sometimes the blank `\n`). This means the renderer's `onStdout` fires per-`Write-Host`, not per logical line. The `splitLines` carry-over handles partial lines correctly.

2. **No ANSI escape codes in pipe output:** PowerShell suppresses color codes (`-ForegroundColor`) when stdout is a pipe, not a terminal. The `Write-Host -ForegroundColor Cyan` calls produce plain text. The live pane will show raw text without color — acceptable for Phase 2 spike.

3. **All DryRun output arrives in a burst:** 215–241ms timestamp cluster means no real "streaming" in DryRun. Real runs with actual claude sessions will interleave lines over minutes, which is the actual streaming path to validate.

4. **Exit code 0 on clean DryRun:** Confirmed via empirical probe and process `close` event.

---

## Measurement Status

| Measurement | Status |
|-------------|--------|
| Encoding (UTF-8 vs UTF-16) | ✅ MEASURED — UTF-8, no BOM |
| First-chunk hex bytes | ✅ MEASURED — `4c6f616465642032...` |
| BOM presence | ✅ MEASURED — absent |
| Exit code 0 on DryRun | ✅ MEASURED — exit 0 |
| Chunk count and sizes for DryRun | ✅ MEASURED — 140 chunks, max 95 bytes |
| Timing profile (streaming cadence) | ✅ MEASURED (DryRun) — burst at 215–241ms |
| ANSI codes in pipe output | ✅ MEASURED — absent (PowerShell strips on pipe) |
| Real-run streaming cadence | ⬜ UNMEASURED-PENDING-REAL-RUN |
| Real-run burst size (claude output) | ⬜ UNMEASURED-PENDING-REAL-RUN |
| `[pm hex stdout]` main-process log (Electron) | ⬜ UNMEASURED-PENDING-REAL-RUN (requires `npm run dev`) |
