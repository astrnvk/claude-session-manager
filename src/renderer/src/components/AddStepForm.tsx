// src/renderer/src/components/AddStepForm.tsx
import { useState } from 'react'
import type { QueueAddPayload } from '../../../shared/ipc'
import './AddStepForm.css'

interface AddStepFormProps {
  canEdit: boolean
}

export default function AddStepForm({ canEdit }: AddStepFormProps): React.JSX.Element {
  const [isShell, setIsShell] = useState(false)
  const [model, setModel] = useState<'opus' | 'sonnet'>('opus')
  const [prompt, setPrompt] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(): Promise<void> {
    if (!canEdit || !prompt.trim()) return
    setSubmitting(true)
    setError(null)
    const payload: QueueAddPayload = {
      kind:   isShell ? 'shell' : 'model',
      model:  isShell ? null : model,
      prompt: prompt.trim(),
    }
    const result = await window.api.queueAdd(payload)
    setSubmitting(false)
    if (result.ok) {
      setPrompt('')   // clear prompt on success; queue:changed updates the panel
    } else {
      setError(result.error ?? 'Add failed')
    }
  }

  return (
    <div className="qp-add-form">
      <h3>Add Step</h3>
      <label>
        <input
          type="checkbox"
          checked={isShell}
          onChange={(e) => setIsShell(e.target.checked)}
          disabled={!canEdit}
        />
        {' '}Shell command
      </label>
      {!isShell && (
        <label>
          Model:{' '}
          <select
            value={model}
            onChange={(e) => setModel(e.target.value as 'opus' | 'sonnet')}
            disabled={!canEdit}
          >
            <option value="opus">@opus</option>
            <option value="sonnet">@sonnet</option>
          </select>
        </label>
      )}
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="Prompt or command..."
        disabled={!canEdit}
      />
      <button
        disabled={!canEdit || !prompt.trim() || submitting}
        onClick={handleSubmit}
        title={canEdit ? undefined : 'Stop the pipeline before editing the queue'}
      >
        Add Step
      </button>
      {error && (
        <p className="qp-add-error" role="alert">
          {error}
        </p>
      )}
      {!canEdit && (
        <p className="qp-add-disabled-hint">
          Editing disabled while pipeline runs
        </p>
      )}
    </div>
  )
}
