import { describe, expect, it } from 'vitest'
import { formatCurrency, formatDate, parseItems } from './format'

describe('formatCurrency', () => {
  it('formats Indian rupees and treats missing amounts as zero', () => {
    expect(formatCurrency(125000)).toContain('1,25,000')
    expect(formatCurrency(undefined)).toContain('0')
  })
})

describe('formatDate', () => {
  it('formats valid dates and preserves invalid source text', () => {
    expect(formatDate('2026-03-07T12:00:00Z')).toContain('07')
    expect(formatDate('not-a-date')).toBe('not-a-date')
    expect(formatDate('')).toBe('—')
  })
})

describe('parseItems', () => {
  it('keeps only records with numeric quantities', () => {
    expect(parseItems('[{"name":"Bolt","quantity":2},{"name":"Bad","quantity":"2"},null]'))
      .toEqual([{ name: 'Bolt', quantity: 2 }])
    expect(parseItems('not json')).toEqual([])
  })
})
