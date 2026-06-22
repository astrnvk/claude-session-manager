# Claude Session Manager

An always-on-top Electron control panel for the `run.ps1` + `steps.txt` autopilot pipeline.

## Recommended IDE Setup

- [VSCode](https://code.visualstudio.com/) + [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) + [Prettier](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode)

## Project Setup

### Install

```bash
$ npm install
```

### Development

```bash
$ npm run dev
```

### Build

```bash
# For windows
$ npm run build:win

# For macOS
$ npm run build:mac

# For Linux
$ npm run build:linux
```

## Building the Installer

The project produces a Windows NSIS installer via electron-builder.

### Prerequisites

- Node.js >= 18
- `npm install` already run
- Windows 10/11 (cross-compiling from other OSes is possible but untested)

### Build

```bash
npm run build:win
```

Output: `dist/claude-session-manager-<version>-setup.exe` (~120 MB unpacked Electron runtime).

### Verifying the installed build

1. Run the installer; choose the per-user install location (no admin elevation required).
2. A desktop shortcut "Claude Session Manager" is created.
3. Launch from the shortcut — window opens, ping -> pong appears.
4. To confirm AUMID is correctly registered (so resume toasts route properly), run in PowerShell:
   ```powershell
   Get-StartApps | Select-String "Claude Session Manager"
   ```
   Expected output line includes `AppID: com.ilya.claude-session-manager`.

### Notes

- Code signing is not configured in v1 — Windows SmartScreen will show "Unknown publisher" until a cert is added.
- Auto-update is not configured in v1 (the `publish.url` in `electron-builder.yml` is a placeholder).
- The `run.ps1` autopilot script lives at `C:\tmp\autopilot\run.ps1` and is NOT bundled with the app (controlled external artifact per Phase 2 design).

