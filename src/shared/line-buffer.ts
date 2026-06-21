// src/shared/line-buffer.ts

export function splitLines(text: string, carry: string): { lines: string[]; carry: string } {
  const parts = (carry + text).split(/\r?\n/)
  const nextCarry = parts.pop() ?? ''
  const lines = parts.map(stripBom)
  return { lines, carry: nextCarry }
}

export function stripBom(line: string): string {
  return line.startsWith('﻿') ? line.slice(1) : line
}
