// src/main/pipeline-tracker.ts
import { IpcChannels, type PipelineState } from '../shared/ipc'
import { parseLine } from '../shared/stdout-parser'
import { reducePipeline, initialState } from '../shared/pipeline-state'

type SendFn = (channel: string, payload: unknown) => void

export class PipelineTracker {
  private state: PipelineState = initialState

  constructor(private readonly send: SendFn) {}

  get(): PipelineState {
    return this.state
  }

  reset(): void {
    this.state = initialState
  }

  onLine(line: string): void {
    const event = parseLine(line)
    if (!event) return
    this.apply(event)
  }

  onExit(code: number | null): void {
    this.apply({ kind: 'exit', code })
  }

  private apply(event: Parameters<typeof reducePipeline>[1]): void {
    const next = reducePipeline(this.state, event, Date.now())
    if (next === this.state) return
    this.state = next
    this.send(IpcChannels.pipelineStateChanged, next)
  }
}
