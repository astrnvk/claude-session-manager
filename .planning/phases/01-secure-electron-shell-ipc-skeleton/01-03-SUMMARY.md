# Plan 01-03 SUMMARY — Preload + Renderer

## Status: COMPLETE

## Changes made

### src/preload/index.ts
- Removed `@electron-toolkit/preload` import and `electronAPI` exposure — `window.electron` surface removed (narrow bridge)
- New `api: Api` object bound to `ipcRenderer.invoke(IpcChannels.ping)` from shared contract
- `contextBridge.exposeInMainWorld('api', api)` — only renderer-visible surface
- Template's `process.contextIsolated` guard kept

### src/preload/index.d.ts
- Removed `ElectronAPI` / `window.electron` declaration
- Now declares `window.api: Api` (typed from shared/ipc)

### src/renderer/src/App.tsx
- Full replacement: minimal React component with `useEffect` → `window.api.ping()` → renders pong result
- Removed `window.electron.ipcRenderer.send('ping')` template demo
- No `dangerouslySetInnerHTML` anywhere
- Return type changed from `JSX.Element` to `React.JSX.Element` (required for web tsconfig)

### src/renderer/src/components/Versions.tsx
- Template used `window.electron.process.versions` (now removed surface) → replaced with empty stub
  (component not used by our new App.tsx but still in the include glob; stub avoids tsc error)

### src/renderer/index.html
- Template already shipped CSP meta with `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:`
  Requirement satisfied (superset of required policy). No change needed.

## electronAPI decision
- `electronAPI` (`window.electron`) removed from preload exposure — narrower surface is preferred.
  Rationale: `@electron-toolkit/preload`'s electronAPI exposes `ipcRenderer`, `process`, and other APIs directly to renderer; removing it forces all IPC through the typed `window.api` verbs only.

## Template's App.tsx export style
- Template used `export default function App()` (default export) — kept same style.

## Gates
- `tsc --noEmit -p tsconfig.node.json` → **EXIT 0**
- `tsc --noEmit -p tsconfig.web.json` → **EXIT 0**
- Only renderer IPC: `window.api.ping` (confirmed)
- No `dangerouslySetInnerHTML` (confirmed)
- CSP meta present with `default-src 'self'` (confirmed)
