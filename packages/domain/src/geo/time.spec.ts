import { describe, expect, it } from 'vitest';
import { addDays, localDate, localToUtc, weekdayOf } from './time.js';

describe('local time in a market', () => {
  it('turns Sri Lanka time (UTC+5:30) into UTC', () => {
    expect(
      localToUtc('2026-12-01', '09:00', 'Asia/Colombo').toISOString(),
    ).toBe('2026-12-01T03:30:00.000Z');
    expect(
      localToUtc('2026-12-01', '00:15', 'Asia/Colombo').toISOString(),
    ).toBe('2026-11-30T18:45:00.000Z');
  });

  it('turns Qatar time (UTC+3) into UTC', () => {
    expect(localToUtc('2026-12-01', '14:00', 'Asia/Qatar').toISOString()).toBe(
      '2026-12-01T11:00:00.000Z',
    );
  });

  it('handles a zone with daylight saving time', () => {
    // London is UTC+0 in winter and UTC+1 in summer.
    expect(
      localToUtc('2026-01-15', '12:00', 'Europe/London').toISOString(),
    ).toBe('2026-01-15T12:00:00.000Z');
    expect(
      localToUtc('2026-07-15', '12:00', 'Europe/London').toISOString(),
    ).toBe('2026-07-15T11:00:00.000Z');
  });

  it('knows the local date, which can differ from the UTC date', () => {
    const late = new Date('2026-12-01T20:00:00Z');
    expect(localDate(late, 'Asia/Colombo')).toBe('2026-12-02');
    expect(localDate(late, 'Asia/Qatar')).toBe('2026-12-01');
  });

  it('counts days and finds weekdays', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(weekdayOf('2026-12-01')).toBe(2); // a Tuesday
    expect(weekdayOf('2026-12-06')).toBe(0); // a Sunday
  });
});
