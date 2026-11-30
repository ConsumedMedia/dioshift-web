/*
 * Admin date and number formatting. Every date and time in the admin is shown
 * in America/New_York, whatever the server's or browser's time zone.
 */

export const ADMIN_TIME_ZONE = "America/New_York";

const dateFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: ADMIN_TIME_ZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
});

const dateTimeFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: ADMIN_TIME_ZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const ymdFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: ADMIN_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const toDate = (value: string | Date) => (value instanceof Date ? value : new Date(value));

/** "Nov 27, 2026" */
export function formatDate(value: string | Date | null | undefined): string {
  return value ? dateFmt.format(toDate(value)) : "";
}

/** "Nov 27, 2026, 3:04 PM ET" */
export function formatDateTime(value: string | Date | null | undefined): string {
  return value ? `${dateTimeFmt.format(toDate(value))} ET` : "";
}

/** "2026-11-27" in New York. */
export function ymdInNewYork(value: string | Date): string {
  return ymdFmt.format(toDate(value));
}

/** Today's date in New York, "2026-11-27". */
export function todayInNewYork(now: Date = new Date()): string {
  return ymdInNewYork(now);
}

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written as YYYY-MM-DD. */
export function isYmd(value: string): boolean {
  const m = YMD.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

const hourFmt = new Intl.DateTimeFormat("en-US", { timeZone: ADMIN_TIME_ZONE, hour: "numeric", hourCycle: "h23" });

/** Midnight at the start of a New York date (YYYY-MM-DD), as an instant. Handles EST and EDT. */
export function startOfDayInNewYork(ymd: string): Date {
  const m = YMD.exec(ymd);
  if (!m) throw new Error(`Not a date: ${ymd}`);
  // New York is UTC-5 (EST) or UTC-4 (EDT): midnight there is 04:00 or 05:00 UTC.
  for (const offset of [5, 4]) {
    const candidate = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], offset));
    if (ymdInNewYork(candidate) === ymd && Number(hourFmt.format(candidate)) === 0) return candidate;
  }
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 5));
}

/** "just now", "5m ago", "3h ago", "2d ago", then the date. */
export function timeAgo(value: string | Date, now: Date = new Date()): string {
  const seconds = Math.round((now.getTime() - toDate(value).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(value);
}

/**
 * Weekdays (Mon to Fri) after `from`'s New York date, up to and including
 * `now`'s. Paid Monday, checked Thursday: 3. Holidays are not skipped.
 */
export function businessDaysSince(from: string | Date, now: Date = new Date()): number {
  const start = new Date(`${ymdInNewYork(from)}T00:00:00Z`);
  const end = new Date(`${ymdInNewYork(now)}T00:00:00Z`);
  let count = 0;
  for (const day = new Date(start); day < end; ) {
    day.setUTCDate(day.getUTCDate() + 1);
    const weekday = day.getUTCDay();
    if (weekday !== 0 && weekday !== 6) count++;
  }
  return count;
}

/** 375000 -> "$3,750". Cents in, whole dollars out when there are no cents. */
export function formatCents(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

/** 150000 -> "150,000" */
export function formatCount(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}
