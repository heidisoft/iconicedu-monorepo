import type { BookingLessonVM } from '@iconicedu/shared-types';
import {
  bookingHorizonEnd,
  estimatePayAfter,
  firstOfMonth,
  LESSON_CREDIT_TERMS_DOCUMENT_VERSION,
  lessonCreditTermsOf,
  PAY_AFTER_TERMS_DOCUMENT_VERSION,
  payAfterTermsOf,
  quoteFirstPurchaseOptions,
} from './booking-quote';

// Weekly Tuesday lessons from 22 Dec 2026: two in December, four in January.
const lessons: BookingLessonVM[] = [
  '2026-12-22',
  '2026-12-29',
  '2027-01-05',
  '2027-01-12',
  '2027-01-19',
  '2027-01-26',
].map((date, index) => ({
  startAt: `${date}T17:00:00.000Z`,
  endAt: `${date}T18:00:00.000Z`,
  billingDate: date,
  priceMinor: index < 3 ? 4500 : 5000,
}));

const offering = {
  allowedFirstPurchases: [
    'first_lesson',
    'rest_of_month',
    'this_and_next_month',
    'lesson_count',
  ],
  defaultFirstPurchase: 'rest_of_month',
  firstPurchaseLessonCount: 4,
};

describe('firstOfMonth', () => {
  it('rolls months across year boundaries', () => {
    expect(firstOfMonth('2026-12-22')).toBe('2026-12-01');
    expect(firstOfMonth('2026-12-22', 1)).toBe('2027-01-01');
    expect(firstOfMonth('2026-11-30', 2)).toBe('2027-01-01');
  });
});

describe('lessonCreditTermsOf', () => {
  it('versions the actual cancellation cutoff with the credit protections', () => {
    const terms = lessonCreditTermsOf({ cancellationCutoffHours: 24 });

    expect(terms).toMatchObject({
      documentVersion: LESSON_CREDIT_TERMS_DOCUMENT_VERSION,
      cancellationCutoffHours: 24,
      paidCreditRefundableWhenUnused: true,
      promotionalCreditRefundable: false,
      creditExpires: false,
    });
    expect(terms.version).toMatch(/^[0-9a-f]{64}$/);
    expect(lessonCreditTermsOf({ cancellationCutoffHours: 24 }).version).toBe(
      terms.version,
    );
    expect(lessonCreditTermsOf({ cancellationCutoffHours: 12 }).version).not.toBe(
      terms.version,
    );
  });
});

describe('bookingHorizonEnd', () => {
  it('extends a short horizon to the end of next month in the billing timezone', () => {
    const end = bookingHorizonEnd('2026-12-22T17:00:00.000Z', 2, 'America/New_York');
    expect(end.toISOString()).toBe('2027-02-01T04:59:59.999Z');
  });

  it('keeps a longer offering horizon', () => {
    const end = bookingHorizonEnd('2026-12-22T17:00:00.000Z', 12, 'UTC');
    expect(end.toISOString()).toBe('2027-03-16T17:00:00.000Z');
  });
});

describe('quoteFirstPurchaseOptions', () => {
  it('prices every allowed option from the server-side lessons', () => {
    const options = quoteFirstPurchaseOptions(lessons, offering, 0);
    expect(
      options.map(({ option, lessonCount, chargeTodayMinor, isDefault }) => [
        option,
        lessonCount,
        chargeTodayMinor,
        isDefault,
      ]),
    ).toEqual([
      ['first_lesson', 1, 4500, false],
      ['rest_of_month', 2, 9000, true],
      ['this_and_next_month', 6, 28500, false],
      ['lesson_count', 4, 18500, false],
    ]);
  });

  it('nets existing family credit so the family only pays what credit does not cover', () => {
    const [firstLesson, restOfMonth] = quoteFirstPurchaseOptions(lessons, offering, 6000);
    expect(firstLesson).toMatchObject({
      lessonsMinor: 4500,
      availableCreditAppliedMinor: 4500,
      chargeTodayMinor: 0,
    });
    expect(restOfMonth).toMatchObject({
      lessonsMinor: 9000,
      availableCreditAppliedMinor: 6000,
      chargeTodayMinor: 3000,
    });
  });

  it('omits a set lesson count the quoted lessons cannot fill', () => {
    const options = quoteFirstPurchaseOptions(lessons.slice(0, 3), offering, 0);
    expect(options.map((option) => option.option)).not.toContain('lesson_count');
  });

  it('records the exact funded occurrences when an eligible week is skipped', () => {
    const withClosure = lessons.filter((_, index) => index !== 1);
    const options = quoteFirstPurchaseOptions(withClosure, offering, 6000);
    expect(options.find((option) => option.option === 'rest_of_month')).toMatchObject({
      coveredLessonStarts: [lessons[0]!.startAt],
      chargeTodayMinor: 0,
      nextLessonOutsidePurchase: lessons[2],
    });
    expect(options.find((option) => option.option === 'lesson_count')).toMatchObject({
      coveredLessonStarts: withClosure.slice(0, 4).map((lesson) => lesson.startAt),
      nextLessonOutsidePurchase: withClosure[4],
    });
    expect(
      options.find((option) => option.option === 'this_and_next_month'),
    ).toMatchObject({
      nextLessonOutsidePurchase: null,
    });
  });
});

describe('estimatePayAfter', () => {
  it('estimates the first month and dates the bill after the completion cutoff', () => {
    expect(
      estimatePayAfter(lessons, { completionCutoffDays: 3, dueWindowDays: 10 }),
    ).toEqual({
      firstBillEstimateMinor: 9000,
      firstBillMonth: '2026-12',
      firstBillIssueDate: '2027-01-04',
      firstBillDueDate: '2027-01-14',
    });
  });
});

describe('payAfterTermsOf', () => {
  const policy = {
    cancellationCutoffHours: 24,
    lateCancellationBillable: true,
    noShowBillable: true,
    completionCutoffDays: 3,
    dueWindowDays: 10,
    gracePeriodDays: 7,
  };
  const estimate = estimatePayAfter(lessons, policy)!;

  it('versions the terms document together with every term shown', () => {
    const terms = payAfterTermsOf(policy, estimate);
    expect(terms).toMatchObject({
      documentVersion: PAY_AFTER_TERMS_DOCUMENT_VERSION,
      cancellationCutoffHours: 24,
      estimate,
    });
    expect(terms.version).toMatch(/^[0-9a-f]{64}$/);
    expect(payAfterTermsOf(policy, estimate).version).toBe(terms.version);
  });

  it('gives different terms a different version', () => {
    const base = payAfterTermsOf(policy, estimate).version;
    expect(
      payAfterTermsOf({ ...policy, cancellationCutoffHours: 12 }, estimate).version,
    ).not.toBe(base);
    expect(
      payAfterTermsOf(policy, { ...estimate, firstBillEstimateMinor: 1 }).version,
    ).not.toBe(base);
  });
});
