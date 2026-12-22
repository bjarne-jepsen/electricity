export const FIFTEEN_MIN_MS = 15 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;

export interface CopenhagenTimeParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  /** YYYY-MM-DD in Europe/Copenhagen */
  localDate: string;
}

const copenhagenFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Copenhagen',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function getCopenhagenParts(utcMs: number): CopenhagenTimeParts {
  const parts = copenhagenFormatter.formatToParts(new Date(utcMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;

  for (const part of parts) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
    else if (part.type === 'hour') hour = Number(part.value) % 24;
    else if (part.type === 'minute') minute = Number(part.value);
  }

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');

  return {
    year,
    month,
    day,
    hour,
    minute,
    localDate: `${year}-${mm}-${dd}`,
  };
}

export function floorTo15MinUtc(utcMs: number): number {
  return Math.floor(utcMs / FIFTEEN_MIN_MS) * FIFTEEN_MIN_MS;
}

/**
 * Parses an ISO timestamp from Energi Data Service (which may omit the trailing 'Z' on TimeUTC).
 */
export function parseUtcTimestamp(iso: string): number {
  const trimmed = iso.trim();
  const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(trimmed);
  return Date.parse(hasZone ? trimmed : `${trimmed}Z`);
}

export function formatLocalTime(utcMs: number): string {
  const p = getCopenhagenParts(utcMs);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

export function formatLocalDate(utcMs: number): string {
  const p = getCopenhagenParts(utcMs);
  return `${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')}`;
}

export function formatLocalDateTime(utcMs: number): string {
  const p = getCopenhagenParts(utcMs);
  return `${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/** "i går", "i dag" or "i morgen", or the date when it is further away. */
export function formatRelativeDay(utcMs: number, nowUtcMs: number): string {
  const { localDate } = getCopenhagenParts(utcMs);
  const dayOffsets: [number, string][] = [[0, 'i dag'], [1, 'i morgen'], [-1, 'i går']];
  for (const [offset, label] of dayOffsets) {
    if (localDate === getCopenhagenParts(nowUtcMs + offset * 24 * HOUR_MS).localDate) return label;
  }
  return formatLocalDate(utcMs);
}

/**
 * Converts a Europe/Copenhagen wall-clock date+hour into a UTC timestamp (first occurrence on DST fall-back).
 */
export function copenhagenWallClockToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute = 0,
): number {
  // Initial guess assuming CET (+01:00)
  let guess = Date.UTC(year, month - 1, day, hour - 1, minute);
  const check = getCopenhagenParts(guess);
  const diffHours = hour - check.hour;
  if (diffHours === 1 || diffHours === -23) {
    // Actually CEST (+02:00)
    guess -= HOUR_MS;
  } else if (diffHours === -1 || diffHours === 23) {
    guess += HOUR_MS;
  }
  return guess;
}
