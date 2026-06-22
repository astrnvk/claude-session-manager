// src/shared/steps-parser.ts
import { stripBom } from './line-buffer'
import type { QueueStep } from './ipc'

// Mirrors run.ps1:185 — @(opus|sonnet|haiku)\s+(.*)
const RE_MODEL = /^@(opus|sonnet|haiku)\s+(.*)$/
// Mirrors run.ps1:150 — shell prefix check (trailing space is intentional)
const RE_SHELL = /^(npm |bash |sh |cd )/

export function parseSteps(text: string): QueueStep[] {
  // Strip BOM once before splitting — PowerShell Get-Content silently strips it;
  // without this the first comment line would fail startsWith('#') and count as executable.
  const stripped = stripBom(text)
  // Split tolerating both LF and CRLF so Phase 6 can round-trip without data loss.
  const physical = stripped.split(/\r?\n/)
  // A terminating newline produces a trailing empty element — drop it so we don't
  // invent a phantom blank line at the end.
  if (physical.length > 0 && physical[physical.length - 1] === '') physical.pop()

  let exec = 0
  return physical.map((raw, i): QueueStep => {
    const lineNo = i + 1
    // Mirror run.ps1 L93-94: Trim() for blank check, TrimStart() for comment check.
    const isBlank = raw.trim() === ''
    const isComment = !isBlank && raw.replace(/^\s+/, '').startsWith('#')

    if (isBlank) {
      return { lineNo, raw, kind: 'blank', execIndex: null, model: null, display: raw, status: 'pending' }
    }
    if (isComment) {
      return { lineNo, raw, kind: 'comment', execIndex: null, model: null, display: raw, status: 'pending' }
    }

    // Executable line — assign 1-based execIndex, then classify for display.
    exec += 1
    const task = raw.trim() // mirrors $steps[$i-1].Trim() at run.ps1:138
    const mModel = task.match(RE_MODEL)
    if (mModel) {
      return { lineNo, raw, kind: 'model', execIndex: exec, model: mModel[1], display: mModel[2].trim(), status: 'pending' }
    }
    if (RE_SHELL.test(task)) {
      return { lineNo, raw, kind: 'shell', execIndex: exec, model: null, display: task, status: 'pending' }
    }
    return { lineNo, raw, kind: 'plain', execIndex: exec, model: null, display: task, status: 'pending' }
  })
}
