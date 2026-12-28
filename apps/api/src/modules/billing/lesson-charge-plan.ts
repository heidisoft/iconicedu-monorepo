import { createHash } from 'node:crypto';
import {
  calculateLessonPrice,
  calculateLineTax,
  type AppliedLessonDiscount,
  type ClassPayShare,
  type LessonPriceInput,
} from './lesson-price';
import type { LessonBillingOutcome } from './lesson-billing-outcome';
import { payToBillingMinor, type PayFx } from './tutor-pay-fx';

/** The pricing record a booking quote keeps for each lesson (see LessonPricingProvenance). */
export interface LessonPriceSnapshot {
  baseMinutes: number;
  lessonMinutes: number;
  tutorRateMinor: number;
  margin: LessonPriceInput['margin'];
  tutorPayMinor: number;
  marginMinor: number;
  discountMinor: number;
  familySubtotalMinor: number;
  tutorRateSource?: string;
  marginSource?: string;
  tutorRateSettingId?: string;
  marginSettingId?: string;
  /** TASK-027: discount rules and tax applied, present only when they apply. */
  discounts?: AppliedLessonDiscount[];
  taxSettingId?: string;
  taxBasisPoints?: number;
  taxInclusive?: boolean;
  taxLabel?: string;
  taxMinor?: number;
  familyTotalMinor?: number;
  /**
   * ADR-026 step 2: the tutor is paid in `payFx.payCurrency`. `tutorRateMinor`
   * and `tutorPayLocalMinor` are in it; `tutorPayMinor` is the billing-currency
   * equivalent at `payFx.rate`. `rateId` is absent for an estimate.
   */
  payFx?: { payCurrency: string; billingCurrency: string; rate: string; rateId?: string };
  tutorPayLocalMinor?: number;
  /**
   * ADR-035: the step the price was rounded up to, so a shortened lesson
   * repriced at charge time rounds the same way. Absent on older quotes.
   */
  roundingStepMinor?: number;
  /** ADR-042: set when the tutor's pay for a group lesson was split between students. */
  payShare?: ClassPayShare;
}

export interface LessonChargePrice {
  /** The family price excluding tax; with `taxMinor` it is what the family pays. */
  familyPriceMinor: number;
  tutorPayMinor: number;
  marginMinor: number;
  discountMinor: number;
  /** Tax on the charge (REQ-017), present only when tax applies. */
  taxMinor?: number;
  /** ADR-026 step 2: tutor pay in the tutor's own currency, when it differs. */
  tutorPayLocalMinor?: number;
  payCurrency?: string;
  /** The locked month rate the pay was converted at. */
  payFxRateId?: string;
  /** ADR-035 phase 3: the margin in the academy currency, for a family currency's charge. */
  academyCurrency?: string;
  marginAcademyMinor?: number;
  academyFxRateId?: string;
}

/** The pay-currency fields a charge keeps, from its snapshot (ADR-026). */
function payFields(
  snapshot: LessonPriceSnapshot,
  tutorPayLocalMinor: number | undefined,
) {
  if (!snapshot.payFx || tutorPayLocalMinor === undefined) return {};
  return {
    tutorPayLocalMinor,
    payCurrency: snapshot.payFx.payCurrency,
    ...(snapshot.payFx.rateId ? { payFxRateId: snapshot.payFx.rateId } : {}),
  };
}

/** What the family pays for a charge: the price excluding tax plus the tax. */
export function chargeTotalMinor(price: LessonChargePrice) {
  return price.familyPriceMinor + (price.taxMinor ?? 0);
}

/**
 * Splits a family subtotal into the stored price excluding tax and the tax,
 * using the rate the lesson was priced with. With no tax the price is unchanged.
 */
function withLineTax(
  price: LessonChargePrice,
  snapshot: LessonPriceSnapshot,
): LessonChargePrice {
  if (!snapshot.taxBasisPoints) return price;
  const { netMinor, taxMinor } = calculateLineTax(price.familyPriceMinor, {
    basisPoints: snapshot.taxBasisPoints,
    inclusive: snapshot.taxInclusive ?? false,
  });
  return taxMinor ? { ...price, familyPriceMinor: netMinor, taxMinor } : price;
}

