import {
  readTutorBookingTerms,
  readTutorBookingTermsForTutors,
} from './tutor-booking-terms';

const offering = {
  defaultPaymentOption: 'lesson_credit',
  trialEnabled: true,
  trialPriceMinor: 0n,
  introductoryOffer: 'none',
  effectiveFrom: new Date('2026-01-01'),
} as never;

describe('tutor booking terms', () => {
  it('uses tutor-and-subject terms ahead of the class offering', async () => {
    const reader = {
      tutorBookingTerm: {
        findFirst: jest.fn().mockResolvedValue({
          paymentOption: 'pay_after',
          trialEnabled: false,
          trialPriceMinor: null,
          introductoryOffer: 'first_recurring_lesson_free',
          effectiveFrom: new Date('2026-12-01'),
        }),
      },
    } as never;
    await expect(
      readTutorBookingTerms(reader, {
        orgId: 'org',
        tutorProfileId: 'tutor',
        subjectId: 'subject',
        onDate: new Date('2026-12-12'),
        offering,
      }),
    ).resolves.toMatchObject({
      paymentOption: 'pay_after',
      trialEnabled: false,
      inherited: false,
    });
  });

  it('inherits academy terms for tutors without an override', async () => {
    const reader = {
      tutorBookingTerm: { findFirst: jest.fn().mockResolvedValue(null) },
    } as never;
    await expect(
      readTutorBookingTerms(reader, {
        orgId: 'org',
        tutorProfileId: 'tutor',
        subjectId: 'subject',
        onDate: new Date('2026-12-12'),
        offering,
      }),
    ).resolves.toMatchObject({
      paymentOption: 'lesson_credit',
      trialEnabled: true,
      trialPriceMinor: 0,
      inherited: true,
    });
  });

  it('resolves many tutors with one query', async () => {
    const reader = {
      tutorBookingTerm: {
        findMany: jest.fn().mockResolvedValue([
          {
            tutorProfileId: 'tutor-b',
            paymentOption: 'pay_after',
            trialEnabled: true,
            trialPriceMinor: 1500n,
            introductoryOffer: 'none',
            effectiveFrom: new Date('2026-12-01'),
          },
        ]),
      },
    } as never;
    const terms = await readTutorBookingTermsForTutors(reader, {
      orgId: 'org',
      tutorProfileIds: ['tutor-a', 'tutor-b'],
      subjectId: 'subject',
      onDate: new Date('2026-12-12'),
      offering,
    });
    expect(terms.get('tutor-a')).toMatchObject({ inherited: true });
    expect(terms.get('tutor-b')).toMatchObject({
      paymentOption: 'pay_after',
      trialPriceMinor: 1500,
      inherited: false,
    });
  });
});
