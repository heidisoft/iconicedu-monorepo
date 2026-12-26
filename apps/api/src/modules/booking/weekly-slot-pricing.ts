import type {
  BookingIntervalVM,
  BookingLessonVM,
  TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { getLocalDate } from '@iconicedu/utils';
import type { readEffectiveLessonQuotes } from '@iconicedu/api/modules/billing/tutoring-pricing-reader';
import { familyPayableMinor } from '@iconicedu/api/modules/billing/effective-lesson-quote';
import { quoteVersionOf } from './booking-quote';

type LessonQuotes = Awaited<ReturnType<typeof readEffectiveLessonQuotes>>;

export function billingDatesOf(
  lessons: readonly BookingIntervalVM[],
  billingTimezone: string,
) {
  return lessons.map((lesson) => {
    const date = getLocalDate(lesson.startAt, billingTimezone);
    if (!date) throw new RangeError('Invalid lesson time');
    return date;
  });
}

/**
 * Where one lesson's price came from: the effective rate and margin settings and
 * the arithmetic. Kept with the hold and enrollment, never shown to families, so
 * tutor pay and later bills trace back to the settings that priced the booking.
 */
export interface LessonPricingProvenance {
  startAt: string;
  billingDate: string;
  pricingVersion: string;
  snapshot: NonNullable<ReturnType<LessonQuotes['get']>>['snapshot'];
}

/**
 * Prices each lesson at the rate effective on its billing date. Returns null when
 * any lesson cannot be priced, so a slot is never offered with a partial quote.
 */
export function priceLessons(
  lessons: readonly BookingIntervalVM[],
  billingTimezone: string,
  quotes: LessonQuotes,
): { lessons: BookingLessonVM[]; pricing: LessonPricingProvenance[] } | null {
  const dates = billingDatesOf(lessons, billingTimezone);
  const priced: BookingLessonVM[] = [];
  const pricing: LessonPricingProvenance[] = [];
  for (const [index, lesson] of lessons.entries()) {
    const quote = quotes.get(dates[index]!);
    if (!quote) return null;
    const offerDiscountMinor = (quote.snapshot.discounts ?? [])
      .filter((discount) => discount.scope === 'offer')
      .reduce((total, discount) => total + discount.discountMinor, 0);
    priced.push({
      startAt: lesson.startAt,
      endAt: lesson.endAt,
      billingDate: dates[index]!,
      priceMinor: familyPayableMinor(quote.snapshot),
      ...(quote.snapshot.taxMinor ? { taxMinor: quote.snapshot.taxMinor } : {}),
      ...(offerDiscountMinor ? { offerDiscountMinor } : {}),
    });
    pricing.push({
      startAt: lesson.startAt,
      billingDate: dates[index]!,
      pricingVersion: quote.version,
      snapshot: quote.snapshot,
    });
  }
  return { lessons: priced, pricing };
}

/**
 * Fingerprint of a slot as shown to the family; holding it requires the same
 * fingerprint. It covers each lesson's pricing provenance as well as its price,
 * so a changed rate or margin is a new quote even when the family price is equal.
 */
export function slotQuoteVersion(input: {
  tutorProfileId: string;
  recurrenceWeekday: string;
  recurrenceLocalTime: string;
  recurrenceTimezone: string;
  currency: string;
  paymentOption: TutoringPaymentOption;
  introductoryOffer?: string;
  durationMinutes: number;
  lessons: readonly BookingLessonVM[];
  pricing: readonly LessonPricingProvenance[];
}) {
  return quoteVersionOf({
    tutorProfileId: input.tutorProfileId,
    recurrenceWeekday: input.recurrenceWeekday,
    recurrenceLocalTime: input.recurrenceLocalTime,
    recurrenceTimezone: input.recurrenceTimezone,
    currency: input.currency,
    paymentOption: input.paymentOption,
    introductoryOffer: input.introductoryOffer ?? 'none',
    durationMinutes: input.durationMinutes,
    lessons: input.lessons.map((lesson) => [
      lesson.startAt,
      lesson.endAt,
      lesson.billingDate,
      lesson.priceMinor,
    ]),
    pricing: input.pricing.map((lesson) => lesson.pricingVersion),
  });
}
