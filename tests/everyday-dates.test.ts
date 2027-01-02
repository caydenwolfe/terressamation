import { describe, expect, it } from 'vitest';
import { convertTimeZone, dateDifference } from '../shared/everyday-dates';

describe('everyday date difference', () => {
  it('counts calendar days and business days between two dates', () => {
    const diff = dateDifference('2027-01-02T12:00:00Z', '2027-01-20T12:00:00Z', 'UTC');
    expect(diff.days).toBe(18);
    // Jan 2, 2027 is a Saturday. Weekdays after it through Jan 20: 13.
    expect(diff.businessDays).toBe(13);
    expect(diff.label).toBe('in 18 days');
  });

  it('handles today, tomorrow, and reversed dates', () => {
    expect(dateDifference('2027-05-10T08:00:00Z', '2027-05-10T20:00:00Z', 'UTC')).toEqual({
      days: 0,
      businessDays: 0,
      label: 'today',
    });
    expect(dateDifference('2027-05-10T08:00:00Z', '2027-05-11T08:00:00Z', 'UTC')).toEqual({
      days: 1,
      businessDays: 1,
      label: 'in 1 day',
    });
    expect(dateDifference('2027-05-11T08:00:00Z', '2027-05-10T08:00:00Z', 'UTC')).toEqual({
      days: -1,
      businessDays: -1,
      label: '1 day ago',
    });
    const past = dateDifference('2027-01-20T12:00:00Z', '2027-01-02T12:00:00Z', 'UTC');
    expect(past).toEqual({ days: -18, businessDays: -13, label: '18 days ago' });
  });

  it('uses calendar dates in the chosen timezone, not UTC', () => {
    // 23:30 UTC on Jan 2 and 00:30 UTC on Jan 3 are both Jan 2 in New York.
    const utc = dateDifference('2027-01-02T23:30:00Z', '2027-01-03T00:30:00Z', 'UTC');
    expect(utc.days).toBe(1);
    const ny = dateDifference('2027-01-02T23:30:00Z', '2027-01-03T00:30:00Z', 'America/New_York');
    expect(ny.days).toBe(0);
    expect(ny.label).toBe('today');
  });

  it('accepts dates, timestamps, and readable date strings', () => {
    expect(dateDifference(new Date('2027-06-01T00:00:00Z'), new Date('2027-06-08T00:00:00Z'), 'UTC').days).toBe(7);
    const base = Date.parse('2027-06-01T00:00:00Z');
    expect(dateDifference(base, base + 3 * 86_400_000, 'UTC').days).toBe(3);
    expect(dateDifference('2027-06-01', '2027-06-04', 'UTC').days).toBe(3);
    expect(dateDifference('2027-06-01', '2027-06-04T12:00:00Z', 'America/New_York')).toEqual({
      days: 3,
      businessDays: 3,
      label: 'in 3 days',
    });
  });

  it('rejects invalid dates, bad timezones, and huge spans', () => {
    expect(() => dateDifference('', '2027-01-02', 'UTC')).toThrow(/empty/i);
    expect(() => dateDifference('not a date', '2027-01-02', 'UTC')).toThrow(/not a valid date/i);
    expect(() => dateDifference('2027-01-02', 'nope', 'UTC')).toThrow(/End date/);
    expect(() => dateDifference('2027-01-02', '2027-01-03', 'Mars/Olympus')).toThrow(/not valid/i);
    expect(() => dateDifference('2027-01-02T00:00:00Z', '2027-01-03T00:00:00Z', 'UTC')).not.toThrow();
    expect(() => dateDifference('0001-01-01T00:00:00Z', '9000-01-01T00:00:00Z', 'UTC')).toThrow(/too far apart/i);
  });

  it('does not echo long invalid input in errors', () => {
    const long = 'x'.repeat(200);
    try {
      dateDifference(long, '2027-01-02', 'UTC');
      throw new Error('expected failure');
    } catch (error) {
      const message = (error as Error).message;
      expect(message.length).toBeLessThan(160);
      expect(message).not.toContain(long);
    }
  });
});

