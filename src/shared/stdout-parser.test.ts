// src/shared/stdout-parser.test.ts
import { describe, it, expect } from 'vitest'
import { parseLine } from './stdout-parser'

describe('parseLine', () => {
  it('returns null for unrecognized lines', () => {
    expect(parseLine('')).toBeNull()
    expect(parseLine('Running step 3...')).toBeNull()
    expect(parseLine('some random output')).toBeNull()
  })

  it('parses loaded marker', () => {
    expect(parseLine('Loaded 27 step(s). Starting at 1.')).toEqual({
      kind: 'loaded', total: 27, startAt: 1,
    })
    expect(parseLine('Loaded 3 step(s). Starting at 2.')).toEqual({
      kind: 'loaded', total: 3, startAt: 2,
    })
  })

  it('parses step header', () => {
    expect(parseLine('=== [3/27] @opus /gsd-plan-phase 3 ===')).toEqual({
      kind: 'step', current: 3, total: 27, task: '@opus /gsd-plan-phase 3',
    })
    expect(parseLine('=== [1/1] @sonnet simple task ===')).toEqual({
      kind: 'step', current: 1, total: 1, task: '@sonnet simple task',
    })
  })

  it('parses model tag with and without leading whitespace', () => {
    expect(parseLine('  [model: opus]')).toEqual({ kind: 'model', model: 'opus' })
    expect(parseLine('[model: sonnet]')).toEqual({ kind: 'model', model: 'sonnet' })
    expect(parseLine('\t[model: claude-opus-4]')).toEqual({ kind: 'model', model: 'claude-opus-4' })
  })

  it('parses shell tag with leading whitespace', () => {
    expect(parseLine('  [shell] cd /d foo && npx tsc')).toEqual({
      kind: 'shell', task: 'cd /d foo && npx tsc',
    })
    expect(parseLine('[shell] npm run test')).toEqual({ kind: 'shell', task: 'npm run test' })
  })

  it('parses committed marker with leading whitespace', () => {
    expect(parseLine('  Committed step 3.')).toEqual({ kind: 'committed', step: 3 })
    expect(parseLine('Committed step 1.')).toEqual({ kind: 'committed', step: 1 })
  })

  it('parses no-changes marker with leading whitespace', () => {
    expect(parseLine('  Step 3 made no file changes; nothing to commit.')).toEqual({
      kind: 'noChanges', step: 3,
    })
    expect(parseLine('Step 1 made no file changes')).toEqual({ kind: 'noChanges', step: 1 })
  })

  it('parses usage limit marker', () => {
    expect(
      parseLine('  Usage limit hit at step 3 (attempt 1). Waiting 47 min, resume ~14:32.'),
    ).toEqual({ kind: 'limit', step: 3, attempt: 1, waitMin: 47, resumeHHMM: '14:32' })
  })

  it('parses pipeline complete', () => {
    expect(parseLine('Pipeline complete.')).toEqual({ kind: 'complete' })
  })

  it('parses stopping marker in various forms', () => {
    expect(parseLine('claude exited 1 at step 3 (not a limit). Stopping.')).toEqual({
      kind: 'stopping',
    })
    expect(parseLine('Shell step 2 failed. Stopping.')).toEqual({ kind: 'stopping' })
  })

  it('does NOT parse stopping when line contains Pipeline complete (RE_COMPLETE wins)', () => {
    // RE_COMPLETE is checked before RE_STOPPING
    expect(parseLine('Pipeline complete.')).toEqual({ kind: 'complete' })
  })

  it('parses paused marker with step number (V-08)', () => {
    expect(
      parseLine('Paused by request before step 5. Resume with: -StartAt 5'),
    ).toEqual({ kind: 'paused', step: 5 })
    expect(
      parseLine('  Paused by request before step 12. Resume with: -StartAt 12'),
    ).toEqual({ kind: 'paused', step: 12 })
  })

  it('paused line does NOT parse as stopping — RE_PAUSED wins (V-08 non-collision)', () => {
    // The resume hint does NOT end with "Stopping." so RE_STOPPING cannot match,
    // but also RE_PAUSED is checked before RE_STOPPING — confirmed non-collision.
    const result = parseLine('Paused by request before step 5. Resume with: -StartAt 5')
    expect(result?.kind).toBe('paused')
  })

  it('strips ANSI escape sequences before matching', () => {
    expect(parseLine('\x1b[32mPipeline complete.\x1b[0m')).toEqual({ kind: 'complete' })
    expect(parseLine('\x1b[1m=== [1/3] @opus task ===\x1b[0m')).toEqual({
      kind: 'step', current: 1, total: 3, task: '@opus task',
    })
  })
})
