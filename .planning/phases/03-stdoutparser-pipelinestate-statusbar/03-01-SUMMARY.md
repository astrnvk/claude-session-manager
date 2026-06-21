---
phase: 3
wave: 1
slug: stdoutparser-pipelinestate-statusbar
status: COMPLETE
gates: PASS
---

# Wave 1 Summary — Pure Core

## Deliverables

| File | Action | Description |
|---|---|---|
| `src/shared/stdout-parser.ts` | Created | `parseLine(raw): ParseEvent | null`. 9 regex patterns, ANSI strip, RE_STOPPING checked last. |
| `src/shared/stdout-parser.test.ts` | Created | 12 tests covering all marker types, ANSI, null returns. |
| `src/shared/pipeline-state.ts` | Created | `reducePipeline(s, e, now)` pure reducer + `initialState`. Imports types from `./ipc`. |
| `src/shared/pipeline-state.test.ts` | Created | 17 tests including Pitfall 2 (waiting→running on non-step resume signals). |
| `src/shared/ipc.ts` | Edited | Added `pipelineStateGet`/`pipelineStateChanged` channels; `PipelineStatus` type; `PipelineState` interface; `getPipelineState`/`onPipelineState` to `Api`. |
| `src/shared/ipc.test.ts` | Edited | Added 4 assertions (2 channel names + 2 type assertions). |
| `src/preload/index.ts` | Edited | Added `getPipelineState` and `onPipelineState` to the preload bridge (required for tsc gate). |

## Gates

- `vitest run src/shared` → **56/56 PASS**
- `npx tsc --noEmit -p tsconfig.node.json` → **PASS** (clean)

## Reconciliations Applied

1. `PipelineState`/`PipelineStatus` live in `ipc.ts`, not `pipeline-state.ts`.
2. `pipeline-state.ts` imports types from `'./ipc'`.
3. Reducer takes injected `now` — no `Date.now()` in pure functions.
4. `RE_STOPPING` checked last (unanchored).
5. Pitfall 2: `model`/`shell`/`committed`/`noChanges` while `waiting` clear waiting state.
6. `loaded` seeds `current` with `e.startAt`.
