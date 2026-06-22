# Plan 04-01 Summary — Pure Core + IPC

**Executed:** 2026-06-22
**Status:** COMPLETE — all gates green

## Files Changed

| Action | File | Notes |
|--------|------|-------|
| EDITED | `src/shared/ipc.ts` | Added `queueGet`/`queueChanged` channels; `QueueStepKind`, `QueueStepStatus`, `QueueStep`, `QueueState` types; `getQueue`/`onQueue` Api methods |
| NEW | `src/shared/steps-parser.ts` | `parseSteps(text) → QueueStep[]`; lossless, BOM-stripped, CRLF-tolerant, mirrors run.ps1 L93-94 filter exactly |
| NEW | `src/shared/steps-parser.test.ts` | 24 tests: blank/comment, execIndex, classification (model/shell/plain), raw preservation, round-trip, BOM, CRLF, trailing newline, real-file fixture pins |
| NEW | `src/shared/queue-state.ts` | `initialQueueState`, `seedQueue`, `reduceQueue`; status precedence `error>done>running>skipped>pending`; same-ref on no-op |
| NEW | `src/shared/queue-state.test.ts` | 28 tests: step/committed/noChanges/loaded/stopping/exit, precedence, idempotence, same-ref, no-op events |
| EDITED | `src/shared/ipc.test.ts` | Added 4 assertions: queue channel names + Api type signatures |
| EDITED | `src/preload/index.ts` | Added `getQueue`/`onQueue` to satisfy `Api` interface (required for tsc gate) |

## Key Correctness Facts Verified

- **27 executable lines** in `C:\tmp\autopilot\steps.txt` (real file fixture pin)
- **exec 8 = physical line 79** = `@opus /gsd-plan-phase 4` (the most critical alignment fact)
- **exec 9 = physical line 81** = `@sonnet /gsd-execute-phase 4`
- **BOM**: without `stripBom`, step count = 28 (off by one); with it = 27 ✓
- **same-ref dedupe**: no-op events return identical object reference

## Gate Results

```
vitest run src/shared    → 112 tests passed (6 test files)
tsc --noEmit -p tsconfig.node.json  → clean
tsc --noEmit -p tsconfig.web.json   → clean
```
