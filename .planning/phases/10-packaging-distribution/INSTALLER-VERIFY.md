# Installer Verification Runbook (Phase 10)

This runbook is executed manually on a Windows machine to verify the packaged build before declaring v1 shippable.

## Prerequisites

- Windows 10 or 11
- Node.js ≥ 18 with `npm install` completed in the project root
- ~500MB free disk for the installer + install footprint

## Build

```powershell
cd "C:\My storage\claude-session-manager"
npm run build:win
```

Expected duration: 30-90 seconds.

Expected output:
- `dist/claude-session-manager-<version>-setup.exe`
- `dist/win-unpacked/` (unpacked tree — for asar inspection if needed)

If the build fails:
- Most common: missing native deps. Run `npm install` again and retry.
- electron-builder cache corruption: delete `%LOCALAPPDATA%\electron-builder\Cache` and retry.

## Install

1. Double-click the .exe in `dist/`.
2. SmartScreen warning expected (unsigned) — click "More info" → "Run anyway".
3. Choose install location (default per-user: `%LOCALAPPDATA%\Programs\claude-session-manager`).
4. Wait for completion (~10 seconds). Installer auto-launches the app.

## Smoke Test (in the installed app)

| # | Action | Expected |
|---|--------|----------|
| 1 | Window opens | Always-on-top window, taskbar icon shows |
| 2 | StatusBar shows | `○ IDLE` pill, `—/—` step counter |
| 3 | "ping → pong" line | Renders successfully (preload IPC works) |
| 4 | QueuePanel shows | "No steps loaded" (since C:\tmp\autopilot\steps.txt may not exist on this machine) |
| 5 | HistoryPanel collapsed by default | Click → expands; "No past runs yet" |
| 6 | Click Start | If C:\tmp\autopilot\run.ps1 exists, pipeline spawns; otherwise StatusBar may show error briefly |

## AUMID Verification

In PowerShell:
```powershell
Get-StartApps | Where-Object { $_.Name -like "*Claude Session*" }
```

Expected output:
```
Name                              AppID
----                              -----
Claude Session Manager            com.ilya.claude-session-manager
```

If AppID is wrong or missing:
- The desktop shortcut may not have inherited the AUMID. Check `electron-builder.yml > nsis.shortcutName === 'Claude Session Manager'`.
- The main process AUMID set via `electronApp.setAppUserModelId(...)` must match `appId` in electron-builder.yml.

## Resume Toast Verification (live test — optional)

This requires a real rate-limit event from `claude` CLI. Skip if not easy to reproduce.

1. Start a pipeline that will hit rate limits (heavy task on a near-quota account).
2. Wait for `Usage limit hit at step N (attempt 1). Waiting 47 min, resume ~HH:MM.` line.
3. The StatusBar shows `● WAITING` with countdown.
4. After ~47 minutes (or manual time travel), the pipeline auto-resumes.
5. Windows toast pops: **"Claude resumed — Step N of M is running again."**

If the toast does not appear:
- Verify Windows Focus Assist is OFF.
- Verify `Notification.isSupported()` returns true (Electron should always say true on Windows 10+).
- Verify AUMID is set (see above).

## Resource Resolution Verification

In the installed app, the title bar reads "Claude Session Manager" and the taskbar icon is the app icon (not the default Electron icon).

If the icon is wrong:
- `electron-builder.yml > asarUnpack` must include `resources/**`.
- `build/icon.ico` should be present (electron-builder auto-generates from `resources/icon.png` if `build/icon.*` is absent).

## Uninstall Verification

1. Settings → Apps → "Claude Session Manager" → Uninstall.
2. Confirm the install dir is removed (`%LOCALAPPDATA%\Programs\claude-session-manager` gone).
3. Confirm the desktop shortcut is removed.
4. The `userData` directory at `%APPDATA%\claude-session-manager\` is NOT removed by the uninstaller (this is Electron default behavior — user preferences/history persist for reinstall).

## Sign-off

Once all items above are verified on a clean Windows machine, this phase can be marked complete. Append the verification date and the operator's machine info below:

```
Verified by: <name>
Date: <YYYY-MM-DD>
Machine: <Windows version, fresh-install/upgrade/clean-VM>
Notes: <any deviations from expected behavior>
```
