// src/main/pause-control.ts
import { writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const AUTOPILOT_DIR = 'C:\\tmp\\autopilot'
export const PAUSE_FILE = join(AUTOPILOT_DIR, 'PAUSE')

/** Writes the PAUSE sentinel to the hardcoded path. Takes no caller path (ASVS V5.3, path-traversal). */
export function writePauseSentinel(): void {
  writeFileSync(PAUSE_FILE, '')
}

/** Removes the PAUSE sentinel; idempotent (no throw if absent). */
export function clearPauseSentinel(): void {
  rmSync(PAUSE_FILE, { force: true })
}
