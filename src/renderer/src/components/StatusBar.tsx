// src/renderer/src/components/StatusBar.tsx
import { useState, useEffect } from 'react'
import type { PipelineState, PipelineStatus } from '../../../shared/ipc'
import './StatusBar.css'

const STATUS_GLYPHS: Record<PipelineStatus, string> = {
  idle: '○',
  running: '●',
  waiting: '●',
  stopping: '◌',
  paused: '⏸',
  done: '✓',
  error: '✕',
}

const STATUS_LABELS: Record<PipelineStatus, string> = {
  idle: 'IDLE',
  running: 'RUNNING',
  waiting: 'WAITING',
  stopping: 'STOPPING…',
  paused: 'PAUSED',
  done: 'DONE',
  error: 'ERROR',
}

const INITIAL_STATE: PipelineState = {
  status: 'idle',
  current: null,
  total: null,
  task: null,
  model: null,
  resumeAt: null,
  attempt: null,
  exitCode: null,
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function fmtCountdown(ms: number): string {
  const totalSec = Math.floor(Math.max(0, ms) / 1000)
  return `${pad2(Math.floor(totalSec / 60))}:${pad2(totalSec % 60)}`
}

function fmtTime(epochMs: number): string {
  const d = new Date(epochMs)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export default function StatusBar(): React.JSX.Element {
  const [state, setState] = useState<PipelineState>(INITIAL_STATE)
  const [remainingMs, setRemainingMs] = useState(0)

  // Pull current state on mount, then subscribe to deltas
  useEffect(() => {
    window.api.getPipelineState().then(setState).catch(() => {})
    const unsub = window.api.onPipelineState(setState)
    return unsub
  }, [])

  // Drift-free countdown — interval keyed on waiting status + resumeAt
  useEffect(() => {
    if (state.status !== 'waiting' || state.resumeAt == null) {
      setRemainingMs(0)
      return
    }
    const target = state.resumeAt
    const tick = (): void => setRemainingMs(Math.max(0, target - Date.now()))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [state.status, state.resumeAt])

  const { status, current, total, task, model, resumeAt, exitCode } = state
  const pct =
    current != null && total != null && total > 0
      ? Math.round(Math.min(1, current / total) * 100)
      : null

  const taskText =
    task ??
    (status === 'error' && exitCode != null ? `(exit ${exitCode})` : '—')

  return (
    <div className="sb-root" role="region" aria-label="Pipeline status">
      <div className="sb-row1" role="status" aria-live="polite" aria-atomic="true">
        <span className={`sb-pill sb-pill--${status}`}>
          <span
            className={`sb-dot${status === 'running' ? ' sb-dot--pulse' : ''}`}
            aria-hidden="true"
          >
            {STATUS_GLYPHS[status]}
            {status === 'waiting' ? ' ⏳' : ''}
          </span>
          {STATUS_LABELS[status]}
        </span>

        <span
          className="sb-step"
          aria-label={`Step ${current ?? '—'} of ${total ?? '—'}`}
        >
          {current != null && total != null ? `${current}/${total}` : '—/—'}
        </span>

        {status === 'waiting' && resumeAt != null ? (
          <span
            className="sb-countdown"
            aria-label={`Rate limit: resuming at ${fmtTime(resumeAt)}`}
          >
            <span aria-hidden="true">{fmtCountdown(remainingMs)}</span>
            <span className="sb-dim"> resume ~{fmtTime(resumeAt)}</span>
          </span>
        ) : (
          <span className="sb-countdown sb-dim" aria-hidden="true">
            —
          </span>
        )}

        {model != null && (
          <span className="sb-model-chip" aria-label={`Model: ${model}`}>
            {model}
          </span>
        )}

        <span
          className="sb-task"
          title={task ?? undefined}
          aria-label={taskText}
        >
          {taskText}
        </span>
      </div>

      <div
        className="sb-row2"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total ?? undefined}
        aria-valuenow={current ?? undefined}
        aria-valuetext={
          current != null && total != null ? `step ${current} of ${total}` : undefined
        }
      >
        <div className="sb-track">
          <div className="sb-fill" style={{ width: pct != null ? `${pct}%` : '0%' }} />
        </div>
        <span className="sb-pct sb-dim">{pct != null ? `${pct}%` : '—'}</span>
      </div>
    </div>
  )
}
