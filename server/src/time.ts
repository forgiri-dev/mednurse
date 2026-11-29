/** IST helpers. India has no daylight saving, so a fixed +05:30 offset is exact. */

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const IST_OFFSET = 330 * MINUTE;

export interface IstParts {
  year: number;
  month: number; // 1-12
  day: number;
  hours: number;
  minutes: number;
  dateKey: string; // YYYY-MM-DD
}

export function istParts(ts: number): IstParts {
  const d = new Date(ts + IST_OFFSET);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return {
    year, month, day,
    hours: d.getUTCHours(),
    minutes: d.getUTCMinutes(),
    dateKey: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

/** Epoch ms of 00:00 IST on the day containing `ts`. */
export function istDayStart(ts: number): number {
  const p = istParts(ts);
  return Date.UTC(p.year, p.month - 1, p.day) - IST_OFFSET;
}

/** Epoch ms of "HH:MM" IST on the day that starts at `dayStart`. */
export function atIstTime(dayStart: number, hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return dayStart + h * HOUR + (m || 0) * MINUTE;
}

export function isValidTime(hhmm: string): boolean {
  return /^([01]?\d|2[0-3]):[0-5]\d$/.test(hhmm);
}

/** Normalise "8:0" or "8:00" to "08:00". */
export function normalizeTime(hhmm: string): string {
  const [h, m] = hhmm.trim().split(':').map(Number);
  return `${String(h).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`;
}
