/**
 * Booking opens in a dialog over the current page. The address holds its state, so a
 * refresh, the Back button and the return from Stripe all reopen the same booking.
 */
const KEYS = ['booking', 'from', 'subject', 'hold', 'checkout', 'card', 'tutor'] as const;

type BookingEntry = {
  fromSignup?: boolean;
  subjectId?: string | null;
  /** A tutor's own link code (ADR-032): Book a class starts narrowed to that tutor. */
  tutorCode?: string | null;
};

function relative(url: URL) {
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The page at `href` without a booking over it. */
export function closedBookingUrl(href: string) {
  const url = new URL(href);
  for (const key of KEYS) url.searchParams.delete(key);
  return relative(url);
}

/** The page at `href` with a new booking open over it. */
export function openBookingUrl(href: string, entry: BookingEntry = {}) {
  const url = new URL(closedBookingUrl(href), href);
  url.searchParams.set('booking', '1');
  if (entry.fromSignup) url.searchParams.set('from', 'signup');
  if (entry.subjectId) url.searchParams.set('subject', entry.subjectId);
  if (entry.tutorCode) url.searchParams.set('tutor', entry.tutorCode);
  return relative(url);
}

export function openBookingDialog(entry: BookingEntry = {}) {
  window.history.pushState(null, '', openBookingUrl(window.location.href, entry));
}

export function closeBookingDialog() {
  window.history.replaceState(null, '', closedBookingUrl(window.location.href));
}
