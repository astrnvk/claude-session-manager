// src/main/index.persistence-helpers.ts
// Extracted orchestration helpers for orphan detection and last-run wiring.
// Kept in a separate module so tests can exercise the logic without
// bootstrapping the full Electron app (no side-effectful imports here).

import { type LastRun } from './persistence'

/** Dependencies injected by index.ts — mocked in tests. */
export interface OrphanDeps {
  readLastRun: () => LastRun | null
  isPidAlive: (pid: number) => Promise<boolean>
  showDialog: (pid: number, startedAt: string, workDir: string | null, startAt: number | null) => number
  killTree: (pid: number) => Promise<unknown>
  deleteLastRun: () => void
}

/**
 * Runs orphan detection at app-ready.
 * Returns true if a live orphan was detected (dialog was shown), false otherwise.
 */
export async function handleOrphanDetection(deps: OrphanDeps): Promise<boolean> {
  const last = deps.readLastRun()
  if (!last || !last.pid) return false

  const alive = await deps.isPidAlive(last.pid)
  if (alive) {
    const choice = deps.showDialog(last.pid, last.startedAt, last.workDir, last.startAt)
    if (choice === 0) {
      await deps.killTree(last.pid)
    }
  }
  // Clear the stale marker regardless — alive or dead
  deps.deleteLastRun()
  return alive
}

/** Dependencies for the send-function exit-clear logic. */
export interface ExitClearDeps {
  userDataDir: () => string | null
  deleteLastRun: () => void
}

/**
 * Called from the send() function when pipeline:exit is received.
 * Clears last-run.json on clean exit (code 0 or null); preserves on non-zero.
 */
export function handleExitClear(code: number | null, deps: ExitClearDeps): void {
  if (code === 0 || code == null) {
    if (deps.userDataDir() != null) {
      deps.deleteLastRun()
    }
  }
}
