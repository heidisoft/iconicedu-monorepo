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
export function weekStartOf(date: Date) {
  const day = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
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
