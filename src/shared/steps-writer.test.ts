// src/shared/steps-writer.test.ts
import { tmpdir } from 'node:os'
import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, afterEach } from 'vitest'
import { parseSteps } from './steps-parser'
import { stripBom } from './line-buffer'
import {
  composeRaw,
  serializeSteps,
  addStep,
  deleteStep,
  reorderStep,
  atomicWrite,
} from './steps-writer'

// ---------------------------------------------------------------------------
// composeRaw
// ---------------------------------------------------------------------------

describe('composeRaw', () => {
  // V-01: model step
  it('V-01: composes @model prompt for kind=model', () => {
    const result = composeRaw({ kind: 'model', model: 'opus', prompt: '/gsd-plan-phase 7' })
    expect(result).toBe('@opus /gsd-plan-phase 7')
  })

  // V-02: shell step — no model prefix
  it('V-02: returns bare prompt for kind=shell', () => {
    const result = composeRaw({ kind: 'shell', model: null, prompt: 'cd /d C:\\tmp\\autopilot' })
    expect(result).toBe('cd /d C:\\tmp\\autopilot')
  })

  // V-03: plain step — no model prefix
  it('V-03: returns bare prompt for kind=plain', () => {
    const result = composeRaw({ kind: 'plain', model: null, prompt: 'review the code' })
    expect(result).toBe('review the code')
  })

  // Extra: trims whitespace from prompt
  it('trims leading/trailing whitespace from prompt', () => {
    expect(composeRaw({ kind: 'model', model: 'sonnet', prompt: '  /gsd-execute-phase 6  ' }))
      .toBe('@sonnet /gsd-execute-phase 6')
    expect(composeRaw({ kind: 'plain', model: null, prompt: '  review  ' }))
      .toBe('review')
  })

  // composeRaw with sonnet model
  it('composes @sonnet prompt correctly', () => {
    const result = composeRaw({ kind: 'model', model: 'sonnet', prompt: '/gsd-execute-phase 6' })
    expect(result).toBe('@sonnet /gsd-execute-phase 6')
  })
})

// ---------------------------------------------------------------------------
// serializeSteps
// ---------------------------------------------------------------------------

describe('serializeSteps', () => {
  const BOM = '﻿'

  // V-04: lossless round-trip
  it('V-04: round-trip preserves all physical lines (comments, blanks, executable)', () => {
    const fixture = '# Phase 4 header\n\n@sonnet /gsd-execute-phase 4\ncd /d C:\\tmp\\autopilot\nplain task here\n'
    const steps = parseSteps(fixture)
    const serialized = serializeSteps(steps)
    expect(serialized.slice(1)).toBe(stripBom(fixture))
  })

  // V-05: BOM is first character
  it('V-05: first character of output is the UTF-8 BOM codepoint', () => {
    const fixture = '# comment\n@opus /do thing\n'
    const steps = parseSteps(fixture)
    const serialized = serializeSteps(steps)
    expect(serialized[0]).toBe(BOM)
    expect(serialized.charCodeAt(0)).toBe(0xFEFF)
  })

  // Idempotent: re-parsing the serialized output yields same raw[] values
  it('idempotent: re-parsing serialized output yields same raw values', () => {
    const fixture = '# header\n\n@sonnet /task\ncd foo\nplain step\n'
    const steps1 = parseSteps(fixture)
    const serialized = serializeSteps(steps1)
    const steps2 = parseSteps(serialized)
    expect(steps2.map(s => s.raw)).toEqual(steps1.map(s => s.raw))
  })

  // Handles BOM-prefixed input without double-BOM
  it('handles BOM-prefixed input without doubling the BOM', () => {
    const bomFixture = BOM + '# comment\n@opus /do thing\n'
    const steps = parseSteps(bomFixture)
    const serialized = serializeSteps(steps)
    // Exactly one BOM at start
    expect(serialized.startsWith(BOM)).toBe(true)
    expect(serialized.indexOf(BOM, 1)).toBe(-1)
  })
})

// ---------------------------------------------------------------------------
// addStep
// ---------------------------------------------------------------------------

