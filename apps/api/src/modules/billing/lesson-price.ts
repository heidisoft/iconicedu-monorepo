type LessonMargin =
  | { kind: 'fixed'; minorUnits: number }
  | { kind: 'percentage'; basisPoints: number };

export interface LessonPriceInput {
  tutorRateMinor: number;
  baseMinutes: number;
  lessonMinutes: number;
  margin: LessonMargin;
  discountMinor: number;
}

interface LessonPricingSettings {
  classroomTutorRateMinor?: number;
  approvedTutorRateMinor?: number;
  subjectTutorRateMinor: number;
  classroomMargin?: LessonMargin;
  subjectMargin?: LessonMargin;
  organizationMargin: LessonMargin;
}

/** Selects the effective settings supplied by the caller and identifies their sources. */
export function resolveLessonPricing(settings: LessonPricingSettings) {
  const tutorRateSource =
    settings.classroomTutorRateMinor !== undefined
      ? 'classroom'
      : settings.approvedTutorRateMinor !== undefined
        ? 'tutor'
        : 'subject';
  const marginSource = settings.classroomMargin
    ? 'classroom'
    : settings.subjectMargin
      ? 'subject'
      : 'organization';
  return {
    tutorRateMinor:
      settings.classroomTutorRateMinor ??
      settings.approvedTutorRateMinor ??
      settings.subjectTutorRateMinor,
    margin:
      settings.classroomMargin ?? settings.subjectMargin ?? settings.organizationMargin,
    tutorRateSource,
    marginSource,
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

function toMinorUnits(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) {
    throw new RangeError('Lesson price exceeds the supported range');
  }
  return result;
}

/** Calculates the pre-tax price from already resolved rate and margin settings. */
export function calculateLessonPrice(input: LessonPriceInput) {
  const rate = requireInteger(input.tutorRateMinor, 0, 'tutor rate');
  const minutes = requireInteger(input.lessonMinutes, 1, 'lesson minutes');
  const baseMinutes = requireInteger(input.baseMinutes, 1, 'base minutes');
  const discount = requireInteger(input.discountMinor, 0, 'discount');
  const tutorPay = roundRatio(rate * minutes, baseMinutes);
  const margin =
    input.margin.kind === 'fixed'
      ? requireInteger(input.margin.minorUnits, 0, 'fixed margin')
      : roundRatio(
          tutorPay * requireInteger(input.margin.basisPoints, 0, 'margin basis points'),
          10_000n,
        );
  const familySubtotal = tutorPay + margin - discount;
  if (familySubtotal < 0n) {
    throw new RangeError('Discount exceeds the lesson subtotal');
  }

  return {
    tutorPayMinor: toMinorUnits(tutorPay),
    marginMinor: toMinorUnits(margin),
    discountMinor: input.discountMinor,
    familySubtotalMinor: toMinorUnits(familySubtotal),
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
 * rule is worked out on the undiscounted lesson price (tutor pay + margin):
 * percentages round half up to a minor unit, rules are applied in the order
 * given, and the total is capped at that price, so the family price never goes
 * below zero. A total larger than the margin is allowed; the lesson then loses
 * the academy money, which reports flag from the stored amounts.
 */
export function calculateLessonDiscounts(
  undiscountedMinor: number,
  rules: readonly LessonDiscountRule[],
): { discountMinor: number; discounts: AppliedLessonDiscount[] } {
  const price = requireInteger(undiscountedMinor, 0, 'undiscounted price');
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
    const applied = wanted < remaining ? wanted : remaining;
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
