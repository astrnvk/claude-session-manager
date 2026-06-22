// src/shared/steps-writer.ts
// Inverse of steps-parser.ts — serializes QueueStep[] back to steps.txt format.
// Pure module; the only fs-touching export is `atomicWrite`.
import { writeFileSync, renameSync } from 'node:fs'
import type { QueueStep, QueueAddPayload } from './ipc'

// UTF-8 BOM — must be the first character of every written steps.txt file.
const BOM = '﻿'

/**
 * Compose the verbatim steps.txt line for a new step from its payload.
 * - kind=model: '@{model} {prompt.trim()}'
 * - kind=shell or plain: '{prompt.trim()}'
 */
export function composeRaw(payload: QueueAddPayload): string {
  const { model, prompt, kind } = payload
  if (kind === 'model' && model != null) {
    return `@${model} ${prompt.trim()}`
  }
  return prompt.trim()
}

/**
 * Serialize QueueStep[] back to steps.txt file content.
 * Invariant: serializeSteps(parseSteps(text)).slice(1) === stripBom(text)
 * (The BOM is added by serializeSteps; parseSteps strips it before parsing.)
 */
export function serializeSteps(steps: QueueStep[]): string {
  return BOM + steps.map(s => s.raw).join('\n') + '\n'
}

/**
 * Insert a new step at the end of the steps array.
 * Returns a new array — does not mutate the input.
 * execIndex is provisional (null); callers must re-parse from disk to get correct values.
 */
export function addStep(steps: QueueStep[], payload: QueueAddPayload): QueueStep[] {
  const raw = composeRaw(payload)
  const lastLineNo = steps.length > 0 ? steps[steps.length - 1].lineNo : 0
  const newStep: QueueStep = {
    lineNo:    lastLineNo + 1,
    raw,
    kind:      payload.kind,
    execIndex: null,  // provisional — re-parse corrects this
    model:     payload.model,
    display:   payload.kind === 'model' ? payload.prompt.trim() : raw,
    status:    'pending',
  }
  return [...steps, newStep]
}

/**
 * Remove the step with the given lineNo from the array.
 * Only executable steps (execIndex != null) may be deleted.
 * Returns a new array — does not mutate the input.
 * Throws if lineNo not found or step is blank/comment.
 */
export function deleteStep(steps: QueueStep[], lineNo: number): QueueStep[] {
  const idx = steps.findIndex(s => s.lineNo === lineNo)
  if (idx === -1) throw new Error(`lineNo ${lineNo} not found`)
  const step = steps[idx]
  if (step.execIndex === null) throw new Error(`lineNo ${lineNo} is not an executable step`)
  return [...steps.slice(0, idx), ...steps.slice(idx + 1)]
}

/**
 * Move the step at fromLineNo to the position of the step at toLineNo.
 * Only executable steps may be moved.
 * Returns a new array — does not mutate the input.
 * Returns the original array reference (same-ref) when fromLineNo === toLineNo.
 * Throws if either lineNo not found or either step is blank/comment.
 */
export function reorderStep(steps: QueueStep[], fromLineNo: number, toLineNo: number): QueueStep[] {
  const fromIdx = steps.findIndex(s => s.lineNo === fromLineNo)
  const toIdx   = steps.findIndex(s => s.lineNo === toLineNo)
  if (fromIdx === -1) throw new Error(`fromLineNo ${fromLineNo} not found`)
  if (toIdx   === -1) throw new Error(`toLineNo ${toLineNo} not found`)
  if (steps[fromIdx].execIndex === null) throw new Error(`fromLineNo ${fromLineNo} is not executable`)
  if (steps[toIdx].execIndex   === null) throw new Error(`toLineNo ${toLineNo} is not executable`)
  if (fromIdx === toIdx) return steps
  const result = [...steps]
  const [moved] = result.splice(fromIdx, 1)
  // Insert at the target index, accounting for the shift caused by the splice above.
  // When fromIdx < toIdx, the elements shift left by 1 after removal, so toIdx is
  // already the correct insertion point. When fromIdx > toIdx, no shift occurs.
  const insertAt = fromIdx < toIdx ? toIdx : toIdx
  result.splice(insertAt, 0, moved)
  return result
}

/**
 * Write content to targetPath atomically: write to a .tmp sibling first,
 * then rename over the target. Never leaves a partial file on disk.
 * Throws on failure — callers must catch and return { ok: false, error: String(e) }.
 */
export function atomicWrite(targetPath: string, content: string): void {
  const tmpPath = targetPath + '.tmp'
  writeFileSync(tmpPath, content, 'utf8')
  renameSync(tmpPath, targetPath)
}
