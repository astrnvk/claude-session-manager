// src/main/window-prefs.ts
// Bounds validation and debounced save helper for BrowserWindow position persistence.
import { atomicWriteJson, prefsPath, type Prefs } from './persistence'

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

export const MIN_WIDTH = 360
export const MIN_HEIGHT = 480

/**
 * Returns true when `b` is a valid Bounds object:
 * - All four fields are finite numbers
 * - width >= MIN_WIDTH, height >= MIN_HEIGHT
 *
 * The display-availability check (is the bounds actually on a connected monitor?)
 * is performed at restore time in index.ts using screen.getAllDisplays().
 */
export function isBoundsValid(b: unknown): b is Bounds {
  if (typeof b !== 'object' || b === null) return false
  const r = b as Record<string, unknown>
  return (
    typeof r.x === 'number' &&
    typeof r.y === 'number' &&
    typeof r.width === 'number' &&
    typeof r.height === 'number' &&
    Number.isFinite(r.x) &&
    Number.isFinite(r.y) &&
    Number.isFinite(r.width) &&
    Number.isFinite(r.height) &&
    r.width >= MIN_WIDTH &&
    r.height >= MIN_HEIGHT
  )
}

/**
 * Returns a debounced save function for a single BrowserWindow.
 * Rapid calls within `delayMs` are coalesced — only the LAST bounds value
 * is written to disk, once per debounce window.
 *
 * The close-time save in index.ts bypasses this debounce and calls
 * atomicWriteJson directly to capture the exact close-time position.
 */
export function makeDebouncedSave(
  userDataDir: string,
  delayMs = 500,
): (bounds: Bounds) => void {
  let pending: Bounds | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  return function save(bounds: Bounds): void {
    pending = bounds
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      if (pending) {
        const prefs: Prefs = { windowBounds: pending }
        atomicWriteJson(prefsPath(userDataDir), prefs)
      }
      pending = null
      timer = null
    }, delayMs)
  }
}
