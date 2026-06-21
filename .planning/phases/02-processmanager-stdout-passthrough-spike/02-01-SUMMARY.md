# 02-01 SUMMARY — Pure Line-Splitter + ProcessManager Core

## Status: COMPLETE ✅

## What was built

### `src/shared/line-buffer.ts`
- `splitLines(text, carry)` — splits on `/\r?\n/`, prepends carry, pops trailing fragment back into carry, applies `stripBom` to each emitted line.
- `stripBom(line)` — strips leading UTF-8 BOM (`﻿`) via startsWith check.

### `src/shared/line-buffer.test.ts`
- 11 tests covering: LF split, carry prepend, CRLF, cross-chunk reassembly, BOM stripping, empty input, consecutive newlines, single-newline-with-carry, stripBom pass-through.

### `src/main/process-manager.ts`
- `buildArgs(StartOpts)` — pure exported function; pushes all flags as separate argv items (never interpolated into a string).
- `StreamDecoder` — exported class wrapping `StringDecoder('utf8')` + `splitLines`. Provides `process(buf)` and `flush()` for unit-testable multibyte-safe decoding.
- `ProcessManager` — constructor takes `send: (channel, payload) => void` (no mainWindow dependency). `start()` spawns `powershell.exe` with `windowsHide:true`, `stdio:['ignore','pipe','pipe']`, NO `shell:true`, NO `detached:true`. `stop()` uses `taskkill /PID <pid> /T /F`, treats "not found" and exit 128 as success (race-safe).

### `src/main/process-manager.test.ts`
- 17 tests: 6 buildArgs, 4 StreamDecoder (incl. 3-byte UTF-8 split-chunk), 5 stop() (idle/happy-path/not-found/128/real-error), 2 start() (send callback, already-running guard).
- `vi.mock('child_process')` with factory; `vi.mocked(spawn/exec)` for typed mock access.

### `vitest.config.ts`
- `include` widened to `['src/shared/**/*.test.ts', 'src/main/**/*.test.ts']`.

## Gates passed

| Gate | Result |
|------|--------|
| `npx tsc --noEmit -p tsconfig.node.json` | ✅ 0 errors |
| `node node_modules/vitest/vitest.mjs run src/main src/shared` | ✅ 30/30 |

## Deviations from plan
- Removed `private child` field (TS6133: set but never read). State tracked via `this.pid` only — sufficient for stop() logic.
- Cast `spawn(...)` result left as the inferred type; direct cast to `ChildProcessWithoutNullStreams` rejected (TS2352: `stdin: null` vs `Writable`). Used `!` non-null assertions on `child.stdout!` and `child.stderr!` instead.
- `firstChunkHex` stored as a local variable in `attach()` closure (not on sd instance) to avoid accessing private field via bracket notation.
- Channel strings are literal (`'pipeline:stdout'`, `'pipeline:line'`, `'pipeline:exit'`) — 02-02 will replace with `IpcChannels.*`.
