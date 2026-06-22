// src/shared/ipc.ts
// Single source of truth for IPC channel names and the renderer-visible Api shape.
// Imported by both src/main (handler side) and src/preload (bridge side).
export const IpcChannels = {
  ping: 'ping',
  pipelineStart: 'pipeline:start',
  pipelineStop: 'pipeline:stop',
  pipelineStdout: 'pipeline:stdout',
  pipelineLine: 'pipeline:line',
  pipelineExit: 'pipeline:exit',
  pipelineStateGet: 'pipeline:state:get',
  pipelineStateChanged: 'pipeline:state:changed',
  queueGet: 'queue:get',
  queueChanged: 'queue:changed',
  pipelinePause: 'pipeline:pause',
} as const

// ---------------------------------------------------------------------------
// Payload types
// ---------------------------------------------------------------------------

export interface PipelineStartOpts {
  dryRun?: boolean
  startAt?: number
  workDir?: string
  gitCommit?: boolean
}

export interface PipelineStartResult {
  ok: boolean
  pid?: number
  error?: string
}

export interface PipelineStopResult {
  ok: boolean
  error?: string
}

export type StreamKind = 'stdout' | 'stderr'

export interface PipelineStdoutPayload {
  stream: StreamKind
  text: string
}

export interface PipelineLinePayload {
  stream: StreamKind
  line: string
}

export interface PipelineExitPayload {
  code: number | null
}

// ---------------------------------------------------------------------------
// Queue types (owned by main, surfaced to renderer via IPC)
// ---------------------------------------------------------------------------

export type QueueStepKind = 'comment' | 'blank' | 'model' | 'shell' | 'plain'
export type QueueStepStatus = 'pending' | 'running' | 'done' | 'error' | 'skipped'

export interface QueueStep {
  lineNo: number
  raw: string
  kind: QueueStepKind
  execIndex: number | null
  model: string | null
  display: string
  status: QueueStepStatus
}

export interface QueueState {
  steps: QueueStep[]
  total: number | null
  startAt: number | null
}

// ---------------------------------------------------------------------------
// Pipeline state types (owned by main, surfaced to renderer via IPC)
// ---------------------------------------------------------------------------

export type PipelineStatus = 'idle' | 'running' | 'waiting' | 'stopping' | 'paused' | 'done' | 'error'

export interface PipelineState {
  status: PipelineStatus
  current: number | null
  total: number | null
  task: string | null
  model: string | null
  resumeAt: number | null
  attempt: number | null
  exitCode: number | null
}

// ---------------------------------------------------------------------------
// Renderer-visible Api shape (exposed via contextBridge)
// ---------------------------------------------------------------------------

export interface Api {
  ping: () => Promise<string>
  startPipeline: (opts: PipelineStartOpts) => Promise<PipelineStartResult>
  stopPipeline: () => Promise<PipelineStopResult>
  onStdout: (cb: (payload: PipelineStdoutPayload) => void) => () => void
  onLine: (cb: (payload: PipelineLinePayload) => void) => () => void
  onExit: (cb: (payload: PipelineExitPayload) => void) => () => void
  getPipelineState: () => Promise<PipelineState>
  onPipelineState: (cb: (state: PipelineState) => void) => () => void
  getQueue: () => Promise<QueueState>
  onQueue: (cb: (state: QueueState) => void) => () => void
  pausePipeline: () => Promise<PipelineStopResult>
}
