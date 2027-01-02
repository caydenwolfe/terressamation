/**
 * Everyday date helpers shared by the server and browser editions.
 *
 * Pure JavaScript with Intl only: no Node-only APIs, no dependencies.
 * Covers calendar-day differences (with business days) and converting a
 * wall-clock time from one IANA timezone to another.
 */

import { isValidTimeZone } from './schedule';

const DAY_MS = 86_400_000;
const MAX_DAY_SPAN = 366_000;

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function clip(value: unknown, max = 40): string {
  const text = value instanceof Date ? value.toISOString() : String(value ?? '');
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function wallMs(parts: WallParts): number {
  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  date.setUTCHours(parts.hour, parts.minute, parts.second, 0);
  return date.getTime();
}

/** Wall-clock parts of an instant in a timezone. */
function wallPartsAt(ms: number, timeZone: string): WallParts {
  const values: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(ms))) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour === 24 ? 0 : values.hour,
    minute: values.minute,
    second: values.second,
  };
}

/** Offset of the timezone from UTC, in milliseconds, at a given instant. */
function zoneOffsetAt(ms: number, timeZone: string): number {
  const wholeSecond = Math.floor(ms / 1000) * 1000;
  return wallMs(wallPartsAt(wholeSecond, timeZone)) - wholeSecond;
}

function validWallParts(parts: WallParts): boolean {
  if (
    !Number.isInteger(parts.year) ||
    parts.month < 1 ||
    parts.month > 12 ||
    parts.day < 1 ||
    parts.day > 31 ||
    parts.hour < 0 ||
    parts.hour > 23 ||
    parts.minute < 0 ||
    parts.minute > 59 ||
    parts.second < 0 ||
    parts.second > 59
  ) {
    return false;
  }
  const check = new Date(0);
  check.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  check.setUTCHours(0, 0, 0, 0);
  return (
    check.getUTCFullYear() === parts.year &&
    check.getUTCMonth() === parts.month - 1 &&
    check.getUTCDate() === parts.day
  );
}

/** Convert a wall-clock time in a timezone to the matching UTC instant. */
function wallTimeToInstant(parts: WallParts, timeZone: string): number {
  const guess = wallMs(parts);
  let offset = zoneOffsetAt(guess, timeZone);
  let instant = guess - offset;
  // A second pass settles times near daylight-saving changes.
  const refined = zoneOffsetAt(instant, timeZone);
  if (refined !== offset) instant = guess - refined;
  offset = refined;
  return instant;
}