/**
 * Prices a billable lesson for the minutes charged. A full lesson keeps the
 * quoted amounts exactly; a prorated lesson is repriced from the same rate and
 * margin, so tutor pay is rounded first and never reduced to fit (REQ-019).
 */
export function priceLessonCharge(
  snapshot: LessonPriceSnapshot,
  chargeMinutes: number,
): LessonChargePrice {
  if (chargeMinutes === snapshot.lessonMinutes) {
    return withLineTax(
      {
        familyPriceMinor: snapshot.familySubtotalMinor,
        tutorPayMinor: snapshot.tutorPayMinor,
        marginMinor: snapshot.marginMinor,
        discountMinor: snapshot.discountMinor,
        ...payFields(snapshot, snapshot.tutorPayLocalMinor),
      },
      snapshot,
    );
  }
  const price = calculateLessonPrice({
    tutorRateMinor: snapshot.tutorRateMinor,
    baseMinutes: snapshot.baseMinutes,
    lessonMinutes: chargeMinutes,
    margin: snapshot.margin,
    discountMinor: 0,
    payFx: snapshot.payFx,
    ...(snapshot.payShare ? { payShare: snapshot.payShare } : {}),
    ...(snapshot.roundingStepMinor
      ? { roundingStepMinor: snapshot.roundingStepMinor }
      : {}),
  });
  // A booked discount (such as an introductory offer) keeps the same share of the
  // price for the minutes charged: a free lesson stays free when shortened.
  const fullMinor = price.tutorPayMinor + price.marginMinor;
  const bookedFullMinor = snapshot.tutorPayMinor + snapshot.marginMinor;
  const familyPriceMinor =
    snapshot.discountMinor > 0 && bookedFullMinor > 0
      ? Math.floor((fullMinor * snapshot.familySubtotalMinor) / bookedFullMinor)
      : fullMinor;
  const discountMinor = fullMinor - familyPriceMinor;
  return withLineTax(
    {
      familyPriceMinor,
      tutorPayMinor: price.tutorPayMinor,
      marginMinor: price.marginMinor,
      discountMinor,
      ...payFields(snapshot, price.tutorPayLocalMinor),
    },
    snapshot,
  );
}

/**
 * ADR-026 step 2: moves a snapshot priced at one exchange rate (a booking
 * quote's estimate) to the lesson month's locked rate. The tutor's pay in their
 * own currency and what the family pays stay the same; the billing-currency
 * pay and the margin change by the same amount.
 */
export function rebaseTutorPay(
  snapshot: LessonPriceSnapshot,
  pay: PayFx,
): LessonPriceSnapshot {
  if (!snapshot.payFx || snapshot.tutorPayLocalMinor === undefined) return snapshot;
  if (!pay.rate)
    throw new RangeError(`No ${pay.payCurrency} exchange rate for the lesson`);
  if (pay.rateId && snapshot.payFx.rateId === pay.rateId) return snapshot;
  const tutorPayMinor = payToBillingMinor(
    snapshot.tutorPayLocalMinor,
    pay.payCurrency,
    pay.billingCurrency,
    pay.rate,
  );
  return {
    ...snapshot,
    payFx: {
      payCurrency: pay.payCurrency,
      billingCurrency: pay.billingCurrency,
      rate: pay.rate,
      ...(pay.rateId ? { rateId: pay.rateId } : {}),
    },
    tutorPayMinor,
    marginMinor: snapshot.marginMinor + snapshot.tutorPayMinor - tutorPayMinor,
  };
}

/** What the tutor earns for a late cancellation the family was not charged for (#370). */
export function lateCancelShare(tutorPayMinor: number, shareBps: number) {
  return Math.round((tutorPayMinor * shareBps) / 10_000);
}

