// src/main/start-opts.test.ts
import { describe, it, expect } from 'vitest'
import { validateStartAt } from './start-opts'

describe('validateStartAt', () => {
  // --- Accept cases (within bounds) ---
  it('accepts a valid step at lower bound (1)', () => {
    expect(validateStartAt(1, 7)).toBe(1)
  })

  it('accepts a valid step in the middle', () => {
    expect(validateStartAt(5, 7)).toBe(5)
  })

  it('accepts a valid step at upper bound (total)', () => {
    expect(validateStartAt(7, 7)).toBe(7)
  })

  // --- Reject: zero and negative ---
  it('rejects 0', () => {
    expect(validateStartAt(0, 7)).toBeUndefined()
  })

  it('rejects negative values', () => {
    expect(validateStartAt(-1, 7)).toBeUndefined()
  })

  // --- Reject: over total ---
  it('rejects values greater than total (8, 7)', () => {
    expect(validateStartAt(8, 7)).toBeUndefined()
  })

  // --- Reject: floats (silent coercion prevention) ---
  it('rejects floats (3.5)', () => {
    expect(validateStartAt(3.5, 7)).toBeUndefined()
  })

  it('rejects floats even when close to integer (1.0001)', () => {
    expect(validateStartAt(1.0001, 7)).toBeUndefined()
  })

  // --- Reject: NaN and Infinity ---
  it('rejects NaN', () => {
    expect(validateStartAt(NaN, 7)).toBeUndefined()
  })

  it('rejects Infinity', () => {
    expect(validateStartAt(Infinity, 7)).toBeUndefined()
  })

  // --- Reject: non-number types ---
  it('rejects string "3"', () => {
    expect(validateStartAt('3', 7)).toBeUndefined()
  })

  it('rejects undefined', () => {
    expect(validateStartAt(undefined, 7)).toBeUndefined()
  })

  it('rejects null', () => {
    expect(validateStartAt(null, 7)).toBeUndefined()
  })

  // --- null total (step count not yet known): accept positive integers, no upper bound ---
  it('accepts a positive integer when total is null (no upper bound)', () => {
    expect(validateStartAt(3, null)).toBe(3)
  })

  it('accepts 1 when total is null', () => {
    expect(validateStartAt(1, null)).toBe(1)
  })

  it('rejects 0 even when total is null', () => {
    expect(validateStartAt(0, null)).toBeUndefined()
  })

  it('rejects negative even when total is null', () => {
    expect(validateStartAt(-5, null)).toBeUndefined()
  })

  it('rejects float (3.5) even when total is null', () => {
    expect(validateStartAt(3.5, null)).toBeUndefined()
  })
})
