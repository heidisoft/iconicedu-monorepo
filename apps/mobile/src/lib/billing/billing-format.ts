import type { WeekdayVM } from '@iconicedu/shared-types';

/** Integer minor units as money, e.g. 4500 USD → "$45.00". */
export function formatMinor(amountMinor: number, currency: string) {
  try {
    const formatter = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(amountMinor / 10 ** digits);
  } catch {
    return `${(amountMinor / 100).toFixed(2)} ${currency}`;
  }
}

/** Parses an amount typed in major units into minor units; null when not a valid amount. */
export function parseMajorToMinor(value: string, currency: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(trimmed)) return null;
  let digits = 2;
  try {
    digits =
      new Intl.NumberFormat(undefined, { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2;
  } catch {
    // Unknown currency code: assume two minor digits.
  }
  const [whole, fraction = ''] = trimmed.split('.');
  if (fraction.length > digits) return null;
  return Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, '0') || 0);
}

/** Monday of the week containing `date`, as YYYY-MM-DD. */
/**
 * Where a booking search starts: `date`'s day on this device, as YYYY-MM-DD. A
 * search covers the 7 days from there, so it never opens on a week that is mostly over.
 */
export function searchStartOf(date: Date) {
  const day = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  return day.toISOString().slice(0, 10);
}

/** "Dec 15 – Dec 21": the 7 days a search starting on `start` covers. */
export function sevenDaysLabel(start: string) {
  const label = (offset: number) => {
    const day = new Date(`${start}T12:00:00Z`);
    day.setUTCDate(day.getUTCDate() + offset);
    return day.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
  };
  return `${label(0)} – ${label(6)}`;
}

export function addWeeks(weekStart: string, weeks: number) {
  const day = new Date(`${weekStart}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + weeks * 7);
  return day.toISOString().slice(0, 10);
}

const WEEKDAY_NAMES: Record<WeekdayVM, string> = {
  MO: 'Mondays',
  TU: 'Tuesdays',
  WE: 'Wednesdays',
  TH: 'Thursdays',
  FR: 'Fridays',
  SA: 'Saturdays',
  SU: 'Sundays',
};

/** "Mondays at 5:00 PM" from a weekday and a local HH:mm time. */
export function weeklyLabel(weekday: WeekdayVM, localTime: string) {
  const [hours, minutes] = localTime.split(':').map(Number) as [number, number];
  const period = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${WEEKDAY_NAMES[weekday]} at ${hour12}:${String(minutes).padStart(2, '0')} ${period}`;
}

/** "Every Monday at 5:00 PM" for a lesson start, on the clock of `timeZone`. */
export function everyWeekLabel(startAt: string, timeZone: string) {
  const start = new Date(startAt);
  const day = start.toLocaleDateString('en-US', { weekday: 'long', timeZone });
  const time = start.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  });
  return `Every ${day} at ${time}`;
}

/** A lesson's day, e.g. "Tue, Jan 5". */
export function lessonDateLabel(startAt: string, timeZone: string) {
  return new Date(startAt).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone,
  });
}

/** The web app page payment returns to; the API only accepts web app paths. */
export function webReturnPath(orgSlug: string, page: 'billing' | 'book') {
  return `/${encodeURIComponent(orgSlug)}/${page}`;
}

export function webAppUrl(path: string) {
  const base = (
    process.env.EXPO_PUBLIC_WEB_URL?.trim() || 'http://localhost:3000'
  ).replace(/\/+$/, '');
  return `${base}${path}`;
}

/** A fresh idempotency key for one booking action. */
export function operationKey(prefix: string) {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}:${random}`;
}
