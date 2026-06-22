// src/main/queue-store.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IpcChannels, type QueueState } from '../shared/ipc'
import { parseLine } from '../shared/stdout-parser'
import { parseSteps } from '../shared/steps-parser'
import { initialQueueState, reduceQueue, seedQueue } from '../shared/queue-state'

type SendFn = (channel: string, payload: unknown) => void

const DEFAULT_STEPS_PATH = join('C:\\tmp\\autopilot', 'steps.txt')

export class QueueStore {
  private state: QueueState = initialQueueState

  constructor(
    private readonly send: SendFn,
    private readonly stepsPath: string = DEFAULT_STEPS_PATH,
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
}
