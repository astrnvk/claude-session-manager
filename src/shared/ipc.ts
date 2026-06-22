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
  queueAdd:     'queue:add',
  queueDelete:  'queue:delete',
  queueReorder: 'queue:reorder',
  historyListRuns:    'history:listRuns',
  historyReadStepLog: 'history:readStepLog',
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
// Queue mutation payload and result types (Phase 6)
// ---------------------------------------------------------------------------

export interface QueueAddPayload {
  model:  'opus' | 'sonnet' | null   // null for shell/plain steps
  prompt: string                     // user text; main composes the raw line
  kind:   'model' | 'shell' | 'plain'
}

export interface QueueDeletePayload {
  lineNo: number   // physical line number from QueueStep.lineNo
}

export interface QueueReorderPayload {
  fromLineNo: number   // lineNo of the step being moved
  toLineNo:   number   // lineNo of the step at the drop target position
}

export interface QueueMutationResult {
  ok:    boolean
  error?: string
}

// ---------------------------------------------------------------------------
// History types (Phase 8)
// ---------------------------------------------------------------------------

export interface HistoryRun {
  runId:     string
  startedAt: string         // ISO 8601 (filename-safe — colons replaced)
  endedAt:   string | null  // null while a run is in progress
  exitCode:  number | null
  stepCount: number         // number of stepNN.log files archived
}

export interface HistoryReadStepLogRequest {
  runId:  string
  stepNo: number
}

export interface HistoryReadStepLogResult {
  ok:        boolean
  content?:  string   // log file contents; may be truncated tail if file > 5MB
  truncated?: boolean
  error?:    string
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
  queueAdd:     (payload: QueueAddPayload)     => Promise<QueueMutationResult>
  queueDelete:  (payload: QueueDeletePayload)  => Promise<QueueMutationResult>
  queueReorder: (payload: QueueReorderPayload) => Promise<QueueMutationResult>
  listHistoryRuns:    ()                                  => Promise<HistoryRun[]>
  readHistoryStepLog: (req: HistoryReadStepLogRequest)    => Promise<HistoryReadStepLogResult>
}
