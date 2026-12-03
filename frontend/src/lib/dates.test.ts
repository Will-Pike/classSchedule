import { describe, expect, it } from 'vitest'
import {
  addDays,
  combine,
  datePart,
  formatTimeRange,
  parseISODate,
  startOfWeek,
  timePart,
  toISODate,
  weekDays,
} from './dates'

describe('parseISODate', () => {
  it('accepts real days', () => {
    const d = parseISODate('2026-12-02')!
    expect(toISODate(d)).toBe('2026-12-02')
    expect(parseISODate('2028-02-29')).not.toBeNull() // leap day
  })

  it.each([
    '2026-02-30',
    '2027-02-29',
    '2026-13-01',
    '2026-00-10',
    '2026-1-01',
    'garbage',
    '',
    null,
    undefined,
  ])('rejects %s', (s) => {
    expect(parseISODate(s)).toBeNull()
  })

  it('rejects years 0000-0099 (JS maps them to 19xx; the round-trip check catches it)', () => {
    expect(parseISODate('0001-01-01')).toBeNull()
    expect(parseISODate('0099-12-31')).toBeNull()
  })

  it('rejects years 0100-0999 too, because toISODate does not zero-pad the year', () => {
    // Harmless (the page falls back to today) but worth knowing.
    expect(parseISODate('0100-01-01')).toBeNull()
    expect(toISODate(new Date(2026, 0, 1))).toBe('2026-01-01')
  })

  it('rejects five-digit years', () => {
    expect(parseISODate('10000-01-01')).toBeNull()
  })
})

describe('addDays', () => {
  it('runs in a DST zone (vitest.config.ts)', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('America/New_York')
  })

  it('crosses months and years', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })

  it.each([
    // US and EU DST changes (TZ is set in vitest.config.ts)
    ['2026-03-08', 1, '2026-03-09'],
    ['2026-03-07', 7, '2026-03-14'],
    ['2026-11-01', 1, '2026-11-02'],
    ['2026-03-29', 1, '2026-03-30'],
    ['2026-10-25', -1, '2026-10-24'],
  ])('is DST-safe: %s %+d -> %s', (from, n, to) => {
    expect(addDays(from, n)).toBe(to)
  })

  it('produces a string parseISODate rejects past year 9999 (root of H-6)', () => {
    const next = addDays('9999-12-31', 7)
    expect(next).toBe('10000-01-07')
    expect(parseISODate(next)).toBeNull()
  })
})

describe('startOfWeek / weekDays', () => {
  it('maps every day to its Monday (Sunday -> previous Monday)', () => {
    for (const d of [
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]) {
      expect(startOfWeek(d)).toBe('2026-11-30')
    }
    expect(startOfWeek('2026-12-07')).toBe('2026-12-07')
  })

  it('weekDays returns Mon..Sun across a year boundary', () => {
    expect(weekDays('2027-01-01')).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ])
  })
})

describe('API datetime helpers', () => {
  it('splits and combines', () => {
    expect(datePart('2027-03-01T10:15:00')).toBe('2027-03-01')
    expect(timePart('2027-03-01T10:15:00')).toBe('10:15')
    expect(combine('2027-03-01', '10:15')).toBe('2027-03-01T10:15:00')
  })

  it('timePart drops seconds (a 10:00:30 start shows as 10:00)', () => {
    expect(timePart('2027-03-01T10:00:30')).toBe('10:00')
  })

  it('formatTimeRange uses an en dash', () => {
    expect(formatTimeRange('2027-03-01T10:00:00', '2027-03-01T11:30:00')).toBe('10:00–11:30')
  })
})
