// src/renderer/src/components/QueuePanel.tsx
import { useState, useEffect } from 'react'
import type { QueueState, QueueStep, QueueStepStatus } from '../../../shared/ipc'
import './QueuePanel.css'

const INITIAL_STATE: QueueState = { steps: [], total: null, startAt: null }

const STATUS_GLYPH: Record<QueueStepStatus, string> = {
  pending:  '·',
  running:  '▶',
  done:     '✓',
  error:    '✕',
  skipped:  '–',
}

function StepRow({
  step,
  onRestartFrom,
}: {
  step: QueueStep
  onRestartFrom?: (n: number) => void
}): React.JSX.Element {
  const isExec = step.execIndex != null
  if (!isExec) {
    return (
      <div className={`qp-row qp-row--${step.kind}`}>
        <span className="qp-raw">{step.raw || ' '}</span>
      </div>
    )
  }

  const status = step.status
  return (
    <div
      className={`qp-row qp-row--exec qp-row--${status}`}
      aria-label={`Step ${step.execIndex}: ${step.display} — ${status}`}
    >
      <span className="qp-idx" aria-hidden="true">{step.execIndex}</span>
      <span className={`qp-glyph qp-glyph--${status}`} aria-hidden="true">
        {STATUS_GLYPH[status]}
      </span>
      {step.model != null && (
        <span className={`qp-model qp-model--${step.model}`} aria-hidden="true">
          @{step.model}
        </span>
      )}
      <span className="qp-display">{step.display}</span>
      {onRestartFrom != null && step.execIndex != null && (
        <button
          className="qp-restart"
          onClick={() => onRestartFrom(step.execIndex!)}
          aria-label={`Restart from step ${step.execIndex}`}
          title="Restart from this step"
        >
          ↻
        </button>
      )}
    </div>
  )
}

export default function QueuePanel({
  onRestartFrom,
}: {
  onRestartFrom?: (n: number) => void
} = {}): React.JSX.Element {
  const [state, setState] = useState<QueueState>(INITIAL_STATE)

  useEffect(() => {
    window.api.getQueue().then(setState).catch(() => {})
    const unsub = window.api.onQueue(setState)
    return unsub
  }, [])

  const { steps, total } = state

  return (
    <section className="qp-root" aria-label="Step queue">
      <header className="qp-header">
        <span className="qp-title">Queue</span>
        {total != null && (
          <span className="qp-count" aria-label={`${total} executable steps`}>
            {total} steps
          </span>
        )}
      </header>
      <div className="qp-list" role="list">
        {steps.length === 0 ? (
          <div className="qp-empty">No steps loaded</div>
        ) : (
          steps.map((s) => (
            <StepRow key={s.lineNo} step={s} onRestartFrom={onRestartFrom} />
          ))
        )}
      </div>
    </section>
  )
}
