import { expect, it } from 'vitest';
import { closedBookingUrl, openBookingUrl } from './booking-dialog-url';

it('opens booking over the current page and keeps that page', () => {
  expect(
    openBookingUrl('https://x.test/i/class-schedule?view=week', { subjectId: 'math' }),
  ).toBe('/i/class-schedule?view=week&booking=1&subject=math');
});

it('starts afresh, without an earlier hold or payment result', () => {
  expect(
    openBookingUrl('https://x.test/i?booking=1&hold=h&checkout=cancelled', {
      fromSignup: true,
    }),
  ).toBe('/i?booking=1&from=signup');
});

it('closes back to the page underneath', () => {
  expect(closedBookingUrl('https://x.test/i?view=week&booking=1&hold=h')).toBe(
    '/i?view=week',
  );
});
