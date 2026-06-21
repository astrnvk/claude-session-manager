# Phase 1 — Manual Verification Checklist

Run all steps on Windows 11 using `powershell.exe`. All must pass before /gsd-verify-work.

## Automated pre-checks (run first)
- [ ] `npx vitest run src/shared` → all pass
- [ ] `npx tsc --noEmit -p tsconfig.node.json` → no errors
- [ ] `npx tsc --noEmit -p tsconfig.web.json` → no errors

## SC-1: App launches an always-on-top window
1. Run `npm run dev`.
- [ ] An Electron window titled "Claude Session Manager" appears (~420x640).
- [ ] The window stays above other normal/maximized windows when they are focused (always-on-top).

## SC-2: Renderer has no Node access (security enforced)
2. In the running app, open DevTools (it may auto-open in dev; otherwise Ctrl+Shift+I) → Console.
- [ ] No red "SECURITY/IPC FAILURE" banner is shown in the window body.
- [ ] In the console, `typeof require` returns `"undefined"`.
- [ ] In the console, `window.process` returns `undefined`.
- [ ] In the console, `window.module` returns `undefined`.

## SC-3: window.api.ping round-trip
3. Observe the window body.
- [ ] The page shows `ping → pong` (NOT `ping → …` and NOT `ping → ERROR:`).
- [ ] In the console, `typeof window.api.ping` returns `"function"`.

## SC-4: Second instance focuses existing window
4. With the app already running, launch a second instance (run `npm run dev` again in a new terminal, OR run the built/installed exe a second time).
- [ ] No second window opens.
- [ ] The already-open window comes to the foreground / receives focus.

## Result
- [ ] All four success criteria pass → record PASS in 01-04-SUMMARY.md.
