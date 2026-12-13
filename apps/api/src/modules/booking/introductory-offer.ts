import type { Prisma, PrismaClient } from '@prisma/client';
import type { BookingLessonVM, IntroductoryOfferQuoteVM } from '@iconicedu/shared-types';
import {
  familyPayableMinor,
  retaxSnapshot,
} from '@iconicedu/api/modules/billing/effective-lesson-quote';
import type { LessonPricingProvenance } from './weekly-slot-pricing';

type RedemptionReader =
  | Pick<PrismaClient, 'tutoringIntroductoryOfferRedemption'>
  | Prisma.TransactionClient;

export async function mayUseFirstRecurringLessonFree(
  reader: RedemptionReader,
  input: { orgId: string; learnerProfileId: string; subjectId: string },
) {
  return !(await reader.tutoringIntroductoryOfferRedemption.findFirst({
    where: {
      ...input,
      offerType: 'first_recurring_lesson_free',
    },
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
}

/** Applies an academy-funded discount to the first actual recurring occurrence. */
export function applyFirstRecurringLessonFree(
  lessons: BookingLessonVM[],
  pricing: LessonPricingProvenance[],
): {
  lessons: BookingLessonVM[];
  pricing: LessonPricingProvenance[];
  offer: IntroductoryOfferQuoteVM;
} {
  const [first] = lessons;
  const provenance = pricing.find((entry) => entry.startAt === first?.startAt);
  if (!first || !provenance) throw new RangeError('A priced first lesson is required');
  // Family-facing savings include tax that disappears when the subtotal is zero.
  const discountMinor = first.priceMinor;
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
  return {
    lessons: lessons.map((lesson, index) =>
      index === 0
        ? {
            ...lesson,
            priceMinor: familyPayableMinor(snapshot),
            taxMinor: undefined,
            introductoryDiscountMinor: discountMinor,
          }
        : lesson,
    ),
    pricing: pricing.map((entry) =>
      entry.startAt === first.startAt ? { ...entry, snapshot } : entry,
    ),
    offer: {
      type: 'first_recurring_lesson_free',
      lessonStartAt: first.startAt,
      discountMinor,
    },
  };
}