describe('addStep', () => {
  const baseSteps = parseSteps('# header\n@sonnet /task one\ncd /d C:\\tmp\n')

  it('appends a new step with correct raw for model kind', () => {
    const result = addStep(baseSteps, { kind: 'model', model: 'opus', prompt: '/gsd-plan-phase 7' })
    const last = result[result.length - 1]
    expect(last.raw).toBe('@opus /gsd-plan-phase 7')
    expect(last.kind).toBe('model')
  })

  it('appends a new step with correct raw for shell kind', () => {
    const result = addStep(baseSteps, { kind: 'shell', model: null, prompt: 'npm test' })
    const last = result[result.length - 1]
    expect(last.raw).toBe('npm test')
    expect(last.kind).toBe('shell')
  })

  it('appends a new step with correct raw for plain kind', () => {
    const result = addStep(baseSteps, { kind: 'plain', model: null, prompt: 'review the code' })
    const last = result[result.length - 1]
    expect(last.raw).toBe('review the code')
    expect(last.kind).toBe('plain')
  })

  it('returns a new array (does not mutate input)', () => {
    const original = [...baseSteps]
    const result = addStep(baseSteps, { kind: 'plain', model: null, prompt: 'new step' })
    expect(result).not.toBe(baseSteps)
    expect(baseSteps).toHaveLength(original.length)
  })

  it('new step has kind matching payload', () => {
    const result = addStep(baseSteps, { kind: 'shell', model: null, prompt: 'bash run.sh' })
    expect(result[result.length - 1].kind).toBe('shell')
  })

  it('new step is appended at the end', () => {
    const result = addStep(baseSteps, { kind: 'plain', model: null, prompt: 'appended' })
    expect(result).toHaveLength(baseSteps.length + 1)
    expect(result[result.length - 1].raw).toBe('appended')
  })

  it('new step lineNo is last lineNo + 1', () => {
    const lastLineNo = baseSteps[baseSteps.length - 1].lineNo
    const result = addStep(baseSteps, { kind: 'plain', model: null, prompt: 'x' })
    expect(result[result.length - 1].lineNo).toBe(lastLineNo + 1)
  })
})

// ---------------------------------------------------------------------------
// deleteStep
// ---------------------------------------------------------------------------

describe('deleteStep', () => {
  // Fixture: # comment (line 1), blank (line 2), @opus step1 (line 3), # between-comment (line 4), @sonnet step2 (line 5), cd step3 (line 6)
  const fixture = '# header\n\n@opus /step-one\n# between comment\n@sonnet /step-two\ncd /d C:\\tmp\n'

  it('V-06: removes correct step, preserves comments and blanks', () => {
    const steps = parseSteps(fixture)
    const step2 = steps.find(s => s.execIndex === 2)!  // @sonnet /step-two
    const result = deleteStep(steps, step2.lineNo)

    expect(result).toHaveLength(steps.length - 1)
    expect(result.find(s => s.lineNo === step2.lineNo)).toBeUndefined()
    // Comment line still present
    expect(result.find(s => s.kind === 'comment' && s.raw === '# between comment')).toBeDefined()
    // Blank line still present
    expect(result.find(s => s.kind === 'blank')).toBeDefined()
    // Step 1 and step 3 raw values unchanged
    expect(result.find(s => s.raw === '@opus /step-one')).toBeDefined()
    expect(result.find(s => s.raw === 'cd /d C:\\tmp')).toBeDefined()
  })

  // V-07: throws for blank/comment lineNo
  it('V-07: throws "not an executable step" when lineNo points to a comment', () => {
    const steps = parseSteps(fixture)
    const commentLine = steps.find(s => s.kind === 'comment')!
    expect(() => deleteStep(steps, commentLine.lineNo))
      .toThrow('not an executable step')
  })

  it('V-07: throws "not an executable step" when lineNo points to a blank', () => {
    const steps = parseSteps(fixture)
    const blankLine = steps.find(s => s.kind === 'blank')!
    expect(() => deleteStep(steps, blankLine.lineNo))
      .toThrow('not an executable step')
  })

  // V-08: throws for unknown lineNo
  it('V-08: throws "not found" for unknown lineNo', () => {
    const steps = parseSteps(fixture)
    expect(() => deleteStep(steps, 9999)).toThrow('not found')
  })

  it('returns a new array (does not mutate input)', () => {
    const steps = parseSteps(fixture)
    const execStep = steps.find(s => s.execIndex !== null)!
    const originalLength = steps.length
    const result = deleteStep(steps, execStep.lineNo)
    expect(result).not.toBe(steps)
    expect(steps).toHaveLength(originalLength)
  })
})

// ---------------------------------------------------------------------------
// reorderStep
// ---------------------------------------------------------------------------

