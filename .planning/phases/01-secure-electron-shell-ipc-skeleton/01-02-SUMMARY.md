# Plan 01-02 SUMMARY — Harden Main Process

## Status: COMPLETE

## Changes made to src/main/index.ts
- Module-scoped `let mainWindow: BrowserWindow | null = null` declared
- `createWindow()` now returns `BrowserWindow` (assigned to mainWindow on call)
- Single-instance lock: `requestSingleInstanceLock()` + `app.quit()` on no-lock path
- `second-instance` handler: `restore()` + `show()` + `focus()`
- BrowserWindow options: width=420, height=640, minWidth=360, minHeight=480, title="Claude Session Manager", alwaysOnTop=true
- `win.setAlwaysOnTop(true, 'screen-saver')` called after window creation
- `setVisibleOnAllWorkspaces` NOT added (Windows no-op — correct)
- Explicit webPreferences: `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` (template had `sandbox: false`; corrected)
- `electronApp.setAppUserModelId('com.ilya.claude-session-manager')` used (`@electron-toolkit/utils` was present)
- `ipcMain.handle(IpcChannels.ping, () => 'pong')` registered; old `ipcMain.on('ping')` demo removed
- `IpcChannels` imported from `'../shared/ipc'`

## Additional fix: tsconfig.node.json
- Added `src/shared/**/*` to `include` array so `src/shared/ipc.ts` is visible to both main and preload
  (was getting TS6307: file not listed in project)

## Gates
- `tsc --noEmit -p tsconfig.node.json` → **EXIT 0**
- Forbidden patterns absent: no `setVisibleOnAllWorkspaces`, no `nodeIntegration: true`, no `contextIsolation: false`, no `ipcMain.on('ping')`
