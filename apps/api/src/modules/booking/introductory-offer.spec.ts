import { Prisma } from '@prisma/client';
import {
  applyIntroductoryOffer,
  IntroductoryOfferUsedError,
  mayUseIntroductoryOffer,
  redeemIntroductoryOffer,
} from './introductory-offer';

function weekly(dates: string[]) {
  const lessons = dates.map((date) => ({
    startAt: `${date}T17:00:00.000Z`,
    endAt: `${date}T18:00:00.000Z`,
    billingDate: date,
    priceMinor: 4500,
    taxMinor: 500,
  }));
  const pricing = lessons.map((lesson) => ({
    startAt: lesson.startAt,
    billingDate: lesson.billingDate,
    pricingVersion: lesson.billingDate,
    snapshot: {
      tutorRateMinor: 3500,
      organizationMarginMinor: 500,
      subjectMarginMinor: 0,
      discountMinor: 0,
      familySubtotalMinor: 4000,
      taxMinor: 500,
    },
  }));
  return { lessons, pricing };
}

describe('first recurring lesson free', () => {
  it('discounts only the first actual occurrence and retains tutor pricing provenance', () => {
    const lessons = ['2027-01-05', '2027-01-12'].map((date) => ({
      startAt: `${date}T17:00:00.000Z`,
      endAt: `${date}T18:00:00.000Z`,
      billingDate: date,
      priceMinor: 4500,
      taxMinor: 500,
    }));
    const pricing = lessons.map((lesson) => ({
      startAt: lesson.startAt,
      billingDate: lesson.billingDate,
      pricingVersion: lesson.billingDate,
      snapshot: {
        tutorRateMinor: 3500,
        organizationMarginMinor: 500,
        subjectMarginMinor: 0,
        discountMinor: 0,
        familySubtotalMinor: 4000,
        taxMinor: 500,
      },
    }));

    const result = applyIntroductoryOffer(
      'first_recurring_lesson_free',
      lessons,
      pricing,
    );

    expect(result.lessons).toEqual([
      expect.objectContaining({ priceMinor: 0, introductoryDiscountMinor: 4500 }),
      expect.objectContaining({ priceMinor: 4500 }),
    ]);
    expect(result.offer).toEqual({
      type: 'first_recurring_lesson_free',
      lessonStartAt: lessons[0]!.startAt,
      discountMinor: 4500,
      freeLessonCount: 1,
    });
    expect(result.pricing[0]!.snapshot).toMatchObject({
      tutorRateMinor: 3500,
      familySubtotalMinor: 0,
      taxMinor: 0,
    });
  });

  it('is unavailable after the learner has redeemed any offer for the subject', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'redemption' });
    await expect(
      mayUseIntroductoryOffer(
        { tutoringIntroductoryOfferRedemption: { findFirst } } as never,
        { orgId: 'org', learnerProfileId: 'learner', subjectId: 'math' },
      ),
    ).resolves.toBe(false);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orgId: 'org', learnerProfileId: 'learner', subjectId: 'math' },
      }),
    );
  });
});

describe('first week free', () => {
  it('frees at most two lessons that start within 7 days of the first', () => {
    // Three lessons a week: Monday, Wednesday, Friday, then next Monday.
    const { lessons, pricing } = weekly([
      '2027-01-04',
      '2027-01-06',
      '2027-01-08',
      '2027-01-11',
    ]);
    const result = applyIntroductoryOffer('first_week_free', lessons, pricing);
    expect(result.lessons.map((lesson) => lesson.priceMinor)).toEqual([0, 0, 4500, 4500]);
    expect(result.offer).toEqual({
      type: 'first_week_free',
      lessonStartAt: lessons[0]!.startAt,
      discountMinor: 9000,
      freeLessonCount: 2,
    });
    // The tutor's rate stays in every snapshot, so their pay is unchanged.
    expect(result.pricing.map((entry) => entry.snapshot.tutorRateMinor)).toEqual([
      3500, 3500, 3500, 3500,
    ]);
  });

  it('frees only the first lesson of a weekly class, since the next is 7 days later', () => {
    const { lessons, pricing } = weekly(['2027-01-04', '2027-01-11']);
    const result = applyIntroductoryOffer('first_week_free', lessons, pricing);
    expect(result.lessons.map((lesson) => lesson.priceMinor)).toEqual([0, 4500]);
    expect(result.offer.freeLessonCount).toBe(1);
  });
});

describe('redeeming an offer', () => {
  it('reports a second redemption for the learner and subject as already used', async () => {
    const create = jest.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      redeemIntroductoryOffer(
        { tutoringIntroductoryOfferRedemption: { create } } as never,
        {
          orgId: 'org',
          learnerProfileId: 'learner',
          subjectId: 'math',
          tutorProfileId: 'tutor',
          enrollmentId: 'enrollment',
          offer: {
            type: 'first_week_free',
            lessonStartAt: '2027-01-04T17:00:00.000Z',
            discountMinor: 9000,
          },
        },
      ),
    ).rejects.toBeInstanceOf(IntroductoryOfferUsedError);
  });
});