describe('everyday time zone conversion', () => {
  it('converts winter wall-clock times across timezones', () => {
    expect(convertTimeZone('2027-01-15T12:00', 'America/New_York', 'UTC')).toBe('2027-01-15 17:00');
    expect(convertTimeZone('2027-03-10T15:00', 'America/New_York', 'Europe/Paris')).toBe('2027-03-10 21:00');
    expect(convertTimeZone('2027-01-15', 'UTC', 'Asia/Tokyo')).toBe('2027-01-15 09:00');
  });

  it('handles daylight saving time in summer', () => {
    // New York is UTC-4 and Paris is UTC+2 in July.
    expect(convertTimeZone('2027-07-15T12:00', 'America/New_York', 'UTC')).toBe('2027-07-15 16:00');
    expect(convertTimeZone('2027-07-15T12:00', 'America/New_York', 'Europe/Paris')).toBe('2027-07-15 18:00');
  });

  it('treats other unzoned text as wall-clock time in the source timezone', () => {
    expect(convertTimeZone('2027-3-10 15:00', 'America/New_York', 'UTC')).toBe('2027-03-10 20:00');
    expect(convertTimeZone('March 10, 2027 15:00', 'America/New_York', 'UTC')).toBe('2027-03-10 20:00');
  });

  it('accepts instants with an explicit offset or Z', () => {
    expect(convertTimeZone('2027-03-10T20:00:00Z', 'America/New_York', 'Europe/Paris')).toBe('2027-03-10 21:00');
    expect(convertTimeZone('2027-01-15T17:00:00+00:00', 'UTC', 'America/New_York')).toBe('2027-01-15 12:00');
    expect(convertTimeZone('Wed, 10 Mar 2027 20:00:00 GMT', 'UTC', 'Europe/Paris')).toBe('2027-03-10 21:00');
  });

  it('rolls over to the next day when needed and supports custom formats', () => {
    expect(convertTimeZone('2027-01-15T23:30', 'America/New_York', 'Asia/Tokyo')).toBe('2027-01-16 13:30');
    expect(convertTimeZone('2027-01-15T23:30:45', 'America/New_York', 'Asia/Tokyo', 'YYYY/MM/DD HH:mm:ss')).toBe(
      '2027/01/16 13:30:45',
    );
  });

  it('accepts Date objects and timestamps', () => {
    const ms = Date.parse('2027-01-15T17:00:00Z');
    expect(convertTimeZone(ms, 'UTC', 'America/New_York')).toBe('2027-01-15 12:00');
    expect(convertTimeZone(new Date(ms), 'UTC', 'America/New_York')).toBe('2027-01-15 12:00');
  });

  it('rejects invalid zones, empty values, and impossible dates', () => {
    expect(() => convertTimeZone('2027-01-15T12:00', '', 'UTC')).toThrow(/Source time zone is required/i);
    expect(() => convertTimeZone('2027-01-15T12:00', 'UTC', '')).toThrow(/Target time zone is required/i);
    expect(() => convertTimeZone('2027-01-15T12:00', 'Nowhere/City', 'UTC')).toThrow(/Source time zone .* not valid/i);
    expect(() => convertTimeZone('2027-01-15T12:00', 'UTC', 'Nowhere/City')).toThrow(/Target time zone .* not valid/i);
    expect(() => convertTimeZone('', 'UTC', 'Europe/Paris')).toThrow(/empty/i);
    expect(() => convertTimeZone('not a date', 'UTC', 'Europe/Paris')).toThrow(/not a valid date/i);
    expect(() => convertTimeZone('2027-02-30T12:00', 'UTC', 'Europe/Paris')).toThrow(/not a valid date/i);
    expect(() => convertTimeZone('2027-01-15T25:00', 'UTC', 'Europe/Paris')).toThrow(/not a valid date/i);
  });
});
