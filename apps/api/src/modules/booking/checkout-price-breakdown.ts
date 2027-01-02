import type { BookingHoldVM } from '@iconicedu/shared-types';
import type { StripePriceBreakdown } from '@iconicedu/api/modules/payments/stripe/stripe-connect.gateway';
import type { LessonPricingProvenance } from './weekly-slot-pricing';

const SCOPE_LABEL: Record<string, string> = {
  organization: 'Discount',
  subject: 'Subject discount',
  classroom: 'Class discount',
  family: 'Family discount',
};

/**
 * What a booking checkout's lessons include, for Stripe's payment page
 * (ADR-009): each discount by label, an introductory offer, the tax,
 * and any family credit that reduced the charge. Read from the hold's private
 * pricing provenance, so the amounts are the ones the quote was built from.
 */
export function bookingCheckoutBreakdown(
  quote: {
    lessons: BookingHoldVM['lessons'];
    pricing?: LessonPricingProvenance[];
  },
  option: Pick<
    BookingHoldVM['firstPurchaseOptions'][number],
    'coveredLessonStarts' | 'availableCreditAppliedMinor'
  >,
): StripePriceBreakdown {
  const covered = new Set(option.coveredLessonStarts ?? []);
  const discounts = new Map<string, number>();
  const add = (label: string, amountMinor: number) => {
    if (amountMinor > 0) discounts.set(label, (discounts.get(label) ?? 0) + amountMinor);
  };
  let taxLabel: string | null = null;
  for (const entry of quote.pricing ?? []) {
    if (!covered.has(entry.startAt)) continue;
    const { snapshot } = entry;
    let ruleMinor = 0;
    for (const discount of snapshot.discounts ?? []) {
      ruleMinor += discount.discountMinor;
      add(
        discount.label ?? SCOPE_LABEL[discount.scope] ?? 'Discount',
        discount.discountMinor,
      );
    }
    // A discount that is not a rule is the introductory offer (ADR-017).
    add('Introductory offer', snapshot.discountMinor - ruleMinor);
    if (snapshot.taxMinor) taxLabel ??= snapshot.taxLabel ?? 'Tax';
  }
  const taxMinor = quote.lessons
    .filter((lesson) => covered.has(lesson.startAt))
    .reduce((total, lesson) => total + (lesson.taxMinor ?? 0), 0);
  return {
    discounts: [...discounts].map(([label, amountMinor]) => ({ label, amountMinor })),
    taxMinor,
    taxLabel: taxMinor > 0 ? (taxLabel ?? 'Tax') : null,
    ...(option.availableCreditAppliedMinor
      ? { creditAppliedMinor: option.availableCreditAppliedMinor }
      : {}),
  };
}
