// src/main/process-manager.ts
import { spawn, exec } from 'child_process'
import { StringDecoder } from 'string_decoder'
import { IpcChannels, type PipelineStartOpts, type StreamKind } from '../shared/ipc'
import { splitLines, stripBom } from '../shared/line-buffer'

type SendFn = (channel: string, payload: unknown) => void

export { type PipelineStartOpts as StartOpts }

const RUN_PS1 = 'C:\\tmp\\autopilot\\run.ps1'
const WORK_DIR = 'C:\\tmp\\autopilot'
const POWERSHELL = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`

export function buildArgs(o: PipelineStartOpts): string[] {
  const a = ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-File', RUN_PS1]
  if (o.dryRun) a.push('-DryRun')
  if (o.startAt != null) a.push('-StartAt', String(o.startAt))
  if (o.workDir) a.push('-WorkDir', o.workDir)
  if (o.gitCommit) a.push('-GitCommit')
  return a
}

/** Exported for unit-testing the decode+split pipeline without spawning a real process. */
export class StreamDecoder {
  private readonly decoder = new StringDecoder('utf8')
  private carry = ''

  process(buf: Buffer): { raw: string; lines: string[] } {
    const raw = this.decoder.write(buf)
    if (!raw) return { raw: '', lines: [] }
    const { lines, carry } = splitLines(raw, this.carry)
    this.carry = carry
    return { raw, lines }
  }

  flush(): string | null {
    const tail = this.decoder.end()
    const last = this.carry + tail
    return last ? stripBom(last) : null
  }
}

export class ProcessManager {
  private pid: number | null = null

  constructor(private readonly send: SendFn) {}

  isRunning(): boolean {
    return this.pid != null
  }

  start(
    opts: PipelineStartOpts,
    onSpawned?: (pid: number) => void,
  ): { ok: boolean; pid?: number; error?: string } {
    if (this.pid != null) return { ok: false, error: 'already running' }
    try {
      const child = spawn(POWERSHELL, buildArgs(opts), {
        cwd: WORK_DIR,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      this.pid = child.pid ?? null
      if (this.pid != null && onSpawned) onSpawned(this.pid)
      this.attach(child.stdout!, 'stdout')
      this.attach(child.stderr!, 'stderr')
      child.on('close', (code) => {
        this.pid = null
        this.send(IpcChannels.pipelineExit, { code })
      })
      return { ok: true, pid: this.pid ?? undefined }
    } catch (err) {
      return { ok: false, error: String(err) }
    }
  }

  stop(): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      if (this.pid == null) return resolve({ ok: true })
      const cmd = `taskkill /PID ${this.pid} /T /F`
      exec(cmd, (err) => {
        if (err) {
          const msg = err.message ?? ''
          // exit 128 or "not found" means process already gone — treat as success
          if (/not found|128/i.test(msg)) {
            this.pid = null
            return resolve({ ok: true })
          }
          return resolve({ ok: false, error: msg })
        }
        this.pid = null
        resolve({ ok: true })
      })
    })
  }

  private attach(stream: NodeJS.ReadableStream, kind: StreamKind): void {
    const sd = new StreamDecoder()
    let firstChunk = true
    stream.on('data', (buf: Buffer) => {
      if (firstChunk) {
        firstChunk = false
        // Raw hex of first 32 bytes — empirical encoding measurement seam
        console.log(`[pm hex ${kind}] ${buf.subarray(0, 32).toString('hex')}`)
      }
      const { raw, lines } = sd.process(buf)
      if (!raw) return
      this.send(IpcChannels.pipelineStdout, { stream: kind, text: raw })
      for (const line of lines) {
        this.send(IpcChannels.pipelineLine, { stream: kind, line })
      }
    })
    stream.on('end', () => {
      const last = sd.flush()
      if (last != null) {
        this.send(IpcChannels.pipelineLine, { stream: kind, line: last })
      }
    })
  }
}
