// src/renderer/src/components/Controls.tsx
import { useState, useRef, useEffect, useCallback } from 'react'
import type { PipelineStatus } from '../../../shared/ipc'
import './Controls.css'

const CONFIRM_TIMEOUT_MS = 3000
const ACTIVE = (s: PipelineStatus): boolean => s === 'running' || s === 'waiting'

interface ControlsProps {
  status: PipelineStatus
  currentStep: number | null
  onStarted?: () => void
}

export default function Controls({ status, currentStep, onStarted }: ControlsProps): React.JSX.Element {
  const [confirmStop, setConfirmStop] = useState(false)
  const [confirmRestart, setConfirmRestart] = useState(false)
  const [pauseBanner, setPauseBanner] = useState(false)
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const startEnabled = status === 'idle' || status === 'paused' || status === 'done' || status === 'error'
  const pauseEnabled = ACTIVE(status)
  const stopEnabled = ACTIVE(status)
  const restartEnabled = status !== 'stopping'

  const clearConfirm = useCallback(() => {
    setConfirmStop(false)
    setConfirmRestart(false)
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current)
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current)
  }, [])

  // Cancel confirm on status change
  useEffect(() => {
    clearConfirm()
  }, [status, clearConfirm])

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (stopTimerRef.current) clearTimeout(stopTimerRef.current)
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current)
    }
  }, [])

  const handleStart = useCallback(() => {
    if (status === 'paused' && currentStep != null) {
      window.api
        .startPipeline({ workDir: 'D:\\coding\\claude-session-manager', gitCommit: true, startAt: currentStep })
        .then(() => onStarted?.())
        .catch(() => {})
    } else {
      window.api
        .startPipeline({ workDir: 'D:\\coding\\claude-session-manager', gitCommit: true })
        .then(() => onStarted?.())
        .catch(() => {})
    }
  }, [status, currentStep, onStarted])

  const handlePause = useCallback(() => {
    window.api.pausePipeline().catch(() => {})
    setPauseBanner(true)
  }, [])

  const handleStop = useCallback(() => {
    if (!confirmStop) {
      setConfirmStop(true)
      stopTimerRef.current = setTimeout(() => setConfirmStop(false), CONFIRM_TIMEOUT_MS)
      return
    }
    clearConfirm()
    window.api.stopPipeline().catch(() => {})
  }, [confirmStop, clearConfirm])

  const handleRestart = useCallback((n: number) => {
    if (ACTIVE(status)) {
      if (!confirmRestart) {
        setConfirmRestart(true)
        restartTimerRef.current = setTimeout(() => setConfirmRestart(false), CONFIRM_TIMEOUT_MS)
        return
      }
      clearConfirm()
    }
    window.api.stopPipeline()
      .then(() => window.api.startPipeline({ workDir: 'D:\\coding\\claude-session-manager', gitCommit: true, startAt: n }))
      .catch(() => {})
  }, [status, confirmRestart, clearConfirm])

  const handleRestartCurrent = useCallback(() => {
    if (currentStep != null) handleRestart(currentStep)
  }, [currentStep, handleRestart])

  const restartLabel = confirmRestart && currentStep != null
    ? `↻ Confirm restart from ${currentStep}`
    : status === 'paused' && currentStep != null
      ? `Resume from ${currentStep}`
      : '↻ Restart'

  return (
    <div className="ctl-root" role="toolbar" aria-label="Pipeline controls">
      {/* Start / Resume */}
      <button
        className="ctl-btn ctl-btn--primary"
        onClick={handleStart}
        disabled={!startEnabled}
        aria-disabled={!startEnabled}
      >
        {status === 'paused' && currentStep != null ? `▶ Resume from ${currentStep}` : '▶ Start'}
      </button>

      {/* Pause */}
      <button
        className="ctl-btn"
        onClick={handlePause}
        disabled={!pauseEnabled}
        aria-disabled={!pauseEnabled}
        title="Pause: finishes the current step, then stops before the next one. Mid-step pause isn't possible — use Stop to kill immediately."
        aria-label="Pause: finishes the current step, then stops before the next one. Mid-step pause isn't possible — use Stop to kill immediately."
      >
        ⏸ Pause
      </button>

      {/* Stop */}
      <button
        className={`ctl-btn${confirmStop ? ' ctl-btn--danger' : ''}`}
        onClick={handleStop}
        disabled={!stopEnabled}
        aria-disabled={!stopEnabled}
        aria-live={confirmStop ? 'assertive' : undefined}
      >
        {confirmStop ? '■ Confirm stop' : '■ Stop'}
      </button>
      {confirmStop && (
        <span className="ctl-banner ctl-banner--confirm" aria-live="polite">
          Confirm stop — click again to kill the run
        </span>
      )}

      {/* Restart */}
      <button
        className={`ctl-btn${confirmRestart ? ' ctl-btn--danger' : ''}`}
        onClick={handleRestartCurrent}
        disabled={!restartEnabled || currentStep == null}
        aria-disabled={!restartEnabled || currentStep == null}
        aria-live={confirmRestart ? 'assertive' : undefined}
      >
        {restartLabel}
      </button>
      {confirmRestart && currentStep != null && (
        <span className="ctl-banner ctl-banner--confirm" aria-live="polite">
          Confirm restart — this stops the current run and restarts at step {currentStep}
        </span>
      )}

      {/* Pause banner */}
      {pauseBanner && ACTIVE(status) && currentStep != null && (
        <span className="ctl-banner" aria-live="polite">
          Pausing — will stop after step {currentStep} finishes…
          <button className="ctl-dismiss" onClick={() => setPauseBanner(false)} aria-label="Dismiss">✕</button>
        </span>
      )}

      {/* Terminal paused helper */}
      {status === 'paused' && currentStep != null && (
        <span className="ctl-banner ctl-banner--paused" aria-live="polite">
          Paused before step {currentStep}.{' '}
          <button className="ctl-link" onClick={handleStart}>
            Resume from {currentStep}
          </button>
        </span>
      )}
    </div>
  )
}

export { Controls }
export type { ControlsProps }
