// src/main/orphan-detect.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('node:child_process', () => ({
  exec: vi.fn(),
}))

// Import AFTER vi.mock — Vitest hoists vi.mock above imports automatically
import { exec } from 'node:child_process'
import { isPidAlive, killTree } from './orphan-detect'

const mockExec = vi.mocked(exec)

// Helper to resolve exec with (null, stdout)
function resolveExec(stdout: string) {
  mockExec.mockImplementation((_cmd: unknown, cb: unknown) => {
    (cb as (err: null, stdout: string) => void)(null, stdout)
    return undefined as never
  })
}

// Helper to resolve exec with (error, '')
function rejectExec(message: string) {
  mockExec.mockImplementation((_cmd: unknown, cb: unknown) => {
    (cb as (err: Error, stdout: string) => void)(new Error(message), '')
    return undefined as never
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

// ---------------------------------------------------------------------------
// isPidAlive
// ---------------------------------------------------------------------------

describe('isPidAlive', () => {
  it('T1: calls exec with the correct tasklist command for a given pid', async () => {
    resolveExec('"powershell.exe","1234","Console","1","10,000 K"')

    await isPidAlive(1234)

    expect(mockExec).toHaveBeenCalledWith(
      'tasklist /FI "PID eq 1234" /FO CSV /NH',
      expect.any(Function),
    )
  })

  it('T2: resolves true when stdout contains powershell.exe', async () => {
    resolveExec('"powershell.exe","1234","Console","1","10,000 K"')

    expect(await isPidAlive(1234)).toBe(true)
  })

  it('T3: resolves false when stdout contains "No tasks are running"', async () => {
    resolveExec('INFO: No tasks are running which match the specified criteria.')

    expect(await isPidAlive(1234)).toBe(false)
  })

  it('T4: resolves false when stdout shows a non-powershell process (pid reuse guard)', async () => {
    // Same pid reused by chrome.exe — must not return true
    resolveExec('"chrome.exe","1234","Console","1","55,000 K"')

    expect(await isPidAlive(1234)).toBe(false)
  })

  it('T5: resolves false when exec returns an error', async () => {
    rejectExec('ENOENT')

    expect(await isPidAlive(1234)).toBe(false)
  })

  it('T6: resolves false for invalid pids without calling exec', async () => {
    expect(await isPidAlive(0)).toBe(false)
    expect(await isPidAlive(-1)).toBe(false)
    expect(await isPidAlive(1.5)).toBe(false)
    expect(await isPidAlive(NaN)).toBe(false)

    expect(mockExec).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// killTree
// ---------------------------------------------------------------------------

describe('killTree', () => {
  it('T7: calls exec with the correct taskkill command for a given pid', async () => {
    resolveExec('')

    await killTree(1234)

    expect(mockExec).toHaveBeenCalledWith(
      'taskkill /PID 1234 /T /F',
      expect.any(Function),
    )
  })

  it('T8: resolves { ok: true } on success', async () => {
    resolveExec('')

    expect(await killTree(1234)).toEqual({ ok: true })
  })

  it('T9: resolves { ok: true } when exec error message contains "not found" (process already gone)', async () => {
    rejectExec('ERROR: The process "1234" not found.')

    expect(await killTree(1234)).toEqual({ ok: true })
  })

  it('T10: resolves { ok: true } when exec error message contains "128" (taskkill exit 128)', async () => {
    rejectExec('Command failed: taskkill /PID 1234 /T /F (exit code 128)')

    expect(await killTree(1234)).toEqual({ ok: true })
  })

  it('T11: resolves { ok: false, error } on other failures', async () => {
    rejectExec('Access denied.')

    const result = await killTree(1234)

    expect(result.ok).toBe(false)
    expect(result.error).toContain('Access denied')
  })

  it('T12: resolves { ok: false, error: "invalid pid" } for invalid pids without calling exec', async () => {
    const results = await Promise.all([
      killTree(0),
      killTree(-1),
      killTree(1.5),
      killTree(NaN),
    ])

    for (const r of results) {
      expect(r).toEqual({ ok: false, error: 'invalid pid' })
    }
    expect(mockExec).not.toHaveBeenCalled()
  })
})
