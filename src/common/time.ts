/**
 * Clinic time helpers. Healora stores every timestamp in UTC and treats schedules as
 * Philippine Standard Time (UTC+8, no daylight saving) — NFR-4.5.
 */
export const CLINIC_OFFSET_MINUTES = 8 * 60;
const OFFSET_MS = CLINIC_OFFSET_MINUTES * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** "YYYY-MM-DD" of the given instant in clinic time. */
export function clinicDateString(date: Date = new Date()): string {
  return new Date(date.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

/** "HH:mm" of the given instant in clinic time. */
export function clinicTimeString(date: Date): string {
  return new Date(date.getTime() + OFFSET_MS).toISOString().slice(11, 16);
}

/** Day of week (0 = Sunday) of a "YYYY-MM-DD" clinic date. */
export function dayOfWeek(dateStr: string): number {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay();
}

/** UTC instant for a clinic-local date and "HH:mm" time. */
export function clinicDateTimeToUtc(dateStr: string, time: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh, mm) - OFFSET_MS);
}

/** [start, end) UTC range covering a whole clinic-local day. */
export function clinicDayRange(dateStr: string): { start: Date; end: Date } {
  const start = clinicDateTimeToUtc(dateStr, '00:00');
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

/** Value for a Prisma @db.Date column from "YYYY-MM-DD". */
export function dateOnly(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00Z`);
}

export function addDays(dateStr: string, days: number): string {
  return new Date(new Date(`${dateStr}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

export function minutesOf(time: string): number {
  const [hh, mm] = time.split(':').map(Number);
  return hh * 60 + mm;
}

export function timeOf(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export function isValidDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
}

/** Human-readable clinic date/time, e.g. "Mon, 14 Dec 2026, 9:30 AM". */
export function formatClinicDateTime(date: Date): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}
