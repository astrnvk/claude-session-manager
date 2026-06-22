// src/preload/index.ts
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  IpcChannels,
  type Api,
  type PipelineStartOpts,
  type PipelineStdoutPayload,
  type PipelineLinePayload,
  type PipelineExitPayload,
  type PipelineState,
  type QueueState,
  type QueueAddPayload,
  type QueueDeletePayload,
  type QueueReorderPayload,
  type HistoryRun,
  type HistoryReadStepLogRequest,
} from '../shared/ipc'

/** Subscribe to a push channel; strips the raw IpcRendererEvent and returns an unsubscribe fn. */
function sub<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_evt: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: Api = {
  ping: () => ipcRenderer.invoke(IpcChannels.ping),

  startPipeline: (opts: PipelineStartOpts) =>
    ipcRenderer.invoke(IpcChannels.pipelineStart, opts),

  stopPipeline: () => ipcRenderer.invoke(IpcChannels.pipelineStop),

  onStdout: (cb: (payload: PipelineStdoutPayload) => void) =>
    sub<PipelineStdoutPayload>(IpcChannels.pipelineStdout, cb),

  onLine: (cb: (payload: PipelineLinePayload) => void) =>
    sub<PipelineLinePayload>(IpcChannels.pipelineLine, cb),

  onExit: (cb: (payload: PipelineExitPayload) => void) =>
    sub<PipelineExitPayload>(IpcChannels.pipelineExit, cb),

  getPipelineState: () =>
    ipcRenderer.invoke(IpcChannels.pipelineStateGet) as Promise<PipelineState>,

  onPipelineState: (cb: (state: PipelineState) => void) =>
    sub<PipelineState>(IpcChannels.pipelineStateChanged, cb),

  getQueue: () =>
    ipcRenderer.invoke(IpcChannels.queueGet) as Promise<QueueState>,

  onQueue: (cb: (state: QueueState) => void) =>
    sub<QueueState>(IpcChannels.queueChanged, cb),

  pausePipeline: () => ipcRenderer.invoke(IpcChannels.pipelinePause),

  queueAdd:     (payload: QueueAddPayload)     => ipcRenderer.invoke(IpcChannels.queueAdd, payload),
  queueDelete:  (payload: QueueDeletePayload)  => ipcRenderer.invoke(IpcChannels.queueDelete, payload),
  queueReorder: (payload: QueueReorderPayload) => ipcRenderer.invoke(IpcChannels.queueReorder, payload),
  listHistoryRuns:    () =>
    ipcRenderer.invoke(IpcChannels.historyListRuns) as Promise<HistoryRun[]>,
  readHistoryStepLog: (req: HistoryReadStepLogRequest) =>
    ipcRenderer.invoke(IpcChannels.historyReadStepLog, req),
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // contextIsolation is true in this app; this branch should never run.
  // @ts-ignore (define in dts)
  window.api = api
}
