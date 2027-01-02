import { describe, expect, it } from 'vitest';
import { LESSON_CREDIT_SAFETY_COPY } from './family-billing';
import {
  formatCalendarDate,
  INTRODUCTORY_GUARANTEE_COPY,
  LATE_CANCEL_ALLOWANCE_COPY,
} from './lesson-changes';

// Web and mobile show this wording, so a change here changes what families are promised.
describe('lesson credit safety copy (#367)', () => {
  it('states the booking’s own cutoff', () => {
    expect([0, 1, 24, 48].map(LESSON_CREDIT_SAFETY_COPY.cancellation)).toEqual([
      'Cancel before the lesson starts to return its reserved credit to your available balance.',
      'Cancel more than 1 hour before a lesson to return its reserved credit to your available balance.',
      'Cancel more than 24 hours before a lesson to return its reserved credit to your available balance.',
      'Cancel more than 48 hours before a lesson to return its reserved credit to your available balance.',
    ]);
  });

  it('promises refunds for paid credit only', () => {
    expect(LESSON_CREDIT_SAFETY_COPY).toMatchObject({
      neverExpires: 'Never expires.',
      refund: 'You can request a refund of unused available paid credit.',
      promotion: 'Promotional credit is not refundable.',
    });
  });
});

describe('late-cancel allowance copy (#370)', () => {
  it('says a forgiven cancellation is free, with the make-up date when there is one', () => {
    expect(LATE_CANCEL_ALLOWANCE_COPY.preview('Jan 24')).toContain(
      'You won’t be charged, and you can pick a make-up time until Jan 24.',
    );
    expect(LATE_CANCEL_ALLOWANCE_COPY.preview(null)).not.toContain('make-up');
    expect(LATE_CANCEL_ALLOWANCE_COPY.available('Jan 10', 'Jan 24')).toContain(
      'If you don’t, nothing is charged.',
    );
  });

  it('counts the allowance in the booking terms', () => {
    expect(LATE_CANCEL_ALLOWANCE_COPY.terms(1)).toContain(
      'one late cancellation per class each month is not charged',
    );
    expect(LATE_CANCEL_ALLOWANCE_COPY.terms(3)).toContain(
      '3 late cancellations per class each month are not charged',
    );
  });

  it('shows a calendar date as that date in every timezone', () => {
    expect(formatCalendarDate('2027-01-24')).toBe('Jan 24');
  });
});

describe('introductory guarantee copy (ADR-017)', () => {
  it('never claims a refund was requested when it was not', () => {
    const { consequence, done } = INTRODUCTORY_GUARANTEE_COPY;
    expect(consequence(null)).toContain('nothing to pay');
    expect(consequence('$45.00')).toContain('refund $45.00');
    expect(done(null, false)).toContain('nothing to pay');
    expect(done('$45.00', true)).toContain('$45.00 refund request was sent');
    expect(done('$45.00', false)).toContain('you can request a refund from Billing');
  });
});
