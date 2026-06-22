// src/shared/stdout-parser.ts
export type ParseEvent =
  | { kind: 'loaded'; total: number; startAt: number }
  | { kind: 'step'; current: number; total: number; task: string }
  | { kind: 'model'; model: string }
  | { kind: 'shell'; task: string }
  | { kind: 'committed'; step: number }
  | { kind: 'noChanges'; step: number }
  | { kind: 'limit'; step: number; attempt: number; waitMin: number; resumeHHMM: string }
  | { kind: 'complete' }
  | { kind: 'stopping' }
  | { kind: 'paused'; step: number }
  | { kind: 'exit'; code: number | null }

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g

const RE_LOADED    = /^Loaded (\d+) step\(s\)\. Starting at (\d+)\./
const RE_STEP      = /^=== \[(\d+)\/(\d+)\] (.*) ===$/
const RE_MODEL     = /^\s*\[model: (.+?)\]\s*$/
const RE_SHELL     = /^\s*\[shell\] (.*)$/
const RE_COMMITTED = /^\s*Committed step (\d+)\./
const RE_NOCHANGE  = /^\s*Step (\d+) made no file changes/
const RE_LIMIT     = /^\s*Usage limit hit at step (\d+) \(attempt (\d+)\)\. Waiting (\d+) min, resume ~(\d{2}:\d{2})\./
const RE_COMPLETE  = /^Pipeline complete\.$/
const RE_PAUSED    = /^\s*Paused by request before step (\d+)\./
const RE_STOPPING  = /Stopping\.$/

export function parseLine(raw: string): ParseEvent | null {
  const line = raw.replace(ANSI, '')
  let m: RegExpMatchArray | null

  if ((m = line.match(RE_LOADED)))
    return { kind: 'loaded', total: Number(m[1]), startAt: Number(m[2]) }

  if ((m = line.match(RE_STEP)))
    return { kind: 'step', current: Number(m[1]), total: Number(m[2]), task: m[3] }

  if ((m = line.match(RE_MODEL)))
    return { kind: 'model', model: m[1] }

  if ((m = line.match(RE_SHELL)))
    return { kind: 'shell', task: m[1] }

  if ((m = line.match(RE_COMMITTED)))
    return { kind: 'committed', step: Number(m[1]) }

  if ((m = line.match(RE_NOCHANGE)))
    return { kind: 'noChanges', step: Number(m[1]) }

  if ((m = line.match(RE_LIMIT)))
    return { kind: 'limit', step: Number(m[1]), attempt: Number(m[2]), waitMin: Number(m[3]), resumeHHMM: m[4] }

  if (RE_COMPLETE.test(line))
    return { kind: 'complete' }

  if ((m = line.match(RE_PAUSED)))
    return { kind: 'paused', step: Number(m[1]) }

  // RE_STOPPING checked last — unanchored substring match must not shadow RE_COMPLETE
  if (RE_STOPPING.test(line))
    return { kind: 'stopping' }

  return null
}
