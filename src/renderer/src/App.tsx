// src/renderer/src/App.tsx
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PipelineStatus } from '../../shared/ipc'
import StatusBar from './components/StatusBar'
import QueuePanel from './components/QueuePanel'
import Controls from './components/Controls'
import HistoryPanel from './components/HistoryPanel'

const MAX_BUF = 200_000 // ~200KB — bounds renderer memory (Pitfall 8)

function cap(s: string): string {
  return s.length > MAX_BUF ? s.slice(s.length - MAX_BUF) : s
}

export default function App(): React.JSX.Element {
  const [pong, setPong] = useState('…')
  const [buf, setBuf] = useState('')
  const [pipelineStatus, setPipelineStatus] = useState<PipelineStatus>('idle')
  const [currentStep, setCurrentStep] = useState<number | null>(null)
  const preRef = useRef<HTMLPreElement>(null)

  // Subscribe to stdout and exit events for the live pane
  useEffect(() => {
    const offStdout = window.api.onStdout(({ text }) => {
      setBuf((b) => cap(b + text))
    })
    const offExit = window.api.onExit(() => {
      setBuf((b) => cap(b + '\n[process exited]\n'))
    })
    return () => {
      offStdout()
      offExit()
    }
  }, [])

  // Subscribe to typed pipeline state for Controls
  useEffect(() => {
    window.api.getPipelineState().then((s) => {
      setPipelineStatus(s.status)
      setCurrentStep(s.current)
    }).catch(() => {})
    const unsub = window.api.onPipelineState((s) => {
      setPipelineStatus(s.status)
      setCurrentStep(s.current)
    })
    return unsub
  }, [])

  // Ping sanity check
  useEffect(() => {
    window.api.ping().then(setPong).catch((e) => setPong('ERROR: ' + String(e)))
  }, [])

  // Auto-scroll the pre to bottom on new output
  useEffect(() => {
    const el = preRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [buf])

  // canEdit: true when pipeline is not actively running/waiting/stopping
  // Includes 'paused' so user can edit queue while paused
  const canEdit =
    pipelineStatus === 'idle' ||
    pipelineStatus === 'done' ||
    pipelineStatus === 'error' ||
    pipelineStatus === 'paused'

  const handleRestartFrom = useCallback((n: number) => {
    window.api.stopPipeline()
      .then(() =>
        window.api.startPipeline({
          workDir: 'D:\\coding\\claude-session-manager',
          gitCommit: true,
          startAt: n,
        })
      )
      .catch(() => {})
  }, [])

  return (
    <main style={{ fontFamily: 'system-ui', padding: 16 }}>
      <StatusBar />
      <Controls status={pipelineStatus} currentStep={currentStep} />
      <QueuePanel canEdit={canEdit} onRestartFrom={handleRestartFrom} />
      <HistoryPanel />
      <h1 style={{ fontSize: 18, marginBottom: 8 }}>Claude Session Manager</h1>
      <p style={{ fontSize: 12, color: '#888', margin: '0 0 12px' }}>ping → {pong}</p>

      <pre
        ref={preRef}
        style={{
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-all',
          maxHeight: 400,
          overflow: 'auto',
          background: '#1e1e1e',
          color: '#d4d4d4',
          fontFamily: 'monospace',
          fontSize: 12,
          padding: 8,
          margin: 0,
          borderRadius: 4,
        }}
      >
        {buf || '(output will appear here)'}
      </pre>
    </main>
  )
}
