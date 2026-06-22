---
phase: 10-packaging-distribution
plan: 01
subsystem: installer-config
tags: [packaging, electron-builder, nsis, windows, aumid]
status: complete
requires: []
provides: [installer-config]
affects:
  - electron-builder.yml
  - package.json
  - README.md
tech-stack:
  added: []
  patterns: [electron-builder, nsis-per-user-install]
key-files:
  created: []
  modified:
    - electron-builder.yml
    - package.json
    - README.md
decisions:
  - "appId locked to com.ilya.claude-session-manager (matches AUMID in src/main/index.ts:190)"
  - "productName 'Claude Session Manager' (replaces csm-scaffold placeholder)"
  - "NSIS oneClick=false, perMachine=false — per-user install, no admin elevation"
  - "nsis.shortcutName literal (not ${productName}) for predictable Start menu appearance"
  - ".planning/** excluded from installer via files filter"
  - "mac and linux YAML blocks preserved structurally (deferred targets, not deleted)"
metrics:
  duration_min: ~6
  completed: 2026-06-22
  tasks: 7
  files_modified: 3
  tests_status: 332 passed
  typecheck_status: clean (node + web)
---

# Phase 10 Plan 01: Installer Configuration Summary

One-liner: electron-builder configured with correct appId (matching AUMID), per-user NSIS installer, planning artifacts excluded from package, README documents build + verification.

## What Shipped

Three files modified to turn the scaffold's placeholder packaging config into a production-shaped Windows installer build:

1. **`electron-builder.yml`** — all installer metadata aligned with the app's runtime identity.
2. **`package.json`** — added `productName` field so electron-builder's `${productName}` interpolation has the canonical value.
3. **`README.md`** — added "Building the Installer" section with prerequisites, build command, output path, AUMID verification PowerShell, and notes on deferred items (signing, auto-update, run.ps1 location).

No code in `src/` was touched — the AUMID in `src/main/index.ts:190` was already `com.ilya.claude-session-manager` (set in an earlier phase), so it now matches `appId` by design rather than by edit.

## Detailed Changes

### `electron-builder.yml`

| Field | Before | After |
| --- | --- | --- |
| `appId` | `com.electron.app` | `com.ilya.claude-session-manager` |
| `productName` | `csm-scaffold` | `Claude Session Manager` |
| `files` (added entry) | — | `'!{.planning,.planning/**}'` |
| `win.executableName` | `csm-scaffold` | `claude-session-manager` |
| `nsis.shortcutName` | `${productName}` | `Claude Session Manager` (literal) |
| `nsis.uninstallDisplayName` | `${productName}` | `Claude Session Manager` (literal) |
| `nsis.oneClick` | (absent) | `false` |
| `nsis.perMachine` | (absent) | `false` |
| `linux.maintainer` | `electronjs.org` | `ilya` |

Preserved: `asarUnpack: resources/**`, mac/dmg/linux/appImage blocks (deferred targets — kept structurally for future), `publish.url` placeholder (auto-update deferred per CONTEXT decision #6).

### `package.json`

Added `"productName": "Claude Session Manager"` as the second top-level field (after `name`). The `"name"` field was already `claude-session-manager` from a prior phase, so no change there. `scripts.build:win` already exists from the scaffold (`npm run build && electron-builder --win`).

### `README.md`

Appended a new top-level section `## Building the Installer` covering:

- Prerequisites (Node ≥ 18, npm install, Windows 10/11)
- Build command (`npm run build:win`) + output path (`dist/claude-session-manager-<version>-setup.exe`, ~120 MB)
- Verification steps: per-user install, desktop shortcut, ping/pong sanity check
- PowerShell AUMID check: `Get-StartApps | Select-String "Claude Session Manager"` (expects `AppID: com.ilya.claude-session-manager`)
- Notes section: code signing deferred, auto-update deferred, `run.ps1` lives externally at `C:\tmp\autopilot\run.ps1` (not bundled — Phase 2 design)

## Verification

All acceptance grep checks passed (output captured in execution log):

```
appId: com.ilya.claude-session-manager           electron-builder.yml:1
productName: Claude Session Manager              electron-builder.yml:2
executableName: claude-session-manager           electron-builder.yml:16
oneClick: false                                  electron-builder.yml:22
perMachine: false                                electron-builder.yml:23
'!{.planning,.planning/**}'                      electron-builder.yml:12
"productName": "Claude Session Manager"          package.json:3
"build:win":                                     package.json:20
## Building the Installer                        README.md:36
Get-StartApps | Select-String                    README.md:61
com.ilya.claude-session-manager                  README.md:63
setAppUserModelId('com.ilya.claude-session-manager')  src/main/index.ts:190
```

Test + typecheck results:

| Check | Result |
| --- | --- |
| `vitest run src/main src/shared` | **332 passed** (20 test files, 2.00s) |
| `tsc --noEmit -p tsconfig.node.json --composite false` | clean (no output) |
| `tsc --noEmit -p tsconfig.web.json` | clean (no output) |

Per the plan, `npm run build:win` was **not** run in 10-01 — the actual binary-producing build verification is plan 10-02's responsibility (it produces a ~120 MB artifact and benefits from being its own checkpoint).

## Deviations from Plan

None — plan executed exactly as written. The only adjustment worth noting: `package.json` did not previously have a `productName` field at all (the plan said "verify or set") so this counts as adding rather than fixing.

## Threat-Model Check

All three threats from the plan's threat model remain addressed:

| Threat | Status |
| --- | --- |
| Tampered installer impersonates the app (Spoofing) | Accepted — code signing deferred to a later phase per CONTEXT decision #5; SmartScreen warning is the v1 UX |
| AUMID mismatch routes toasts to "Electron" (UX) | **Mitigated** — `appId === setAppUserModelId(...)` argument, verified by grep |
| Planning artifacts in installer leak internal docs (Info disclosure) | **Mitigated** — `'!{.planning,.planning/**}'` files-filter entry added |

No new threat surface introduced.

## Known Stubs

None. This is configuration, not data wiring — no UI rendering paths, no empty arrays flowing to the renderer.

## Self-Check: PASSED

- electron-builder.yml: FOUND (modified)
- package.json: FOUND (modified)
- README.md: FOUND (modified)
- src/main/index.ts AUMID line 190: FOUND, matches `com.ilya.claude-session-manager`
- Implementation commit `70494b3`: FOUND in `git log --oneline`

## Hand-off to 10-02

10-02 (build verification + manual checkpoint runbook) can now:

1. Run `npm run build:win` and expect output at `dist/claude-session-manager-0.1.0-setup.exe`.
2. Install on a fresh Windows user account; verify desktop shortcut named "Claude Session Manager" appears.
3. Run `Get-StartApps | Select-String "Claude Session Manager"` after install — should report `AppID: com.ilya.claude-session-manager`.
4. Launch from shortcut → window opens → run a tiny pipeline → confirm StatusBar / QueuePanel work in the packaged build (no asar-resolution errors for `resources/icon.png`).
5. Document the manual checkpoint in `INSTALLER-VERIFY.md` (the new file 10-02 creates per CONTEXT file scope).
