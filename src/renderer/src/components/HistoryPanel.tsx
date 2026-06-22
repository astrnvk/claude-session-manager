import { useState, useEffect, useCallback } from 'react'
import type { HistoryRun, HistoryReadStepLogResult } from '../../../shared/ipc'
import './HistoryPanel.css'

function fmtRelative(iso: string): string {
  const t = new Date(iso).getTime()
  const diff = Date.now() - t
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`
  return `${Math.floor(diff / 86_400_000)}d ago`
}

function fmtAbsolute(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function exitGlyph(code: number | null): string {
  if (code == null) return '⋯'
  if (code === 0) return '✓'
  return '✕'
}

export default function HistoryPanel(): React.JSX.Element {
  const [collapsed, setCollapsed] = useState(true)
  const [runs, setRuns] = useState<HistoryRun[]>([])
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null)
  const [selectedStep, setSelectedStep] = useState<{ runId: string; stepNo: number } | null>(null)
  const [logResult, setLogResult] = useState<HistoryReadStepLogResult | null>(null)
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(() => {
    setLoading(true)
    window.api.listHistoryRuns()
      .then((r) => setRuns(r))
      .catch(() => setRuns([]))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { if (!collapsed) refresh() }, [collapsed, refresh])

  const handleRunClick = (runId: string): void => {
    setExpandedRunId((curr) => (curr === runId ? null : runId))
    setSelectedStep(null)
    setLogResult(null)
  }

  const handleStepClick = (runId: string, stepNo: number): void => {
    setSelectedStep({ runId, stepNo })
    setLogResult(null)
    window.api.readHistoryStepLog({ runId, stepNo })
      .then(setLogResult)
      .catch((e) => setLogResult({ ok: false, error: String(e) }))
  }

  return (
    <section className="hp-root" aria-label="Run history">
      <header className="hp-header">
        <button
          className="hp-toggle"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span> History
          {runs.length > 0 && <span className="hp-count">{runs.length}</span>}
        </button>
        {!collapsed && (
          <button className="hp-refresh" onClick={refresh} aria-label="Refresh history">
            ↻
          </button>
        )}
      </header>
      {!collapsed && (
        <div className="hp-body">
          {loading ? (
            <div className="hp-empty">Loading…</div>
          ) : runs.length === 0 ? (
            <div className="hp-empty">No past runs yet</div>
          ) : (
            <ul className="hp-list" role="list">
              {runs.map((run) => (
                <li key={run.runId} className="hp-run">
                  <button
                    className={`hp-run-row${expandedRunId === run.runId ? ' hp-run-row--open' : ''}`}
                    onClick={() => handleRunClick(run.runId)}
                    aria-expanded={expandedRunId === run.runId}
                  >
                    <span className="hp-exit" aria-label={`Exit code ${run.exitCode ?? 'in progress'}`}>
                      {exitGlyph(run.exitCode)}
                    </span>
                    <span className="hp-time" title={fmtAbsolute(run.startedAt)}>
                      {fmtRelative(run.startedAt)}
                    </span>
                    <span className="hp-stepcount">{run.stepCount} step{run.stepCount === 1 ? '' : 's'}</span>
                  </button>
                  {expandedRunId === run.runId && (
                    <div className="hp-detail">
                      <div className="hp-detail-meta">
                        <span className="hp-detail-id">{run.runId}</span>
                        <span className="hp-detail-time">{fmtAbsolute(run.startedAt)} → {run.endedAt ? fmtAbsolute(run.endedAt) : 'in progress'}</span>
                      </div>
                      {run.stepCount > 0 ? (
                        <div className="hp-steps" role="list">
                          {Array.from({ length: run.stepCount }, (_, i) => i + 1).map((n) => (
                            <button
                              key={n}
                              className={`hp-step${selectedStep?.runId === run.runId && selectedStep.stepNo === n ? ' hp-step--active' : ''}`}
                              onClick={() => handleStepClick(run.runId, n)}
                              aria-label={`View log for step ${n}`}
                            >
                              {n}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="hp-empty">No step logs archived for this run</div>
                      )}
                      {selectedStep?.runId === run.runId && logResult && (
                        <div className="hp-logbox" role="region" aria-label={`Step ${selectedStep.stepNo} log`}>
                          {logResult.ok ? (
                            <>
                              {logResult.truncated && (
                                <div className="hp-truncated">(showing tail — log file exceeds 5 MB)</div>
                              )}
                              <pre className="hp-log">{logResult.content}</pre>
                            </>
                          ) : (
                            <div className="hp-error">⚠ {logResult.error}</div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
