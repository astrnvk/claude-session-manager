# Plan 05-01 Summary — Shared Contract Widening

**Executed:** 2026-06-22
**Status:** COMPLETE — all gates green

## Files Changed

| Action | File | Notes |
|--------|------|-------|
| EDITED | `src/shared/ipc.ts` | PipelineStatus widened to include 'stopping' \| 'paused'; IpcChannels.pipelinePause = 'pipeline:pause'; Api.pausePipeline added |
| EDITED | `src/shared/ipc.test.ts` | Added pipelinePause channel assertion + pausePipeline type test + stopping/paused assignability tests |
| EDITED | `src/shared/stdout-parser.ts` | Added paused ParseEvent variant; RE_PAUSED regex inserted before RE_STOPPING (ordering critical) |
| EDITED | `src/shared/stdout-parser.test.ts` | Added V-08 paused parse test + non-collision test |
| EDITED | `src/shared/pipeline-state.ts` | case 'paused' reducer; exit guard extended for paused (keep) + stopping (resolve to idle) |
| EDITED | `src/shared/pipeline-state.test.ts` | Added V-09 (paused event), V-10 (exit after pause stays paused), V-06 (stopping exit → idle) |
| EDITED | `src/preload/index.ts` | pausePipeline stub to satisfy Api interface for typecheck:node gate |

## Key Correctness Facts

- RE_PAUSED is inserted BEFORE RE_STOPPING to prevent the unanchored stopping check from shadowing it
- The pause-hint line ("Resume with: -StartAt N") does NOT end with "Stopping." so there is no RE_STOPPING collision
- `case 'stopping':` ParseEvent still maps to 'error' (crash from run.ps1); `stopping` PipelineStatus is renderer-optimistic
- `case 'paused':` reducer returns new object with status:'paused', current:e.step, resumeAt:null
- Exit guard: paused state survives clean exit; stopping state resolves to idle (not error)

## Gate Results

```
vitest run src/shared/ipc.test.ts src/shared/stdout-parser.test.ts src/shared/pipeline-state.test.ts
→ 57 tests passed (3 test files)
tsc --noEmit -p tsconfig.node.json → clean
tsc --noEmit -p tsconfig.web.json  → 2 expected StatusBar Record errors (drift guard; fixed in 05-04)
```

## Self-Check: PASSED