/**
 * A lesson whose tutor already earned a late-cancel share pays the rest when it
 * is taught. The difference returns to the margin that funded the share; the
 * family's price does not change.
 */
export function lessTutorShare(
  price: LessonChargePrice,
  shareMinor: number,
): LessonChargePrice {
  const paid = Math.min(Math.max(shareMinor, 0), price.tutorPayMinor);
  if (!paid) return price;
  // Pay in the tutor's own currency drops by the same share (ADR-026).
  const local = price.tutorPayLocalMinor;
  return {
    ...price,
    tutorPayMinor: price.tutorPayMinor - paid,
    marginMinor: price.marginMinor + paid,
    ...(local !== undefined && price.tutorPayMinor > 0
      ? {
          tutorPayLocalMinor: local - Math.round((local * paid) / price.tutorPayMinor),
        }
      : {}),
  };
}

/** The charge a final outcome stands for, or null while the lesson is not settled. */
export type ChargeTarget =
  | { outcome: 'not_billable' }
  | {
      outcome: 'billable';
      chargeMinutes: number;
      coverUpMinutes: number;
      price: LessonChargePrice;
    };

export function chargeTargetOf(
  outcome: LessonBillingOutcome,
  price: LessonChargePrice | null,
): ChargeTarget | null {
  if (outcome.status === 'not_billable') return { outcome: 'not_billable' };
  if (outcome.status !== 'billable') return null;
  if (!price) throw new RangeError('A billable lesson needs a price');
  return {
    outcome: 'billable',
    chargeMinutes: outcome.chargeMinutes,
    coverUpMinutes: outcome.coverUpMinutes,
    price,
  };
}

/** Identifies what a charge stands for, so an unchanged outcome writes nothing. */
export function chargeFingerprint(target: ChargeTarget, paymentOption: string) {
  return createHash('sha256')
    .update(JSON.stringify({ paymentOption, ...target }))
    .digest('hex');
}

export interface CreditSettlementPlan {
  /** Release the lesson's existing reservation before reserving again. */
  release: boolean;
  /** Credit to reserve for the lesson from available credit. */
  reserveMinor: number;
  /** Use the lesson's reservation (moves it to recognized). */
  use: boolean;
  creditUsedMinor: number;
  /** Amount owed when credit can't cover the lesson (REQ-021): never negative credit. */
  owedMinor: number;
}

/**
 * How a billable lesson-credit charge settles. The reservation is used as is
 * when it matches the price. Otherwise it is released and the price reserved
 * again from what is then available, so a price that changed after booking
 * is honored; anything credit cannot cover is owed.
 */
export function planCreditSettlement(input: {
  priceMinor: number;
  reservedMinor: number;
  availableMinor: number;
}): CreditSettlementPlan {
  const { priceMinor, reservedMinor, availableMinor } = input;
  if (![priceMinor, reservedMinor, availableMinor].every(Number.isSafeInteger))
    throw new RangeError('Invalid credit amounts');
  if (priceMinor < 0 || reservedMinor < 0 || availableMinor < 0)
    throw new RangeError('Invalid credit amounts');
  if (reservedMinor === priceMinor) {
    return {
      release: false,
      reserveMinor: 0,
      use: priceMinor > 0,
      creditUsedMinor: priceMinor,
      owedMinor: 0,
    };
  }
  const reserveMinor = Math.min(priceMinor, availableMinor + reservedMinor);
  return {
    release: reservedMinor > 0,
    reserveMinor,
    use: reserveMinor > 0,
    creditUsedMinor: reserveMinor,
    owedMinor: priceMinor - reserveMinor,
  };
}

/** Operation keys for one charge version; replaying the same version is a no-op. */
export function lessonChargeKey(
  enrollmentId: string,
  occurrenceKey: Date,
  version: number,
  step: 'release' | 'reserve' | 'use',
) {
  return `lesson-charge:${enrollmentId}:${occurrenceKey.toISOString()}:v${version}:${step}`;
}
