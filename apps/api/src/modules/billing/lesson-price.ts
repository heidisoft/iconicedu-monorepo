import { currencyMinorDigits } from '@iconicedu/utils';
import { defaultFamilyRoundingStepMinor } from '@iconicedu/shared-types';
import { payToBillingMinor } from './tutor-pay-fx';

/** A margin or discount amount: a fixed sum or a percentage. */
export type LessonMargin =
  | { kind: 'fixed'; minorUnits: number }
  | { kind: 'percentage'; basisPoints: number };

/**
 * How a lesson's margin is found: a margin setting, or a family price per hour
 * (ADR-026), where the margin is what is left of the price after tutor pay.
 */
export type LessonPricedMargin =
  | LessonMargin
  | { kind: 'family_price'; hourlyMinor: number };

export interface LessonPriceInput {
  tutorRateMinor: number;
  baseMinutes: number;
  lessonMinutes: number;
  margin: LessonPricedMargin;
  discountMinor: number;
  /**
   * ADR-026 step 2: the tutor's rate is in `payCurrency`. Their pay is worked
   * out in it, then turned into the billing currency at `rate` for the split.
   */
  payFx?: { payCurrency: string; billingCurrency: string; rate: string };
  /** ADR-042: this charge's share of what the tutor is paid for a group lesson. */
  payShare?: ClassPayShare;
  /**
   * ADR-035: the lesson price is rounded up to this step (minor units), in the
   * academy currency and in a family currency alike, so families see familiar
   * prices. Replaces the ADR-027 step.
   */
  roundingStepMinor?: number;
}

/**
 * ADR-042 §4: a group lesson's tutor pay is for the class, split between the students
 * in billing on its date. `index` is the student's place among them, from 0.
 */
export interface ClassPayShare {
  count: number;
  index: number;
}

/** One student's part of an amount; the shares always add up to it. */
export function shareOfClassPay(totalMinor: bigint, share: ClassPayShare): bigint {
  const count = requireInteger(share.count, 1, 'student count');
  const index = requireInteger(share.index, 0, 'student index');
  return totalMinor / count + (index < totalMinor % count ? 1n : 0n);
}

/** Where a lesson's margin came from, most specific first. */
export type MarginSource =
  | 'student_family_price'
  | 'classroom_family_price'
  | 'classroom'
  | 'agreed_family_price'
  | 'tutor_subject_family_price'
  | 'tutor_subject_margin'
  | 'subject_family_price'
  | 'subject'
  | 'organization_family_price'
  | 'organization';

interface LessonPricingSettings {
  /** ADR-042: set for one student in the class. */
  studentTutorRateMinor?: number;
  studentFamilyPriceMinor?: number;
  classroomTutorRateMinor?: number;
  approvedTutorRateMinor?: number;
  /** The subject's default rate; may be missing when the tutor has their own (ADR-026). */
  subjectTutorRateMinor?: number;
  /** ADR-042: the academy's default in the tutor's pay currency. */
  organizationTutorRateMinor?: number;
  classroomMargin?: LessonMargin;
  /** ADR-027: a margin for the tutor in this subject. */
  tutorSubjectMargin?: LessonMargin;
  subjectMargin?: LessonMargin;
  organizationMargin?: LessonMargin;
  /** Family prices per hour (ADR-026), each already effective on the lesson date. */
  classroomFamilyPriceMinor?: number;
  /** ADR-043: what the family agreed to pay per hour when they booked. */
  agreedFamilyPriceMinor?: number;
  tutorSubjectFamilyPriceMinor?: number;
  subjectFamilyPriceMinor?: number;
  organizationFamilyPriceMinor?: number;
}

/**
 * Selects the effective settings supplied by the caller and identifies their
 * sources. The most specific margin or family price wins (the caller has
 * already picked the newer of the two at each level, ADR-026). Null when
 * nothing sets the margin or there is no rate for the tutor.
 */
export function resolveLessonPricing(settings: LessonPricingSettings) {
  const rates = [
    ['student', settings.studentTutorRateMinor],
    ['classroom', settings.classroomTutorRateMinor],
    ['tutor', settings.approvedTutorRateMinor],
    ['subject', settings.subjectTutorRateMinor],
    ['organization', settings.organizationTutorRateMinor],
  ] as const;
  const rate = rates.find(([, minor]) => minor !== undefined);
  const price = (hourlyMinor: number | undefined) =>
    hourlyMinor !== undefined && hourlyMinor > 0
      ? ({ kind: 'family_price', hourlyMinor } as const)
      : undefined;
  const candidates: Array<[MarginSource, LessonPricedMargin | undefined]> = [
    ['student_family_price', price(settings.studentFamilyPriceMinor)],
    ['classroom_family_price', price(settings.classroomFamilyPriceMinor)],
    ['classroom', settings.classroomMargin],
    ['agreed_family_price', price(settings.agreedFamilyPriceMinor)],
    ['tutor_subject_family_price', price(settings.tutorSubjectFamilyPriceMinor)],
    ['tutor_subject_margin', settings.tutorSubjectMargin],
    ['subject_family_price', price(settings.subjectFamilyPriceMinor)],
    ['subject', settings.subjectMargin],
    ['organization_family_price', price(settings.organizationFamilyPriceMinor)],
    ['organization', settings.organizationMargin],
  ];
  const chosen = candidates.find(([, margin]) => margin !== undefined);
  if (!chosen || !rate) return null;
  return {
    tutorRateMinor: rate[1]!,
    margin: chosen[1]!,
    tutorRateSource: rate[0],
    marginSource: chosen[0],
  };
}

