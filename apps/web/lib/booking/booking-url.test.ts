import { describe, expect, it } from 'vitest';
import { bookingPath, movedBookingPath } from './booking-url';

describe('bookingPath', () => {
  it('opens the booking page, continuing from sign-up with a tutor’s code', () => {
    expect(bookingPath('i')).toBe('/i/book');
    expect(bookingPath('i', { fromSignup: true, tutorCode: 'ABC' })).toBe(
      '/i/book?from=signup&tutor=ABC',
    );
  });
});

describe('movedBookingPath', () => {
  const moved = (path: string) => movedBookingPath(new URL(path, 'https://x.test'));

  it('leads an old pop-up address to the same booking on its own page', () => {
    expect(moved('/i/class-schedule?view=week&booking=1&subject=math')).toBe(
      '/i/book?subject=math',
    );
    expect(moved('/i?booking=1&from=signup&hold=h&checkout=success')).toBe(
      '/i/book?from=signup&hold=h&checkout=success',
    );
  });

  it('remembers it came from Billing, for the way back', () => {
    expect(moved('/i/billing?booking=1')).toBe('/i/book?from=billing');
  });

  it('leaves every other address alone', () => {
    expect(moved('/i/billing')).toBeNull();
    expect(moved('/api/x?booking=1')).toBeNull();
    expect(moved('/?booking=1')).toBeNull();
  });
});
