// src/renderer/src/components/QueuePanel.tsx
import { useState, useEffect } from 'react'
import type { QueueState, QueueStep, QueueStepStatus } from '../../../shared/ipc'
import AddStepForm from './AddStepForm'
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
  canEdit,
  dragOverLineNo,
  onRestartFrom,
  onDelete,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnter,
  onDragLeave,
}: {
  step: QueueStep
  canEdit: boolean
  dragOverLineNo: number | null
  onRestartFrom?: (n: number) => void
  onDelete: (lineNo: number) => void
  onDragStart: (e: React.DragEvent, lineNo: number) => void
  onDragOver: (e: React.DragEvent) => void
  onDrop: (e: React.DragEvent, toLineNo: number) => void
  onDragEnter: (lineNo: number) => void
  onDragLeave: () => void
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
  const isDragOver = dragOverLineNo === step.lineNo
  return (
    <div
      className={`qp-row qp-row--exec qp-row--${status}${isDragOver ? ' qp-row--drag-over' : ''}`}
      aria-label={`Step ${step.execIndex}: ${step.display} — ${status}`}
      draggable={canEdit}
      onDragStart={canEdit ? (e) => onDragStart(e, step.lineNo) : undefined}
      onDragOver={canEdit ? onDragOver : undefined}
      onDrop={canEdit ? (e) => onDrop(e, step.lineNo) : undefined}
      onDragEnter={canEdit ? () => onDragEnter(step.lineNo) : undefined}
      onDragLeave={canEdit ? onDragLeave : undefined}
    >
      <span
        className={`qp-drag-handle${canEdit ? '' : ' qp-drag-handle--disabled'}`}
        aria-hidden="true"
        title={canEdit ? 'Drag to reorder' : 'Stop pipeline to reorder'}
      >
        &#x2BFF;
      </span>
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
      <button
        className="qp-delete"
        aria-label={`Delete step ${step.execIndex}`}
        disabled={!canEdit}
        onClick={() => onDelete(step.lineNo)}
      >
        &#x2715;
      </button>
    </div>
  )
}

export default function QueuePanel({
  canEdit = true,
  onRestartFrom,
}: {
  canEdit?: boolean
  onRestartFrom?: (n: number) => void
} = {}): React.JSX.Element {
  const [state, setState] = useState<QueueState>(INITIAL_STATE)
  const [dragOverLineNo, setDragOverLineNo] = useState<number | null>(null)
  const [mutationError, setMutationError] = useState<string | null>(null)

  useEffect(() => {
    window.api.getQueue().then(setState).catch(() => {})
    const unsub = window.api.onQueue(setState)
    return unsub
  }, [])

  // Auto-dismiss mutation error after 4 seconds
  useEffect(() => {
    if (!mutationError) return
    const id = setTimeout(() => setMutationError(null), 4000)
    return () => clearTimeout(id)
  }, [mutationError])

  function handleDragStart(e: React.DragEvent, lineNo: number): void {
    e.dataTransfer.setData('text/plain', String(lineNo))
    e.dataTransfer.effectAllowed = 'move'
  }

  function handleDragOver(e: React.DragEvent): void {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
  }

  async function handleDrop(e: React.DragEvent, toLineNo: number): Promise<void> {
    e.preventDefault()
    setDragOverLineNo(null)
    const fromLineNo = Number(e.dataTransfer.getData('text/plain'))
    if (fromLineNo === toLineNo) return
    const result = await window.api.queueReorder({ fromLineNo, toLineNo })
    if (!result.ok) setMutationError(result.error ?? 'Reorder failed')
  }

  async function handleDelete(lineNo: number): Promise<void> {
    const result = await window.api.queueDelete({ lineNo })
    if (!result.ok) setMutationError(result.error ?? 'Delete failed')
  }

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
      {mutationError && (
        <div className="qp-panel-error" role="alert">
          {'⚠'} {mutationError}
        </div>
      )}
      <div className="qp-list" role="list">
        {steps.length === 0 ? (
          <div className="qp-empty">No steps loaded</div>
        ) : (
          steps.map((s) => (
            <StepRow
              key={s.lineNo}
              step={s}
              canEdit={canEdit}
              dragOverLineNo={dragOverLineNo}
              onRestartFrom={onRestartFrom}
              onDelete={handleDelete}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              onDragEnter={setDragOverLineNo}
              onDragLeave={() => setDragOverLineNo(null)}
            />
          ))
        )}
      </div>
      <AddStepForm canEdit={canEdit} />
    </section>
  )
}
