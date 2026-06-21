// src/main/process-manager.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'events'

vi.mock('child_process', () => ({
  spawn: vi.fn(),
  exec: vi.fn(),
}))

// Import AFTER vi.mock — Vitest hoists vi.mock above imports automatically
import { spawn, exec } from 'child_process'
import { buildArgs, ProcessManager, StreamDecoder } from './process-manager'

const mockSpawn = vi.mocked(spawn)
const mockExec = vi.mocked(exec)

function makeFakeChild(pid: number) {
  const stdout = new EventEmitter()
  const stderr = new EventEmitter()
  return {
    pid,
    stdout,
    stderr,
    on: vi.fn(),
  }
}

beforeEach(() => {
  mockSpawn.mockReset()
  mockExec.mockReset()
})

// ---------------------------------------------------------------------------
// buildArgs
// ---------------------------------------------------------------------------
describe('buildArgs', () => {
  it('produces the base argv without optional flags', () => {
    const args = buildArgs({})
    expect(args).toEqual([
      '-NoProfile',
      '-NoLogo',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      'C:\\tmp\\autopilot\\run.ps1',
    ])
  })

  it('appends -DryRun when dryRun is true', () => {
    expect(buildArgs({ dryRun: true })).toContain('-DryRun')
  })

  it('appends -StartAt and its value as separate argv items', () => {
    const args = buildArgs({ startAt: 3 })
    const idx = args.indexOf('-StartAt')
    expect(idx).toBeGreaterThan(-1)
    expect(args[idx + 1]).toBe('3')
  })

  it('appends -WorkDir and its value as separate argv items', () => {
    const args = buildArgs({ workDir: 'C:\\proj' })
    const idx = args.indexOf('-WorkDir')
    expect(idx).toBeGreaterThan(-1)
    expect(args[idx + 1]).toBe('C:\\proj')
  })

  it('appends -GitCommit when gitCommit is true', () => {
    expect(buildArgs({ gitCommit: true })).toContain('-GitCommit')
  })

  it('passes no shell metacharacters via flag values', () => {
    const args = buildArgs({ workDir: 'C:\\proj', startAt: 3, dryRun: true })
    // No flag value contains pipe, ampersand, or semicolon
    for (const a of args) {
      expect(a).not.toMatch(/[|&;]/)
    }
  })
})

// ---------------------------------------------------------------------------
// StreamDecoder
// ---------------------------------------------------------------------------
describe('StreamDecoder', () => {
  it('reassembles a 3-byte UTF-8 char split across two Buffer chunks', () => {
    const sd = new StreamDecoder()
    const euroBytes = Buffer.from('€', 'utf8') // 0xE2 0x82 0xAC — 3 bytes
    expect(euroBytes.length).toBe(3)

    const r1 = sd.process(euroBytes.subarray(0, 1)) // only 0xE2
    expect(r1.raw).toBe('') // incomplete multibyte — decoder holds it

    const r2 = sd.process(euroBytes.subarray(1)) // 0x82 0xAC
    expect(r2.raw).toBe('€')
  })

  it('returns lines via process()', () => {
    const sd = new StreamDecoder()
    const { lines } = sd.process(Buffer.from('hello\nworld\n', 'utf8'))
    expect(lines).toEqual(['hello', 'world'])
  })

  it('flush() returns the remaining carry', () => {
    const sd = new StreamDecoder()
    sd.process(Buffer.from('no newline', 'utf8'))
    expect(sd.flush()).toBe('no newline')
  })

  it('flush() returns null when carry is empty', () => {
    const sd = new StreamDecoder()
    sd.process(Buffer.from('line\n', 'utf8'))
    expect(sd.flush()).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// ProcessManager.stop
// ---------------------------------------------------------------------------
describe('ProcessManager.stop', () => {
  it('resolves ok immediately when no process is running', async () => {
    const pm = new ProcessManager(() => {})
    expect(await pm.stop()).toEqual({ ok: true })
  })

  it('calls taskkill /PID <pid> /T /F after start()', async () => {
    const fakeChild = makeFakeChild(4242)
    mockSpawn.mockReturnValue(fakeChild as any)
    mockExec.mockImplementation((_cmd: any, cb: any) => { cb(null); return {} as any })

    const pm = new ProcessManager(() => {})
    pm.start({})

    await pm.stop()
    expect(mockExec).toHaveBeenCalledWith(
      expect.stringContaining('taskkill /PID 4242 /T /F'),
      expect.any(Function),
    )
  })

  it('resolves ok when taskkill reports "not found" (process already gone)', async () => {
    const fakeChild = makeFakeChild(4242)
    mockSpawn.mockReturnValue(fakeChild as any)
    mockExec.mockImplementation((_cmd: any, cb: any) => {
      cb(new Error('ERROR: The process "4242" not found.'))
      return {} as any
    })

    const pm = new ProcessManager(() => {})
    pm.start({})

    const result = await pm.stop()
    expect(result).toEqual({ ok: true })
  })

  it('resolves ok on exit code 128 error (race-safe)', async () => {
    const fakeChild = makeFakeChild(9999)
    mockSpawn.mockReturnValue(fakeChild as any)
    mockExec.mockImplementation((_cmd: any, cb: any) => {
      const err = Object.assign(new Error('Command failed with exit code 128'), { code: 128 })
      cb(err)
      return {} as any
    })

    const pm = new ProcessManager(() => {})
    pm.start({})

    const result = await pm.stop()
    expect(result).toEqual({ ok: true })
  })

  it('resolves { ok: false } on a real exec error', async () => {
    const fakeChild = makeFakeChild(1234)
    mockSpawn.mockReturnValue(fakeChild as any)
    mockExec.mockImplementation((_cmd: any, cb: any) => {
      cb(new Error('Access denied'))
      return {} as any
    })

    const pm = new ProcessManager(() => {})
    pm.start({})

    const result = await pm.stop()
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Access denied')
  })
})

// ---------------------------------------------------------------------------
// ProcessManager.start — send callback
// ---------------------------------------------------------------------------
describe('ProcessManager.start', () => {
  it('emits pipeline:stdout and pipeline:line for each data chunk', () => {
    const calls: Array<{ channel: string; payload: unknown }> = []
    const pm = new ProcessManager((channel, payload) => calls.push({ channel, payload }))

    const fakeChild = makeFakeChild(7777)
    mockSpawn.mockReturnValue(fakeChild as any)

    pm.start({})

    fakeChild.stdout.emit('data', Buffer.from('hello\nworld\n', 'utf8'))

    const stdoutEmits = calls.filter((c) => c.channel === 'pipeline:stdout')
    const lineEmits = calls.filter((c) => c.channel === 'pipeline:line')

    expect(stdoutEmits.length).toBeGreaterThan(0)
    expect(lineEmits.map((c) => (c.payload as any).line)).toEqual(['hello', 'world'])
  })

  it('returns { ok: false } when already running', () => {
    const fakeChild = makeFakeChild(111)
    mockSpawn.mockReturnValue(fakeChild as any)
    const pm = new ProcessManager(() => {})
    pm.start({})
    const second = pm.start({})
    expect(second.ok).toBe(false)
  })
})
