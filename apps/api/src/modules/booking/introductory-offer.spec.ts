import {
  applyFirstRecurringLessonFree,
  mayUseFirstRecurringLessonFree,
} from './introductory-offer';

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

    const result = applyFirstRecurringLessonFree(lessons, pricing);

    expect(result.lessons).toEqual([
      expect.objectContaining({ priceMinor: 0, introductoryDiscountMinor: 4500 }),
      expect.objectContaining({ priceMinor: 4500 }),
    ]);
    expect(result.offer).toEqual({
      type: 'first_recurring_lesson_free',
      lessonStartAt: lessons[0]!.startAt,
      discountMinor: 4500,
    });
    expect(result.pricing[0]!.snapshot).toMatchObject({
      tutorRateMinor: 3500,
      familySubtotalMinor: 0,
      taxMinor: 0,
    });
  });

  it('is unavailable after the learner has redeemed it for the subject', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'redemption' });
    await expect(
      mayUseFirstRecurringLessonFree(
        { tutoringIntroductoryOfferRedemption: { findFirst } } as never,
        { orgId: 'org', learnerProfileId: 'learner', subjectId: 'math' },
      ),
    ).resolves.toBe(false);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          offerType: 'first_recurring_lesson_free',
          learnerProfileId: 'learner',
          subjectId: 'math',
        }),
      }),
    );
  });
});