function requireInteger(value: number, minimum: number, name: string): bigint {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`Invalid ${name}`);
  }
  return BigInt(value);
}

function roundRatio(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator;
}

/** `value` (not negative) rounded up to a multiple of `step`. */
function roundUp(value: bigint, step: bigint): bigint {
  return ((value + step - 1n) / step) * step;
}

/**
 * ADR-027: the step a lesson for a tutor paid in another currency is rounded up
 * to when no step is given: the billing currency's built-in family step (ADR-035),
 * a whole unit ($1) unless the currency has a larger one.
 */
export function fxPriceRoundingMinor(billingCurrency: string) {
  return defaultFamilyRoundingStepMinor(
    billingCurrency,
    currencyMinorDigits(billingCurrency),
  );
}

function toMinorUnits(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) {
    throw new RangeError('Lesson price exceeds the supported range');
  }
  return result;
}

/**
 * ADR-043 §5: the hourly family price that gives this lesson exactly its price before
 * discounts and tax, so later lessons cost what the family accepted. Null when no whole
 * number of minor units does (very long lessons in tiny rounding steps).
 */
export function agreedHourlyPrice(lesson: {
  tutorPayMinor: number;
  marginMinor: number;
  lessonMinutes: number;
  roundingStepMinor?: number;
  margin?: LessonPricedMargin;
}): number | null {
  if (lesson.margin?.kind === 'family_price') return lesson.margin.hourlyMinor;
  const price = lesson.tutorPayMinor + lesson.marginMinor;
  if (price <= 0) return null;
  const exact = (price * 60) / lesson.lessonMinutes;
  for (const hourlyMinor of [Math.floor(exact), Math.round(exact), Math.ceil(exact)]) {
    if (hourlyMinor <= 0) continue;
    const again = calculateLessonPrice({
      tutorRateMinor: 0,
      baseMinutes: 60,
      lessonMinutes: lesson.lessonMinutes,
      margin: { kind: 'family_price', hourlyMinor },
      discountMinor: 0,
      ...(lesson.roundingStepMinor
        ? { roundingStepMinor: lesson.roundingStepMinor }
        : {}),
    });
    if (again.familySubtotalMinor === price) return hourlyMinor;
  }
  return null;
}

/** Calculates the pre-tax price from already resolved rate and margin settings. */
export function calculateLessonPrice(input: LessonPriceInput) {
  const rate = requireInteger(input.tutorRateMinor, 0, 'tutor rate');
  const minutes = requireInteger(input.lessonMinutes, 1, 'lesson minutes');
  const baseMinutes = requireInteger(input.baseMinutes, 1, 'base minutes');
  const discount = requireInteger(input.discountMinor, 0, 'discount');
  const classPay = roundRatio(rate * minutes, baseMinutes);
  const payInRate = input.payShare ? shareOfClassPay(classPay, input.payShare) : classPay;
  const tutorPay = input.payFx
    ? BigInt(
        payToBillingMinor(
          toMinorUnits(payInRate),
          input.payFx.payCurrency,
          input.payFx.billingCurrency,
          input.payFx.rate,
        ),
      )
    : payInRate;
  const margin =
    input.margin.kind === 'fixed'
      ? requireInteger(input.margin.minorUnits, 0, 'fixed margin')
      : input.margin.kind === 'percentage'
        ? roundRatio(
            tutorPay * requireInteger(input.margin.basisPoints, 0, 'margin basis points'),
            10_000n,
          )
        : // ADR-026: what is left of the family price for these minutes after
          // tutor pay. Negative when the tutor costs more than the price.
          roundRatio(
            requireInteger(input.margin.hourlyMinor, 0, 'family price') * minutes,
            60n,
          ) - tutorPay;
  // ADR-035: families see familiar prices, so the lesson price is rounded up
  // to the step ($11.54 becomes $12) and the margin takes the rounding. That
  // holds for a family price too: $50 an hour for 50 minutes is $42, not $41.67.
  const step = input.roundingStepMinor
    ? requireInteger(input.roundingStepMinor, 1, 'rounding step')
    : input.payFx
      ? BigInt(fxPriceRoundingMinor(input.payFx.billingCurrency))
      : null;
  const roundedMargin =
    step && tutorPay + margin > 0n ? roundUp(tutorPay + margin, step) - tutorPay : margin;
  const familySubtotal = tutorPay + roundedMargin - discount;
  if (familySubtotal < 0n) {
    throw new RangeError('Discount exceeds the lesson subtotal');
  }

  return {
    tutorPayMinor: toMinorUnits(tutorPay),
    marginMinor: toMinorUnits(roundedMargin),
    discountMinor: input.discountMinor,
    familySubtotalMinor: toMinorUnits(familySubtotal),
    ...(input.payFx ? { tutorPayLocalMinor: toMinorUnits(payInRate) } : {}),
  };
}

