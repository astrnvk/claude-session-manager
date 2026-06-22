// src/main/start-opts.ts

/** Validate a user-supplied restart/start step. Returns an integer in 1..total, else undefined.
 *  Rejects NaN, <=0, non-integers (floats), and values > total. ASVS V5.1. */
export function validateStartAt(raw: unknown, total: number | null): number | undefined {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return undefined
  if (raw < 1) return undefined
  if (total !== null && raw > total) return undefined
  return raw
}
