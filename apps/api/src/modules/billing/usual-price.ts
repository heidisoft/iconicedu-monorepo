import type { Prisma } from '@prisma/client';
import { familyPricingForBooked } from './family-currency';
import { agreedHourlyPrice, type ClassPayShare } from './lesson-price';
import type { LessonPriceSnapshot } from './lesson-charge-plan';
import { readTutorPay, type PayModels } from './tutor-pay-fx';
import { readEffectiveLessonQuotes } from './tutoring-pricing-reader';

type Db = Pick<
  Prisma.TransactionClient,
  'tutoringPricingSetting' | 'orgBillingSetting' | 'familyCurrencySetting' | PayModels
>;

/**
 * ADR-043 §5: what a family agrees to pay per hour for a lesson quoted like this. Null for
 * a group class priced by a margin: its price depends on how many students share the
 * tutor's pay (ADR-042 §4), so there is no one amount to agree on.
 */
export function agreedHourlyOf(
  snapshot:
    | Pick<
        LessonPriceSnapshot,
        'tutorPayMinor' | 'marginMinor' | 'lessonMinutes' | 'roundingStepMinor' | 'margin'
      >
    | undefined,
  options: { group?: boolean } = {},
): number | null {
  if (!snapshot) return null;
  if (options.group && snapshot.margin.kind !== 'family_price') return null;
  return agreedHourlyPrice(snapshot);
}

export interface UsualPriceRequest {
  orgId: string;
  /** The currency the family is billed in. */
  currency: string;
  subjectId: string;
  tutorProfileId: string;
  gradeId: string | null;
  baseMinutes: number;
  lessonMinutes: number;
  /** YYYY-MM-DD */
  date: string;
  now: Date;
  share?: ClassPayShare | null;
}

/**
 * What a lesson costs from the tutor's, subject's and academy's prices alone: no class
 * override and no agreed price. Null when there is no rate, price or exchange rate.
 */
export async function readUsualPrice(db: Db, input: UsualPriceRequest) {
  const { orgId, currency, tutorProfileId, date, now } = input;
  const familyPricing = await familyPricingForBooked(db, {
    orgId,
    currency,
    lessonDates: [date],
    now,
  });
  const quotes = await readEffectiveLessonQuotes(
    db.tutoringPricingSetting,
    {
      orgId,
      ...familyPricing,
      subjectId: input.subjectId,
      qualifiedTutorProfileId: tutorProfileId,
      gradeId: input.gradeId,
      quotedAt: now,
      baseMinutes: input.baseMinutes,
      lessonMinutes: input.lessonMinutes,
      ...(input.share ? { payShares: new Map([[date, input.share]]) } : {}),
      pay: await readTutorPay(db, {
        orgId,
        tutorProfileId,
        billingCurrency: currency,
        academyCurrency: familyPricing.academy?.currency,
        lessonDates: [date],
        now,
      }),
    },
    [date],
  );
  return quotes.get(date) ?? null;
}
