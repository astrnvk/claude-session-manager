# 02-02 SUMMARY — IPC Contract + Main Handler + Preload Bridge

## Status: COMPLETE ✅

## What was built

### `src/shared/ipc.ts` (extended)
- Added `IpcChannels`: `pipelineStart`, `pipelineStop`, `pipelineStdout`, `pipelineLine`, `pipelineExit`.
- Added payload types: `PipelineStartOpts`, `PipelineStartResult`, `PipelineStopResult`, `StreamKind`, `PipelineStdoutPayload`, `PipelineLinePayload`, `PipelineExitPayload`.
- Extended `Api` interface: `pipelineStart`, `pipelineStop`, `pipelineOnStdout`, `pipelineOnLine`, `pipelineOnExit`.

### `src/shared/ipc.test.ts` (extended)
- 12 tests: 6 channel-name string assertions + 6 Api type signature checks via `expectTypeOf`.

### `src/main/process-manager.ts` (updated)
- Removed local `StartOpts` / `StreamKind` — now imported from `../shared/ipc`.
- Replaced string literals `'pipeline:stdout'`, `'pipeline:line'`, `'pipeline:exit'` with `IpcChannels.pipelineStdout`, `IpcChannels.pipelineLine`, `IpcChannels.pipelineExit`.
- Re-exports `PipelineStartOpts as StartOpts` for backwards compat.

### `src/main/index.ts` (wired)
- `ProcessManager` instantiated at module level; `send` callback is `mainWindow?.webContents.send(channel, payload)` (optional chain is safe during window close).
- `ipcMain.handle(IpcChannels.pipelineStart, ...)` — validates opts at the IPC boundary: `dryRun`/`gitCommit` must be `=== true`, `startAt` must be finite positive (floor'd), `workDir` must be non-empty string.
- `ipcMain.handle(IpcChannels.pipelineStop, ...)` — delegates to `pm.stop()`.
- `app.on('before-quit', () => void pm.stop())` — best-effort tree-kill on app exit.

### `src/preload/index.ts` (extended)
- `sub<T>(channel, cb)` helper: registers `ipcRenderer.on`, strips raw `IpcRendererEvent`, returns an unsubscribe function.
- Exposed all five pipeline methods on the `api` object: `pipelineStart`, `pipelineStop`, `pipelineOnStdout`, `pipelineOnLine`, `pipelineOnExit`.

## Gates passed

| Gate | Result |
|------|--------|
| `npx tsc --noEmit -p tsconfig.node.json` | ✅ 0 errors |
| `npx tsc --noEmit -p tsconfig.web.json` | ✅ 0 errors |
| `node node_modules/vitest/vitest.mjs run src/main src/shared` | ✅ 40/40 |

## Deviations from plan
None significant. Validation logic at ipcMain boundary follows the plan verbatim.