/** Where a discount rule applies (REQ-014). Every matching scope stacks. */
/** `offer` is an automatic offer (ADR-023), applied after the hand-set discounts. */
export type DiscountScope = 'organization' | 'subject' | 'classroom' | 'family' | 'offer';

export interface LessonDiscountRule {
  settingId: string;
  scope: DiscountScope;
  label?: string;
  value: LessonMargin;
}

export interface AppliedLessonDiscount {
  settingId: string;
  scope: DiscountScope;
  label?: string;
  discountMinor: number;
}

/**
 * Discounts come out of the academy's margin, never tutor pay (REQ-014). Each
 * rule is worked out on the undiscounted lesson price (tutor pay + margin, or
 * the family price): percentages round half up to a minor unit, rules are
 * applied in the order given, and the total is capped at that price, so the
 * family price never goes below zero. A hand-set discount (such as a
 * scholarship) may exceed the margin; the lesson then loses the academy money,
 * which reports flag from the stored amounts.
 *
 * Automatic offers (`scope: 'offer'`, ADR-023/024, such as the welcome saving)
 * are limited to `offerCapMinor` when given: callers pass the margin, so an
 * offer only uses the margin the hand-set discounts left and never makes a
 * loss (ADR-026).
 */
export function calculateLessonDiscounts(
  undiscountedMinor: number,
  rules: readonly LessonDiscountRule[],
  offerCapMinor?: number,
): { discountMinor: number; discounts: AppliedLessonDiscount[] } {
  const price = requireInteger(undiscountedMinor, 0, 'undiscounted price');
  const offerCap =
    offerCapMinor === undefined
      ? price
      : requireInteger(Math.max(Math.trunc(offerCapMinor), 0), 0, 'offer cap');
  let remaining = price;
  const discounts: AppliedLessonDiscount[] = [];
  for (const rule of rules) {
    const wanted =
      rule.value.kind === 'fixed'
        ? requireInteger(rule.value.minorUnits, 0, 'fixed discount')
        : roundRatio(
            price * requireInteger(rule.value.basisPoints, 0, 'discount basis points'),
            10_000n,
          );
    let available = remaining;
    if (rule.scope === 'offer') {
      const marginLeft = offerCap - (price - remaining);
      if (marginLeft < available) available = marginLeft;
    }
    const applied = wanted < available ? wanted : available;
    if (applied <= 0n) continue;
    remaining -= applied;
    discounts.push({
      settingId: rule.settingId,
      scope: rule.scope,
      ...(rule.label ? { label: rule.label } : {}),
      discountMinor: toMinorUnits(applied),
    });
  }
  return { discountMinor: toMinorUnits(price - remaining), discounts };
}

/** A tenant's tax rate in effect for a lesson (REQ-017). */
export interface LessonTaxSetting {
  settingId: string;
  basisPoints: number;
  /** True when prices already include the tax; false when it is added on top. */
  inclusive: boolean;
  label: string;
}

/**
 * Tax for one line item, rounded half up to a minor unit per line (REQ-017).
 * Exclusive: tax = amount x rate, and the family pays amount + tax.
 * Inclusive: the amount already contains the tax; net = amount / (1 + rate)
 * rounded half up, tax = amount - net, and the family pays the amount.
 * `netMinor + taxMinor` is always what the family pays for the line.
 */
export function calculateLineTax(
  amountMinor: number,
  tax: Pick<LessonTaxSetting, 'basisPoints' | 'inclusive'> | null | undefined,
) {
  const amount = requireInteger(amountMinor, 0, 'taxable amount');
  if (!tax || tax.basisPoints === 0) {
    return { netMinor: amountMinor, taxMinor: 0, totalMinor: amountMinor };
  }
  const rate = requireInteger(tax.basisPoints, 0, 'tax basis points');
  if (rate > 10_000n) throw new RangeError('Invalid tax basis points');
  if (tax.inclusive) {
    const net = roundRatio(amount * 10_000n, 10_000n + rate);
    return {
      netMinor: toMinorUnits(net),
      taxMinor: toMinorUnits(amount - net),
      totalMinor: amountMinor,
    };
  }
  const taxMinor = roundRatio(amount * rate, 10_000n);
  return {
    netMinor: amountMinor,
    taxMinor: toMinorUnits(taxMinor),
    totalMinor: toMinorUnits(amount + taxMinor),
  };
}
