// src/shared/steps-parser.test.ts
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { parseSteps } from './steps-parser'

const REAL_FILE = 'C:\\tmp\\autopilot\\steps.txt'

describe('parseSteps — blank and comment lines', () => {
  it('blank lines have kind blank, null execIndex', () => {
    const steps = parseSteps('hello\n\nworld\n')
    expect(steps[1].kind).toBe('blank')
    expect(steps[1].execIndex).toBeNull()
  })

  it('comment lines have kind comment, null execIndex', () => {
    const steps = parseSteps('# header\nstep one\n')
    expect(steps[0].kind).toBe('comment')
    expect(steps[0].execIndex).toBeNull()
  })

  it('indented comment lines are still comments', () => {
    const steps = parseSteps('  # indented comment\n')
    expect(steps[0].kind).toBe('comment')
    expect(steps[0].execIndex).toBeNull()
  })
})

describe('parseSteps — execIndex assignment', () => {
  it('assigns execIndex only to executable lines, skipping blank and comment', () => {
    const text = '# comment\n\n@sonnet /do thing\ncd /d foo\nplain task\n'
    const steps = parseSteps(text)
    expect(steps[0].execIndex).toBeNull()  // comment
    expect(steps[1].execIndex).toBeNull()  // blank
    expect(steps[2].execIndex).toBe(1)     // @sonnet line
    expect(steps[3].execIndex).toBe(2)     // cd line
    expect(steps[4].execIndex).toBe(3)     // plain
  })

  it('assigns 1-based lineNo to every line', () => {
    const steps = parseSteps('a\nb\nc\n')
    expect(steps[0].lineNo).toBe(1)
    expect(steps[1].lineNo).toBe(2)
    expect(steps[2].lineNo).toBe(3)
  })
})

describe('parseSteps — classification', () => {
  it('classifies @opus model lines', () => {
    const steps = parseSteps('@opus /gsd-plan-phase 4\n')
    expect(steps[0].kind).toBe('model')
    expect(steps[0].model).toBe('opus')
    expect(steps[0].display).toBe('/gsd-plan-phase 4')
    expect(steps[0].execIndex).toBe(1)
  })

  it('classifies @sonnet and @haiku model lines', () => {
    const steps = parseSteps('@sonnet /gsd-execute-phase 1\n@haiku /foo\n')
    expect(steps[0].model).toBe('sonnet')
    expect(steps[1].model).toBe('haiku')
  })

  it('classifies cd shell lines', () => {
    const steps = parseSteps('cd /d D:\\foo && npx tsc\n')
    expect(steps[0].kind).toBe('shell')
    expect(steps[0].model).toBeNull()
    expect(steps[0].display).toBe('cd /d D:\\foo && npx tsc')
  })

  it('classifies npm, bash, sh shell lines', () => {
    const text = 'npm install\nbash script.sh\nsh run.sh\n'
    const steps = parseSteps(text)
    for (const s of steps) expect(s.kind).toBe('shell')
  })

  it('classifies plain task lines', () => {
    const steps = parseSteps('plain task here\n')
    expect(steps[0].kind).toBe('plain')
    expect(steps[0].model).toBeNull()
    expect(steps[0].display).toBe('plain task here')
  })

  it('seeds all executable steps with status pending', () => {
    const steps = parseSteps('# comment\n@sonnet /task\ncd foo\n')
    expect(steps[1].status).toBe('pending')
    expect(steps[2].status).toBe('pending')
  })
})

describe('parseSteps — lossless preservation', () => {
  it('preserves raw line text verbatim', () => {
    const text = '# header\n@sonnet /task\ncd foo\n'
    const steps = parseSteps(text)
    expect(steps[0].raw).toBe('# header')
    expect(steps[1].raw).toBe('@sonnet /task')
    expect(steps[2].raw).toBe('cd foo')
  })

  it('lossless round-trip: raw.join(newline) + newline === BOM-stripped input', () => {
    const original = '# header\n\n@sonnet /task\ncd foo\n'
    const steps = parseSteps(original)
    const roundTrip = steps.map((s) => s.raw).join('\n') + '\n'
    expect(roundTrip).toBe(original)
  })
})