describe('reorderStep', () => {
  // Fixture with executable steps A (line 1), B (line 3), C (line 5) — with blanks between them
  // The blank lines are at lines 2 and 4.
  const fixture = '@opus /step-A\n\n@sonnet /step-B\n\ncd /d step-C\n'

  it('V-09: moves step A to position of step C (forward move)', () => {
    const steps = parseSteps(fixture)
    const stepA = steps.find(s => s.raw === '@opus /step-A')!
    const stepC = steps.find(s => s.raw === 'cd /d step-C')!

    const result = reorderStep(steps, stepA.lineNo, stepC.lineNo)

    // Total length unchanged
    expect(result).toHaveLength(steps.length)
    // No lineNo duplicates (every step present exactly once)
    const lineNos = result.map(s => s.lineNo)
    const uniqueLineNos = new Set(lineNos)
    expect(uniqueLineNos.size).toBe(lineNos.length)
    // A appears at the position where C was
    const cIdx = steps.findIndex(s => s.lineNo === stepC.lineNo)
    expect(result[cIdx].raw).toBe('@opus /step-A')
    // B and C still present
    expect(result.find(s => s.raw === '@sonnet /step-B')).toBeDefined()
    expect(result.find(s => s.raw === 'cd /d step-C')).toBeDefined()
  })

  it('moves step C to position of step A (backward move)', () => {
    const steps = parseSteps(fixture)
    const stepA = steps.find(s => s.raw === '@opus /step-A')!
    const stepC = steps.find(s => s.raw === 'cd /d step-C')!

    const result = reorderStep(steps, stepC.lineNo, stepA.lineNo)

    // Total length unchanged
    expect(result).toHaveLength(steps.length)
    // A appears at the position where C was (C moved to where A was)
    const aIdx = steps.findIndex(s => s.lineNo === stepA.lineNo)
    expect(result[aIdx].raw).toBe('cd /d step-C')
    // A and B still present
    expect(result.find(s => s.raw === '@opus /step-A')).toBeDefined()
    expect(result.find(s => s.raw === '@sonnet /step-B')).toBeDefined()
  })

  // V-10: same-ref no-op when fromLineNo === toLineNo
  it('V-10: returns original array reference for same fromLineNo and toLineNo', () => {
    const steps = parseSteps(fixture)
    const stepB = steps.find(s => s.raw === '@sonnet /step-B')!
    const result = reorderStep(steps, stepB.lineNo, stepB.lineNo)
    expect(result).toBe(steps)
  })

  it('throws when fromLineNo is not executable (blank)', () => {
    const steps = parseSteps(fixture)
    const blankLine = steps.find(s => s.kind === 'blank')!
    const stepC = steps.find(s => s.raw === 'cd /d step-C')!
    expect(() => reorderStep(steps, blankLine.lineNo, stepC.lineNo))
      .toThrow('not executable')
  })

  it('throws when toLineNo is not executable (blank)', () => {
    const steps = parseSteps(fixture)
    const stepA = steps.find(s => s.raw === '@opus /step-A')!
    const blankLine = steps.find(s => s.kind === 'blank')!
    expect(() => reorderStep(steps, stepA.lineNo, blankLine.lineNo))
      .toThrow('not executable')
  })

  it('throws when fromLineNo not found', () => {
    const steps = parseSteps(fixture)
    const stepC = steps.find(s => s.raw === 'cd /d step-C')!
    expect(() => reorderStep(steps, 9999, stepC.lineNo))
      .toThrow('not found')
  })

  it('throws when toLineNo not found', () => {
    const steps = parseSteps(fixture)
    const stepA = steps.find(s => s.raw === '@opus /step-A')!
    expect(() => reorderStep(steps, stepA.lineNo, 9999))
      .toThrow('not found')
  })
})

// ---------------------------------------------------------------------------
// atomicWrite (real fs, temp dir)
// ---------------------------------------------------------------------------

describe('atomicWrite', () => {
  let tmpFile: string | null = null

  afterEach(() => {
    // Clean up temp files after each test
    if (tmpFile) {
      try { unlinkSync(tmpFile) } catch { /* ignore if already gone */ }
      try { unlinkSync(tmpFile + '.tmp') } catch { /* ignore */ }
      tmpFile = null
    }
  })

  // V-11: writes content to target path
  it('V-11: file at targetPath contains the written content after the call', () => {
    tmpFile = join(tmpdir(), `steps-writer-test-${Date.now()}.txt`)
    atomicWrite(tmpFile, 'hello')
    const { readFileSync } = require('node:fs')
    expect(readFileSync(tmpFile, 'utf8')).toBe('hello')
  })

  // V-11: .tmp sibling does not exist after successful call
  it('V-11: .tmp sibling does not exist after successful rename', () => {
    tmpFile = join(tmpdir(), `steps-writer-test-${Date.now()}.txt`)
    atomicWrite(tmpFile, 'hello world')
    expect(existsSync(tmpFile + '.tmp')).toBe(false)
  })

  // Writes BOM-prefixed content faithfully
  it('writes BOM-prefixed content faithfully', () => {
    tmpFile = join(tmpdir(), `steps-writer-test-${Date.now()}.txt`)
    const content = '﻿# comment\n@sonnet /task\n'
    atomicWrite(tmpFile, content)
    const { readFileSync } = require('node:fs')
    const read = readFileSync(tmpFile, 'utf8')
    expect(read).toBe(content)
    expect(read.charCodeAt(0)).toBe(0xFEFF)
  })

  // Full round-trip through serialize + atomicWrite + parseSteps
  it('full round-trip: serialize → atomicWrite → parseSteps preserves raw values', () => {
    tmpFile = join(tmpdir(), `steps-writer-test-${Date.now()}.txt`)
    const fixture = '# header\n@opus /step-one\ncd /d C:\\tmp\n'
    const steps = parseSteps(fixture)
    const content = serializeSteps(steps)
    atomicWrite(tmpFile, content)
    const { readFileSync } = require('node:fs')
    const readBack = readFileSync(tmpFile, 'utf8')
    const reparsed = parseSteps(readBack)
    expect(reparsed.map(s => s.raw)).toEqual(steps.map(s => s.raw))
  })
})
