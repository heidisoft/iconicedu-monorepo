type BookingEntry = {
  fromSignup?: boolean;
  /** A tutor's own link code (ADR-032): Book a class starts narrowed to that tutor. */
  tutorCode?: string | null;
};

/** The booking page, to start a new booking. */
export function bookingPath(orgSlug: string, entry: BookingEntry = {}) {
  const query = new URLSearchParams();
  if (entry.fromSignup) query.set('from', 'signup');
  if (entry.tutorCode) query.set('tutor', entry.tutorCode);
  return `/${orgSlug}/book${query.size ? `?${query}` : ''}`;
}

/** What a booking keeps in the address; everything else belonged to the page underneath. */
const KEPT = ['from', 'subject', 'hold', 'checkout', 'card', 'tutor'];

/**
 * Booking used to open over any page as `?booking=1`. Those addresses are still in
 * bookmarks and in Stripe pages opened before the change, so they lead to the same
 * booking on its own page. Null when `url` is not one of them.
 */
export function movedBookingPath(url: {
  pathname: string;
  searchParams: URLSearchParams;
}) {
  if (!url.searchParams.has('booking')) return null;
  const [, orgSlug, page] = url.pathname.split('/');
  if (!orgSlug || orgSlug === 'api') return null;
  const query = new URLSearchParams();
  for (const key of KEPT) {
    const value = url.searchParams.get(key);
    if (value !== null) query.set(key, value);
  }
  if (page === 'billing' && !query.has('from')) query.set('from', 'billing');
  return `/${orgSlug}/book${query.size ? `?${query}` : ''}`;
}
