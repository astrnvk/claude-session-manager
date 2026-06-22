// src/main/history-store.ts
// Pure history-store logic: list past runs, read step logs, archive prior run's logs/.
// No Electron imports — safe to use in unit tests without Electron context.
import {
  existsSync,
  readdirSync,
  statSync,
  readFileSync,
  renameSync,
  mkdirSync,
  openSync,
  readSync,
  closeSync,
} from 'node:fs'
import { join } from 'node:path'
import { readJsonOrNull, atomicWriteJson } from './persistence'
import type {
  HistoryRun,
  HistoryReadStepLogResult,
} from '../shared/ipc'

const MAX_LOG_SIZE = 5 * 1024 * 1024  // 5 MB
const RUN_ID_RE = /^[A-Za-z0-9\-_T:]+$/

export interface HistoryMeta {
  runId:     string
  startedAt: string
  endedAt:   string | null
  exitCode:  number | null
  pid:       number
  startAt:   number | null
  workDir:   string | null
}

/**
 * Generates a filesystem-safe run-id from a startedAt ISO string and pid.
 * Colons in ISO are replaced with `-` for Windows filename safety.
 */
export function makeRunId(startedAtISO: string, pid: number): string {
  return `${startedAtISO.replace(/:/g, '-')}_${pid}`
}

/**
 * Lists past runs from <historyDir>/<runId>/meta.json files,
 * sorted by startedAt DESC. Skips dirs without a valid meta.json.
 */
export function listRuns(historyDir: string): HistoryRun[] {
  if (!existsSync(historyDir)) return []
  const out: HistoryRun[] = []
  for (const entry of readdirSync(historyDir)) {
    const dir = join(historyDir, entry)
    let isDir = false
    try { isDir = statSync(dir).isDirectory() } catch { continue }
    if (!isDir) continue
    const meta = readJsonOrNull<HistoryMeta>(join(dir, 'meta.json'))
    if (!meta) continue
    let stepCount = 0
    const logsDir = join(dir, 'logs')
    if (existsSync(logsDir)) {
      try {
        stepCount = readdirSync(logsDir).filter((f) => /^step\d+\.log$/i.test(f)).length
      } catch { /* ignore */ }
    }
    out.push({
      runId:     meta.runId,
      startedAt: meta.startedAt,
      endedAt:   meta.endedAt,
      exitCode:  meta.exitCode,
      stepCount,
    })
  }
  // sort by startedAt DESC (most recent first)
  out.sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))
  return out
}

/**
 * Reads a step log file. Validates runId and stepNo before joining.
 * If file > 5MB, returns the tail (last 5MB) with truncated:true.
 */
export function readStepLog(
  historyDir: string,
  runId: string,
  stepNo: number,
): HistoryReadStepLogResult {
  if (!RUN_ID_RE.test(runId)) {
    return { ok: false, error: 'invalid runId' }
  }
  if (!Number.isInteger(stepNo) || stepNo < 1) {
    return { ok: false, error: 'invalid stepNo' }
  }
  const padded = String(stepNo).padStart(2, '0')
  const filePath = join(historyDir, runId, 'logs', `step${padded}.log`)
  if (!existsSync(filePath)) {
    return { ok: false, error: 'log file not found' }
  }
  try {
    const size = statSync(filePath).size
    if (size <= MAX_LOG_SIZE) {
      return { ok: true, content: readFileSync(filePath, 'utf8') }
    }
    // Read only the last MAX_LOG_SIZE bytes (tail)
    const buf = Buffer.alloc(MAX_LOG_SIZE)
    const fd = openSync(filePath, 'r')
    try {
      readSync(fd, buf, 0, MAX_LOG_SIZE, size - MAX_LOG_SIZE)
    } finally {
      closeSync(fd)
    }
    return { ok: true, content: buf.toString('utf8'), truncated: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

/**
 * Moves <srcLogsDir> into <historyDir>/<runId>/logs/.
 * Writes initial meta.json with endedAt:null.
 * If srcLogsDir does not exist, still creates the run dir and writes meta.json
 * (returns archived:false but ok:true).
 */
export function archiveLogs(
  srcLogsDir: string,
  historyDir: string,
  runId: string,
  startedAtISO: string,
  pid: number,
  startAt: number | null,
  workDir: string | null,
): { ok: boolean; archived: boolean; error?: string } {
  if (!RUN_ID_RE.test(runId)) return { ok: false, archived: false, error: 'invalid runId' }
  try {
    if (!existsSync(historyDir)) mkdirSync(historyDir, { recursive: true })
    const runDir = join(historyDir, runId)
    mkdirSync(runDir, { recursive: true })
    let archived = false
    if (existsSync(srcLogsDir)) {
      try {
        renameSync(srcLogsDir, join(runDir, 'logs'))
        archived = true
      } catch (e) {
        // rename failed (cross-device? file locked?) — log but don't fail the spawn
        return { ok: false, archived: false, error: String(e) }
      }
    }
    const meta: HistoryMeta = {
      runId,
      startedAt: startedAtISO,
      endedAt:   null,
      exitCode:  null,
      pid,
      startAt,
      workDir,
    }
    atomicWriteJson(join(runDir, 'meta.json'), meta)
    return { ok: true, archived }
  } catch (e) {
    return { ok: false, archived: false, error: String(e) }
  }
}

/**
 * Updates an existing run's meta.json with endedAt + exitCode.
 * No-op if the run dir / meta.json is missing.
 */
export function finalizeRun(
  historyDir: string,
  runId: string,
  endedAtISO: string,
  exitCode: number | null,
): void {
  if (!RUN_ID_RE.test(runId)) return
  const metaPath = join(historyDir, runId, 'meta.json')
  const meta = readJsonOrNull<HistoryMeta>(metaPath)
  if (!meta) return
  meta.endedAt = endedAtISO
  meta.exitCode = exitCode
  atomicWriteJson(metaPath, meta)
}
