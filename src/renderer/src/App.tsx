// src/renderer/src/App.tsx
import { useEffect, useState } from 'react'

export default function App(): React.JSX.Element {
  const [pong, setPong] = useState('…')

  useEffect(() => {
    window.api.ping().then(setPong).catch((e) => setPong('ERROR: ' + String(e)))
  }, [])

  return (
    <main style={{ fontFamily: 'system-ui', padding: 16 }}>
      <h1>Claude Session Manager</h1>
      <p>ping → {pong}</p>
    </main>
  )
}
