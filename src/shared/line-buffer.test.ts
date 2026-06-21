// src/shared/line-buffer.test.ts
import { describe, it, expect } from 'vitest'
import { splitLines, stripBom } from './line-buffer'

describe('splitLines', () => {
  it('splits on LF and retains trailing fragment', () => {
    const r = splitLines('a\nb\nc', '')
    expect(r.lines).toEqual(['a', 'b'])
    expect(r.carry).toBe('c')
  })

  it('prepends carry to next chunk', () => {
    const r = splitLines('llo\nworld', 'he')
    expect(r.lines).toEqual(['hello'])
    expect(r.carry).toBe('world')
  })

  it('handles CRLF line endings', () => {
    const r = splitLines('a\r\nb\r\n', '')
    expect(r.lines).toEqual(['a', 'b'])
    expect(r.carry).toBe('')
  })

  it('reassembles a line split across two chunks', () => {
    const r1 = splitLines('foo', '')
    const r2 = splitLines('bar\n', r1.carry)
    expect(r2.lines).toEqual(['foobar'])
  })

  it('strips a leading BOM from lines', () => {
    const r = splitLines('﻿hello\nworld\n', '')
    expect(r.lines[0]).toBe('hello')
    expect(r.lines[1]).toBe('world')
  })

  it('emits no lines for empty input with existing carry', () => {
    const r = splitLines('', 'pending')
    expect(r.lines).toEqual([])
    expect(r.carry).toBe('pending')
  })

  it('emits empty lines when input has consecutive newlines', () => {
    const r = splitLines('a\n\nb\n', '')
    expect(r.lines).toEqual(['a', '', 'b'])
    expect(r.carry).toBe('')
  })

  it('handles a single newline with no other content', () => {
    const r = splitLines('\n', 'x')
    expect(r.lines).toEqual(['x'])
    expect(r.carry).toBe('')
  })
})

describe('stripBom', () => {
  it('removes leading UTF-8 BOM', () => {
    expect(stripBom('﻿text')).toBe('text')
  })

  it('leaves non-BOM text unchanged', () => {
    expect(stripBom('hello')).toBe('hello')
  })

  it('leaves an empty string unchanged', () => {
    expect(stripBom('')).toBe('')
  })
})