function parseInstant(value: unknown, label: string): Date {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error(`${label} is not a valid date.`);
    }
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${label} is not a valid date.`);
    return new Date(value);
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) throw new Error(`${label} is empty. Use a date like 2027-01-02.`);
    const ms = Date.parse(text);
    if (Number.isNaN(ms)) {
      throw new Error(`${label} "${clip(text)}" is not a valid date. Use a date like 2027-01-02.`);
    }
    return new Date(ms);
  }
  throw new Error(`${label} is not a valid date.`);
}

function resolveZone(timeZone: unknown, label: string): string {
  const zone = typeof timeZone === 'string' ? timeZone.trim() : '';
  if (!zone) return 'UTC';
  if (!isValidTimeZone(zone)) {
    throw new Error(`${label} "${clip(zone)}" is not valid. Use a name like America/New_York.`);
  }
  return zone;
}

function calendarDayNumber(ms: number, timeZone: string): number {
  const parts = wallPartsAt(ms, timeZone);
  return Math.round(wallMs({ ...parts, hour: 0, minute: 0, second: 0 }) / DAY_MS);
}

/** Monday-Friday count for UTC day numbers strictly after start and up to end. */
function countBusinessDays(startDay: number, endDay: number): number {
  let count = 0;
  for (let day = startDay + 1; day <= endDay; day += 1) {
    // 1970-01-01 (day 0) was a Thursday (4 when Sunday is 0).
    const weekday = (((day + 4) % 7) + 7) % 7;
    if (weekday >= 1 && weekday <= 5) count += 1;
  }
  return count;
}

function parseDateInput(value: unknown, label: string, timeZone: string): Date {
  if (typeof value === 'string') {
    const text = value.trim();
    const dateOnly = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
    if (dateOnly) {
      const parts: WallParts = {
        year: Number(dateOnly[1]),
        month: Number(dateOnly[2]),
        day: Number(dateOnly[3]),
        hour: 0,
        minute: 0,
        second: 0,
      };
      if (!validWallParts(parts)) {
        throw new Error(`${label} "${clip(text)}" is not a valid date. Use a date like 2027-01-02.`);
      }
      return new Date(wallTimeToInstant(parts, timeZone));
    }
  }
  return parseInstant(value, label);
}

/**
 * Signed calendar-day difference between two dates, plus a weekday-only count
 * and a friendly label. Blank timezone uses UTC. Date-only text is read as a
 * calendar date in the chosen timezone.
 */
export function dateDifference(
  from: unknown,
  to: unknown,
  timeZone?: string,
): { days: number; businessDays: number; label: string } {
  const zone = resolveZone(timeZone, 'Time zone');
  const fromDate = parseDateInput(from, 'Start date', zone);
  const toDate = parseDateInput(to, 'End date', zone);
  const fromDay = calendarDayNumber(fromDate.getTime(), zone);
  const toDay = calendarDayNumber(toDate.getTime(), zone);
  const days = toDay - fromDay;
  if (Math.abs(days) > MAX_DAY_SPAN) {
    throw new Error('The dates are too far apart. Use dates within 1000 years of each other.');
  }
  let businessDays = 0;
  if (days > 0) businessDays = countBusinessDays(fromDay, toDay);
  else if (days < 0) businessDays = -countBusinessDays(toDay, fromDay);
  const label =
    days === 0
      ? 'today'
      : days > 0
        ? `in ${days} ${days === 1 ? 'day' : 'days'}`
        : `${-days} ${-days === 1 ? 'day' : 'days'} ago`;
  return { days, businessDays, label };
}

const NAIVE_DATE_TIME =
  /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.\d{1,9})?)?)?$/;
const EXPLICIT_ZONE = /(?:[+-]\d{2}:?\d{2}|\dz|\b(?:utc|gmt))\s*$/i;

/**
 * Convert a date or time to another IANA timezone and format it with
 * YYYY, MM, DD, HH, mm, and ss tokens. Text without a timezone offset is read
 * as wall-clock time in `fromZone`.
 */
export function convertTimeZone(
  value: unknown,
  fromZone: unknown,
  toZone: unknown,
  format?: string,
): string {
  const from = typeof fromZone === 'string' ? fromZone.trim() : '';
  const to = typeof toZone === 'string' ? toZone.trim() : '';
  if (!from) throw new Error('Source time zone is required. Use a name like America/New_York.');
  if (!to) throw new Error('Target time zone is required. Use a name like Europe/Paris.');
  if (!isValidTimeZone(from)) {
    throw new Error(`Source time zone "${clip(from)}" is not valid. Use a name like America/New_York.`);
  }
  if (!isValidTimeZone(to)) {
    throw new Error(`Target time zone "${clip(to)}" is not valid. Use a name like Europe/Paris.`);
  }

  let instantMs: number;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error('Date value is not a valid date.');
    instantMs = value.getTime();
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Date value is not a valid date.');
    instantMs = value;
  } else if (typeof value === 'string') {
    const text = value.trim();
    if (!text) throw new Error('Date value is empty. Use a date like 2027-01-02 15:00.');
    const naive = NAIVE_DATE_TIME.exec(text);
    if (naive) {
      const parts: WallParts = {
        year: Number(naive[1]),
        month: Number(naive[2]),
        day: Number(naive[3]),
        hour: naive[4] === undefined ? 0 : Number(naive[4]),
        minute: naive[5] === undefined ? 0 : Number(naive[5]),
        second: naive[6] === undefined ? 0 : Number(naive[6]),
      };
      if (!validWallParts(parts)) {
        throw new Error(`Date value "${clip(text)}" is not a valid date. Use a date like 2027-01-02 15:00.`);
      }
      instantMs = wallTimeToInstant(parts, from);
    } else if (EXPLICIT_ZONE.test(text)) {
      const ms = Date.parse(text);
      if (Number.isNaN(ms)) {
        throw new Error(`Date value "${clip(text)}" is not a valid date. Use a date like 2027-01-02 15:00.`);
      }
      instantMs = ms;
    } else {
      // Unzoned text is wall-clock time in the source timezone. Read the parts
      // as UTC first so the host machine timezone never changes the result.
      const asUtc = Date.parse(`${text} UTC`);
      if (Number.isNaN(asUtc)) {
        throw new Error(`Date value "${clip(text)}" is not a valid date. Use a date like 2027-01-02 15:00.`);
      }
      const parsed = new Date(asUtc);
      const parts: WallParts = {
        year: parsed.getUTCFullYear(),
        month: parsed.getUTCMonth() + 1,
        day: parsed.getUTCDate(),
        hour: parsed.getUTCHours(),
        minute: parsed.getUTCMinutes(),
        second: parsed.getUTCSeconds(),
      };
      if (!validWallParts(parts)) {
        throw new Error(`Date value "${clip(text)}" is not a valid date. Use a date like 2027-01-02 15:00.`);
      }
      instantMs = wallTimeToInstant(parts, from);
    }
  } else {
    throw new Error('Date value is not a valid date. Use a date like 2027-01-02 15:00.');
  }

  const parts = wallPartsAt(instantMs, to);
  const tokens: Record<string, string> = {
    YYYY: String(parts.year).padStart(4, '0'),
    MM: String(parts.month).padStart(2, '0'),
    DD: String(parts.day).padStart(2, '0'),
    HH: String(parts.hour).padStart(2, '0'),
    mm: String(parts.minute).padStart(2, '0'),
    ss: String(parts.second).padStart(2, '0'),
  };
  const template = typeof format === 'string' && format.trim() ? format : 'YYYY-MM-DD HH:mm';
  return template.replace(/YYYY|MM|DD|HH|mm|ss/g, (token) => tokens[token] ?? token);
}