describe('parseSteps — BOM handling', () => {
  it('strips BOM so first comment line is not counted as executable', () => {
    const bomText = '﻿# header\n@sonnet /task\n'
    const steps = parseSteps(bomText)
    expect(steps[0].kind).toBe('comment')
    expect(steps[0].execIndex).toBeNull()
    expect(steps[1].execIndex).toBe(1)
  })

  it('BOM-prefixed file has correct total executable count', () => {
    const bomText = '﻿# c1\n# c2\n@sonnet /t1\n@opus /t2\n'
    const steps = parseSteps(bomText)
    const execs = steps.filter((s) => s.execIndex !== null)
    expect(execs).toHaveLength(2)
  })
})

describe('parseSteps — CRLF tolerance', () => {
  it('tolerates CRLF line endings', () => {
    const text = '# comment\r\n@sonnet /task\r\ncd foo\r\n'
    const steps = parseSteps(text)
    expect(steps).toHaveLength(3)
    expect(steps[0].raw).toBe('# comment')
    expect(steps[1].raw).toBe('@sonnet /task')
    expect(steps[2].kind).toBe('shell')
  })
})

describe('parseSteps — trailing newline', () => {
  it('no phantom blank line when file ends with newline', () => {
    const text = '@sonnet /task\n'
    const steps = parseSteps(text)
    expect(steps).toHaveLength(1)
    expect(steps[0].raw).toBe('@sonnet /task')
  })

  it('handles file with no trailing newline', () => {
    const text = '@sonnet /task'
    const steps = parseSteps(text)
    expect(steps).toHaveLength(1)
    expect(steps[0].raw).toBe('@sonnet /task')
  })
})

describe('parseSteps — real file fixture', () => {
  it('parses real steps.txt: exactly 27 executable lines', () => {
    const text = readFileSync(REAL_FILE, 'utf8')
    const steps = parseSteps(text)
    const execs = steps.filter((s) => s.execIndex !== null)
    expect(execs).toHaveLength(27)
  })

  it('exec step 1 is @sonnet /gsd-execute-phase 1 at physical line 56', () => {
    const text = readFileSync(REAL_FILE, 'utf8')
    const steps = parseSteps(text)
    const exec1 = steps.find((s) => s.execIndex === 1)!
    expect(exec1.lineNo).toBe(56)
    expect(exec1.kind).toBe('model')
    expect(exec1.model).toBe('sonnet')
    expect(exec1.display).toBe('/gsd-execute-phase 1')
  })

  it('exec step 8 is @opus /gsd-plan-phase 4 at physical line 79', () => {
    const text = readFileSync(REAL_FILE, 'utf8')
    const steps = parseSteps(text)
    const exec8 = steps.find((s) => s.execIndex === 8)!
    expect(exec8.lineNo).toBe(79)
    expect(exec8.kind).toBe('model')
    expect(exec8.model).toBe('opus')
    expect(exec8.display).toBe('/gsd-plan-phase 4')
  })

  it('exec step 9 is @sonnet /gsd-execute-phase 4 at physical line 81', () => {
    const text = readFileSync(REAL_FILE, 'utf8')
    const steps = parseSteps(text)
    const exec9 = steps.find((s) => s.execIndex === 9)!
    expect(exec9.lineNo).toBe(81)
    expect(exec9.kind).toBe('model')
    expect(exec9.model).toBe('sonnet')
    expect(exec9.display).toBe('/gsd-execute-phase 4')
  })

  it('exec step 4 is a shell line (starts with cd)', () => {
    const text = readFileSync(REAL_FILE, 'utf8')
    const steps = parseSteps(text)
    const exec4 = steps.find((s) => s.execIndex === 4)!
    expect(exec4.kind).toBe('shell')
    expect(exec4.display).toMatch(/^cd /)
  })

  it('real file lossless round-trip (BOM-stripped)', () => {
    const text = readFileSync(REAL_FILE, 'utf8')
    const bom = '﻿'
    const stripped = text.startsWith(bom) ? text.slice(1) : text
    const steps = parseSteps(text)
    const roundTrip = steps.map((s) => s.raw).join('\n') + '\n'
    expect(roundTrip).toBe(stripped)
  })
})
