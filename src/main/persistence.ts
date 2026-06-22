// src/main/persistence.ts
// Atomic JSON read/write helpers and typed schemas for last-run and prefs.
// All functions are synchronous — called before window creation in app-ready.
import { writeFileSync, readFileSync, renameSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

/** Metadata written after a successful pipeline spawn; cleared on clean exit. */
export interface LastRun {
  pid: number
  startedAt: string       // ISO 8601 timestamp
  startAt: number | null  // -StartAt step index or null
  workDir: string | null  // -WorkDir value or null
}

/** User preferences persisted across restarts. */
export interface Prefs {
  windowBounds?: { x: number; y: number; width: number; height: number }
}

// ---------------------------------------------------------------------------
// Atomic write
// ---------------------------------------------------------------------------

/**
 * Atomic JSON write: writes to `${path}.tmp` then renames.
 * Never leaves a partial file on disk — if the process is killed mid-write,
 * the .tmp sibling is harmless (overwritten next call).
 */
export function atomicWriteJson(path: string, value: unknown): void {
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  renameSync(tmp, path)
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

/**
 * Reads and parses a JSON file.
 * Returns null when the file does not exist.
 * Throws SyntaxError when the file exists but contains malformed JSON —
 * callers are responsible for catching and recovering.
 */
export function readJsonOrNull<T>(path: string): T | null {
  if (!existsSync(path)) return null
  const raw = readFileSync(path, 'utf8')
  return JSON.parse(raw) as T
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

/**
 * Idempotent delete — does not throw if the file is absent.
 * Uses { force: true } so concurrent callers are safe.
 */
export function deleteIfExists(path: string): void {
  rmSync(path, { force: true })
}

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------

/** Resolves last-run.json inside a userData directory. */
export function lastRunPath(userDataDir: string): string {
  return join(userDataDir, 'last-run.json')
}

/** Resolves prefs.json inside a userData directory. */
export function prefsPath(userDataDir: string): string {
  return join(userDataDir, 'prefs.json')
}
