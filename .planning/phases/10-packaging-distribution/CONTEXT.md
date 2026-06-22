# Phase 10 Context — Packaging + Distribution

## Goal (from ROADMAP.md)

Ship a real, installable Windows app that runs correctly on a clean machine.

## Requirements

No functional requirements (distribution phase). Success criteria from ROADMAP:

1. electron-builder produces an NSIS installer that installs and launches on a clean Windows 11 machine
2. The installed shortcut carries the AUMID so resume toasts work in the packaged build (verified packaged, not just in dev)
3. Native modules and resources resolve correctly in the asar-packaged app (no missing-file or path errors)

## Locked Decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | Builder: electron-builder (already present in package.json — `npm run build:win` exists) | No new toolchain |
| 2 | appId: `com.ilya.claude-session-manager` — MUST match the AUMID set in `electronApp.setAppUserModelId(...)` in index.ts | Installed shortcut inherits appId → toasts route to the correct app identity |
| 3 | productName: `Claude Session Manager` (human-readable, used in shortcut + installer) | Currently `csm-scaffold` — replace |
| 4 | Target: NSIS only for v1 (Windows-only target); leave mac/linux blocks in YAML for future, but don't actively build them | Windows is the customer surface |
| 5 | Code signing: NOT in v1 — users get the "unknown publisher" SmartScreen warning. Phase 10.1 (future) adds a cert | Practical scope; signing requires a cert |
| 6 | Auto-update: NOT in v1 — leave the `publish.url: https://example.com/auto-updates` placeholder unchanged but mark deferred | Auto-update needs a real CDN + signing |
| 7 | Installed location: per-user default (NSIS `oneClick: false, perMachine: false` — let the user choose) | Avoids admin elevation |
| 8 | Desktop shortcut: yes (existing `createDesktopShortcut: always`) — required for AUMID to attach in some Windows versions | Verified per electron docs |
| 9 | asarUnpack: keep `resources/**` (icon.png), add `run.ps1` reference NOT inside resources — it lives at `C:\tmp\autopilot\run.ps1` (out-of-app per Phase 2 design) | run.ps1 is a controlled external artifact, not bundled |
| 10 | Verification: build the installer locally, install on a "clean" simulated env (different Windows user account or fresh VM if available), launch, verify: window opens, ping pong works, app icon shows in taskbar, AUMID `com.ilya.claude-session-manager` visible in `app.getPath('userData')` | Manual checkpoint |
| 11 | Documentation: short README section "Building the installer" with `npm run build:win` command + output path note | Future-maintainer support |

## Wave Structure

| Wave | Plan | What it builds | Depends on |
|------|------|----------------|------------|
| 1 | 10-01 | electron-builder.yml updates (appId, productName, NSIS settings) + README build section | — |
| 2 | 10-02 | Build verification + manual checkpoint runbook | 10-01 |

## File Scope

### MODIFIED

| File | Why |
|------|-----|
| `electron-builder.yml` | appId, productName, win settings, NSIS settings |
| `package.json` (productName already there?) | Verify productName + scripts |
| `README.md` | Add "Building the installer" + AUMID verification section |
| `src/main/index.ts` | Ensure AUMID matches appId — currently `com.ilya.claude-session-manager` set via `electronApp.setAppUserModelId` |

### NEW

| File | Purpose |
|------|---------|
| `.planning/phases/10-packaging-distribution/INSTALLER-VERIFY.md` | The manual checkpoint runbook |

## Out of Scope

- Code signing (deferred — needs cert)
- Auto-update (deferred — needs CDN)
- Mac/Linux builds (Windows-only target)
- MSI / appx alternative installers

## Key Risks (mitigated)

1. **appId mismatch with AUMID** → toasts orphaned. Verify with: `Get-StartApps | findstr "Claude"` shows our app with the correct AppID.
2. **asarUnpack misses a native dep** → app crashes at startup. Phase 10-02 checkpoint verifies a clean install boots cleanly.
3. **NSIS installer demands admin** → friction. perMachine:false avoids elevation.
4. **resources/icon.png missing in packaged build** → fallback to default icon. Verify icon shows in installer + taskbar in the checkpoint.

## Verification

- Build: `npm run build:win` produces `dist/claude-session-manager-X.Y.Z-setup.exe`
- Install: run the .exe on a fresh user account or clean machine; verify shortcut + launch + window display
- AUMID: PowerShell `Get-StartApps | Select-String "Claude Session Manager"` returns AppID `com.ilya.claude-session-manager`
- Manual end-to-end: start a tiny pipeline, confirm StatusBar + QueuePanel work in the packaged build
- Resume toast (deferred to a real rate-limit event)
