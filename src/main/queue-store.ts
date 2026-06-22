// src/main/queue-store.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  IpcChannels,
  type QueueState,
  type QueueStep,
  type QueueAddPayload,
  type QueueMutationResult,
} from '../shared/ipc'
import { parseLine } from '../shared/stdout-parser'
import { parseSteps } from '../shared/steps-parser'
import { initialQueueState, reduceQueue, seedQueue } from '../shared/queue-state'
import { addStep, deleteStep, reorderStep, serializeSteps, atomicWrite } from '../shared/steps-writer'

type SendFn = (channel: string, payload: unknown) => void

const DEFAULT_STEPS_PATH = join('C:\\tmp\\autopilot', 'steps.txt')

export class QueueStore {
  private state: QueueState = initialQueueState

  constructor(
    private readonly send: SendFn,
    private readonly stepsPath: string = DEFAULT_STEPS_PATH,
    private readonly isPipelineRunning: () => boolean = () => false,
  ) {}

  get(): QueueState {
    return this.state
  }

  reset(): void {
    try {
      const text = readFileSync(this.stepsPath, 'utf8')
      this.state = seedQueue(parseSteps(text))
    } catch {
      this.state = initialQueueState
    }
    this.send(IpcChannels.queueChanged, this.state)
  }

  onLine(line: string): void {
    const event = parseLine(line)
    if (!event) return
    this.apply(reduceQueue(this.state, event))
  }

  onExit(code: number | null): void {
    this.apply(reduceQueue(this.state, { kind: 'exit', code }))
  }

  private apply(next: QueueState): void {
    if (next === this.state) return
    this.state = next
    this.send(IpcChannels.queueChanged, next)
  }

  private writeAndReload(newSteps: QueueStep[]): void {
    const content = serializeSteps(newSteps)
    atomicWrite(this.stepsPath, content)
    // Re-parse from disk so execIndex values are recomputed correctly after mutations
    const text = readFileSync(this.stepsPath, 'utf8')
    const next = seedQueue(parseSteps(text))
    this.state = next
    this.send(IpcChannels.queueChanged, next)
  }

  add(payload: QueueAddPayload): QueueMutationResult {
    if (this.isPipelineRunning()) return { ok: false, error: 'pipeline is running' }
    try {
      const newSteps = addStep(this.state.steps, payload)
      this.writeAndReload(newSteps)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: String(e) }
    }
  }

  delete(lineNo: number): QueueMutationResult {
    if (this.isPipelineRunning()) return { ok: false, error: 'pipeline is running' }
    try {
      const newSteps = deleteStep(this.state.steps, lineNo)
      this.writeAndReload(newSteps)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: String(e) }
    }
  }

  reorder(fromLineNo: number, toLineNo: number): QueueMutationResult {
    if (this.isPipelineRunning()) return { ok: false, error: 'pipeline is running' }
    try {
      const newSteps = reorderStep(this.state.steps, fromLineNo, toLineNo)
      this.writeAndReload(newSteps)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: String(e) }
    }
  }
}
