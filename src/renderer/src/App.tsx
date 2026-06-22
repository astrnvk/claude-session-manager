// src/renderer/src/App.tsx
import { useCallback, useEffect, useRef, useState } from 'react'
import StatusBar from './components/StatusBar'
import QueuePanel from './components/QueuePanel'

const MAX_BUF = 200_000 // ~200KB — bounds renderer memory (Pitfall 8)

function cap(s: string): string {
  return s.length > MAX_BUF ? s.slice(s.length - MAX_BUF) : s
}

export default function App(): React.JSX.Element {
  const [pong, setPong] = useState('…')
  const [buf, setBuf] = useState('')
  const [status, setStatus] = useState('idle')
  const preRef = useRef<HTMLPreElement>(null)

  // Subscribe to stdout and exit events for the live pane
  useEffect(() => {
    const offStdout = window.api.onStdout(({ text }) => {
      setBuf((b) => cap(b + text))
    })
    const offExit = window.api.onExit(({ code }) => {
      setBuf((b) => cap(b + `\n[process exited: ${code}]\n`))
      setStatus('idle')
    })
    return () => {
      offStdout()
      offExit()
    }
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

  const handleSpawn = useCallback(() => {
    setBuf('')
    setStatus('starting…')
    window.api
      .startPipeline({ dryRun: true })
      .then(({ ok, pid, error }) => {
        setStatus(ok ? `running (pid ${pid})` : `error: ${error}`)
      })
      .catch((e) => setStatus('error: ' + String(e)))
  }, [])

  const handleStop = useCallback(() => {
    setStatus('stopping…')
    window.api
      .stopPipeline()
      .then(({ ok, error }) => {
        setStatus(ok ? 'stopped' : `stop error: ${error}`)
      })
      .catch((e) => setStatus('stop error: ' + String(e)))
  }, [])

  return (
    <main style={{ fontFamily: 'system-ui', padding: 16 }}>
      <StatusBar />
      <QueuePanel />
      <h1 style={{ fontSize: 18, marginBottom: 8 }}>Claude Session Manager</h1>
      <p style={{ fontSize: 12, color: '#888', margin: '0 0 12px' }}>ping → {pong}</p>

      <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
        <button onClick={handleSpawn} style={{ padding: '4px 12px' }}>
          Spawn (DryRun)
        </button>
        <button onClick={handleStop} style={{ padding: '4px 12px' }}>
          Stop
        </button>
        <span style={{ fontSize: 12, color: '#555', alignSelf: 'center' }}>{status}</span>
      </div>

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
