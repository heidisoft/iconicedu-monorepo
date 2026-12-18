import { Prisma, type PrismaClient } from '@prisma/client';
import type {
  BookingLessonVM,
  IntroductoryOfferQuoteVM,
  TutoringIntroductoryOffer,
} from '@iconicedu/shared-types';
import {
  familyPayableMinor,
  retaxSnapshot,
} from '@iconicedu/api/modules/billing/effective-lesson-quote';
import type { LessonPricingProvenance } from './weekly-slot-pricing';

type RedemptionReader =
  | Pick<PrismaClient, 'tutoringIntroductoryOfferRedemption'>
  | Prisma.TransactionClient;

const DAY_MS = 86_400_000;
/** `first_week_free`: lessons in the enrollment's first 7 days, at most this many. */
export const FIRST_WEEK_FREE_MAX_LESSONS = 2;

/** Raised when the learner already redeemed an introductory offer for the subject. */
export class IntroductoryOfferUsedError extends Error {
  constructor() {
    super('This learner has already used an introductory offer for this subject.');
  }
}

/**
 * One introductory offer per organization, learner and subject, of any type
 * (ADR-017): a learner who had the first lesson free can't later get a free week.
 */
export async function mayUseIntroductoryOffer(
  reader: RedemptionReader,
  input: { orgId: string; learnerProfileId: string; subjectId: string },
) {
  return !(await reader.tutoringIntroductoryOfferRedemption.findFirst({
    where: input,
    select: { id: true },
  }));
}

export async function redeemIntroductoryOffer(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    learnerProfileId: string;
    subjectId: string;
    tutorProfileId: string;
    enrollmentId: string;
    offer: IntroductoryOfferQuoteVM | null;
  },
) {
  if (!input.offer) return;
  try {
    await tx.tutoringIntroductoryOfferRedemption.create({
      data: {
        orgId: input.orgId,
        learnerProfileId: input.learnerProfileId,
        subjectId: input.subjectId,
        tutorProfileId: input.tutorProfileId,
        enrollmentId: input.enrollmentId,
        offerType: input.offer.type,
        lessonStartAt: new Date(input.offer.lessonStartAt),
        discountMinor: BigInt(input.offer.discountMinor),
      },
    });
  } catch (caught) {
    if (caught instanceof Prisma.PrismaClientKnownRequestError && caught.code === 'P2002')
      throw new IntroductoryOfferUsedError();
    throw caught;
  }
}

/** The lessons an offer makes free: indexes into the quoted lessons, in order. */
export function freeLessonIndexes(
  type: Exclude<TutoringIntroductoryOffer, 'none'>,
  lessons: readonly BookingLessonVM[],
): number[] {
  const [first] = lessons;
  if (!first) return [];
  if (type === 'first_recurring_lesson_free') return [0];
  const weekEnds = Date.parse(first.startAt) + 7 * DAY_MS;
  return lessons
    .map((lesson, index) => ({ index, start: Date.parse(lesson.startAt) }))
    .filter((lesson) => lesson.start < weekEnds)
    .slice(0, FIRST_WEEK_FREE_MAX_LESSONS)
    .map((lesson) => lesson.index);
}

/**
 * Applies an academy-funded introductory offer to the first actual recurring
 * occurrences. The tutor's rate stays in each snapshot, so their pay is unchanged.
 */
export function applyIntroductoryOffer(
  type: Exclude<TutoringIntroductoryOffer, 'none'>,
  lessons: BookingLessonVM[],
  pricing: LessonPricingProvenance[],
): {
  lessons: BookingLessonVM[];
  pricing: LessonPricingProvenance[];
  offer: IntroductoryOfferQuoteVM;
} {
  const free = new Set(freeLessonIndexes(type, lessons));
  if (free.size === 0) throw new RangeError('A priced first lesson is required');
  const nextLessons = [...lessons];
  const nextPricing = [...pricing];
  let discountMinor = 0;
  for (const index of free) {
    const lesson = lessons[index]!;
    const at = pricing.findIndex((entry) => entry.startAt === lesson.startAt);
    if (at < 0) throw new RangeError('A priced first lesson is required');
    const provenance = pricing[at]!;
    const snapshot = {
      ...retaxSnapshot({
        ...provenance.snapshot,
        discountMinor:
          provenance.snapshot.discountMinor + provenance.snapshot.familySubtotalMinor,
        familySubtotalMinor: 0,
      }),
      // A zero taxable subtotal cannot carry tax, including legacy snapshots that
      // predate the tax-rate inputs used by retaxSnapshot.
      taxMinor: 0,
    };
    // Family-facing savings include tax that disappears when the subtotal is zero.
    discountMinor += lesson.priceMinor;
    nextLessons[index] = {
      ...lesson,
      priceMinor: familyPayableMinor(snapshot),
      taxMinor: undefined,
      // The lesson is free: the introductory offer is the whole saving shown.
      offerDiscountMinor: undefined,
      introductoryDiscountMinor: lesson.priceMinor,
    };
    nextPricing[at] = { ...provenance, snapshot };
  }
  return {
    lessons: nextLessons,
    pricing: nextPricing,
    offer: {
      type,
      lessonStartAt: lessons[0]!.startAt,
      discountMinor,
      freeLessonCount: free.size,
    },
  };
}
