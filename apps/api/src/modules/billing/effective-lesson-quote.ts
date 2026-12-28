import { createHash } from 'node:crypto';
import {
  calculateLessonDiscounts,
  calculateLessonPrice,
  calculateLineTax,
  resolveLessonPricing,
  type AppliedLessonDiscount,
  type ClassPayShare,
  type DiscountScope,
  type LessonDiscountRule,
  type LessonMargin,
  type LessonTaxSetting,
} from './lesson-price';
import type { PayFx } from './tutor-pay-fx';

interface EffectiveSetting<T> {
  id: string;
  effectiveFrom: string;
  value: T;
  /** When it was saved; orders settings with the same start date at the tutor levels (ADR-027). */
  createdAt?: Date;
  /** ADR-043: the grade it is for; empty for every grade. The reader leaves other grades out. */
  gradeId?: string | null;
}

interface TutorRate extends EffectiveSetting<number> {
  approvedAt: Date | null;
}

export interface QuoteInput {
  /** Date in the tenant billing timezone, formatted as YYYY-MM-DD. */
  lessonDate: string;
  quotedAt: Date;
  baseMinutes: number;
  lessonMinutes: number;
  curriculum: {
    /** ADR-042: the academy's default tutor rates in the tutor's pay currency. */
    organizationRates?: readonly EffectiveSetting<number>[];
    /** ADR-042: what the tutor is paid for this student in the class. */
    studentRates?: readonly EffectiveSetting<number>[];
    subjectRates: readonly EffectiveSetting<number>[];
    tutorRates: readonly TutorRate[];
    classroomRates: readonly EffectiveSetting<number>[];
    /**
     * The lesson tutor's own approved rates for this classroom. They compete
     * with staff classroom rates: the one effective most recently wins, and
     * a staff rate wins a tie.
     */
    tutorClassroomRates?: readonly TutorRate[];
    organizationMargins: readonly EffectiveSetting<LessonMargin>[];
    subjectMargins: readonly EffectiveSetting<LessonMargin>[];
    classroomMargins: readonly EffectiveSetting<LessonMargin>[];
    /** ADR-027: margins for this lesson's tutor in its subject. */
    tutorSubjectMargins?: readonly EffectiveSetting<LessonMargin>[];
    /**
     * Family prices per hour (ADR-026), already scoped to this lesson's
     * classroom, tutor and subject. An amount of 0 ends one from its date.
     */
    familyPrices?: {
      /** ADR-042: this student's price in the class. */
      student?: readonly EffectiveSetting<number>[];
      organization: readonly EffectiveSetting<number>[];
      subject: readonly EffectiveSetting<number>[];
      tutorSubject: readonly EffectiveSetting<number>[];
      classroom: readonly EffectiveSetting<number>[];
    };
    /**
     * Discount rules already scoped to this lesson (REQ-014). For each scope and
     * scope id the latest rule effective on the lesson date wins; an amount of
     * zero ends the discount from its date.
     */
    discounts?: readonly DiscountSetting[];
    /** Organization tax rates (REQ-017). A zero rate means no tax from that date. */
    taxRates?: readonly EffectiveSetting<Omit<LessonTaxSetting, 'settingId'>>[];
  };
  /** Automatic offers this lesson gets (ADR-023), applied after the discount rules. */
  offerRules?: readonly LessonDiscountRule[];
  /**
   * ADR-026 step 2: the tutor is paid in another currency, and the curriculum's
   * rates are in it. Their pay is converted at `rate` for the split. With a
   * margin the price is rounded up to a half unit (ADR-027); the quote locks it,
   * so what families pay never moves with the rate once booked.
   */
  payFx?: PayFx | null;
  /** ADR-043: what the family agreed to pay per hour, in the billing currency. */
  agreedHourlyMinor?: number | null;
  /** ADR-042: a group lesson's pay is split; a student's own rate is not. */
  payShare?: ClassPayShare | null;
  /**
   * ADR-035 phase 3: the family pays in a currency other than the academy's.
   * The month rate from the academy currency (`payCurrency` here) into the
   * family's (`billingCurrency`), kept on the snapshot so a charge can store its
   * margin in the academy currency. No price without a rate.
   */
  academyFx?: PayFx | null;
  /**
   * ADR-035: lesson prices are rounded up to this step, in minor units, in
   * any currency, and the margin takes the rounding.
   */
  roundingStepMinor?: number;
}

export interface DiscountSetting extends EffectiveSetting<LessonMargin> {
  scope: DiscountScope;
  /** Identifies the scoped record (subject, classroom or family); empty for the organization. */
  scopeId: string;
  label?: string;
}

/** Discount and tax fields a quote adds only when they apply, so unchanged quotes keep their versions. */
export interface LessonPriceAdjustments {
  discounts?: AppliedLessonDiscount[];
  taxSettingId?: string;
  taxBasisPoints?: number;
  taxInclusive?: boolean;
  taxLabel?: string;
  taxMinor?: number;
  /** What the family pays for the lesson, tax included. Absent when no tax applies. */
  familyTotalMinor?: number;
}

const DISCOUNT_ORDER: readonly DiscountScope[] = [
  'organization',
  'subject',
  'classroom',
  'family',
  'offer',
];

/** The discount rules in effect on a date, one per scope and scope id, in a stable order. */
export function discountRulesAt(
  rows: readonly DiscountSetting[],
  date: string,
): LessonDiscountRule[] {
  const groups = new Map<string, DiscountSetting[]>();
  for (const row of rows) {
    const key = `${row.scope}|${row.scopeId}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const rules: Array<LessonDiscountRule & { scopeId: string }> = [];
  for (const group of groups.values()) {
    const row = effectiveAt(group, date);
    if (!row) continue;
    const amount =
      row.value.kind === 'fixed' ? row.value.minorUnits : row.value.basisPoints;
    if (amount === 0) continue;
    rules.push({
      settingId: row.id,
      scope: row.scope,
      scopeId: row.scopeId,
      ...(row.label ? { label: row.label } : {}),
      value: row.value,
    });
  }
  return rules
    .sort(
      (a, b) =>
        DISCOUNT_ORDER.indexOf(a.scope) - DISCOUNT_ORDER.indexOf(b.scope) ||
        a.scopeId.localeCompare(b.scopeId),
    )
    .map(({ scopeId: _scopeId, ...rule }) => rule);
}

/** The tax setting in effect on a date, or null for no tax. */
export function taxSettingAt(
  rows: QuoteInput['curriculum']['taxRates'],
  date: string,
): LessonTaxSetting | null {
  const row = effectiveAt(rows ?? [], date);
  if (!row || row.value.basisPoints === 0) return null;
  return { settingId: row.id, ...row.value };
}

/** The tax fields for a family subtotal; empty when no tax applies. */
export function taxAdjustments(
  familySubtotalMinor: number,
  tax: LessonTaxSetting | null,
): LessonPriceAdjustments {
  if (!tax) return {};
  const { taxMinor, totalMinor } = calculateLineTax(familySubtotalMinor, tax);
  return {
    taxSettingId: tax.settingId,
    taxBasisPoints: tax.basisPoints,
    taxInclusive: tax.inclusive,
    taxLabel: tax.label,
    taxMinor,
    familyTotalMinor: totalMinor,
  };
}

/**
 * What the family pays for a priced lesson, tax included. Snapshots written
 * before tax settings existed, or with no tax, pay the family subtotal.
 */
export function familyPayableMinor(snapshot: {
  familySubtotalMinor: number;
  familyTotalMinor?: number;
}) {
  return snapshot.familyTotalMinor ?? snapshot.familySubtotalMinor;
}

function effectiveAt<R extends EffectiveSetting<unknown>>(
  rows: readonly R[],
  date: string,
) {
  let selected: R | undefined;
  for (const row of rows) {
    if (
      row.effectiveFrom <= date &&
      (!selected ||
        row.effectiveFrom > selected.effectiveFrom ||
        // ADR-042: staff correct a class price on its own date; the last saved wins.
        (row.effectiveFrom === selected.effectiveFrom &&
          !!row.createdAt &&
          !!selected.createdAt &&
          row.createdAt > selected.createdAt))
    ) {
      selected = row;
    }
  }
  return selected;
}

/** The setting for the lesson's grade when there is one, else the one for every grade. */
function forGradeAt<R extends EffectiveSetting<unknown>, T>(
  rows: readonly R[],
  pick: (rows: readonly R[]) => T | undefined,
): T | undefined {
  return (
    pick(rows.filter((row) => row.gradeId)) ?? pick(rows.filter((row) => !row.gradeId))
  );
}

/** Prices one occurrence from settings already scoped to its tenant, subject, tutor and classroom. */
export function buildEffectiveLessonQuote(input: QuoteInput) {
  const { curriculum, lessonDate, quotedAt } = input;
  // ADR-043: an amount of 0 ends a grade's rate, so the one for every grade applies.
  const subjectRate = forGradeAt(curriculum.subjectRates, (rows) => {
    const rate = effectiveAt(rows, lessonDate);
    return rate?.gradeId && !rate.value ? undefined : rate;
  });
  const organizationMargin = effectiveAt(curriculum.organizationMargins, lessonDate);
  const payFx = input.payFx ?? undefined;
  if (payFx && !payFx.rate) return null;
  const academyFx = input.academyFx ?? undefined;
  if (academyFx && !academyFx.rate) return null;
  const prices = curriculum.familyPrices;
  const familyPrice = {
    student: effectiveAt(prices?.student ?? [], lessonDate),
    classroom: effectiveAt(prices?.classroom ?? [], lessonDate),
    organization: effectiveAt(prices?.organization ?? [], lessonDate),
  };

  const tutorRate = forGradeAt(
    curriculum.tutorRates.filter(
      (rate) => rate.approvedAt && rate.approvedAt <= quotedAt,
    ),
    (rows) => {
      const rate = effectiveAt(rows, lessonDate);
      return rate?.value ? rate : undefined;
    },
  );
  // ADR-042: an amount of 0 ends staff's rate for the class, so the next level applies.
  const staffRate = effectiveAt(curriculum.classroomRates, lessonDate);
  const staffClassroomRate = staffRate?.value ? staffRate : undefined;
  const ownClassroomRate = effectiveAt(
    (curriculum.tutorClassroomRates ?? []).filter((rate) => rate.approvedAt),
    lessonDate,
  );
  // Between the two the newer start wins, and staff's wins a tie.
  const classroomRate =
    ownClassroomRate &&
    (!staffClassroomRate ||
      ownClassroomRate.effectiveFrom > staffClassroomRate.effectiveFrom)
      ? ownClassroomRate
      : staffClassroomRate;
  const studentRate = effectiveAt(curriculum.studentRates ?? [], lessonDate);
  const organizationRate = effectiveAt(curriculum.organizationRates ?? [], lessonDate);
  // At one level, the newer of a margin and a family price wins; a family price wins a tie.
  const newer = <M>(
    margin: EffectiveSetting<M> | undefined,
    price: EffectiveSetting<number> | undefined,
  ) =>
    // A family price of 0 has ended, so the level's margin applies.
    price && price.value > 0 && (!margin || price.effectiveFrom >= margin.effectiveFrom)
      ? { margin: undefined, price }
      : { margin, price: undefined };
  const classroomLevel = newer(
    effectiveAt(curriculum.classroomMargins, lessonDate),
    familyPrice.classroom,
  );
  const organizationLevel = newer(organizationMargin, familyPrice.organization);
  // ADR-027: at the tutor's level the newer of a margin and a family price wins,
  // the later saved on a tie, and a newer family price of 0 ends the level.
  const tutorLevel = (
    margin: EffectiveSetting<LessonMargin> | undefined,
    price: EffectiveSetting<number> | undefined,
  ): {
    margin?: EffectiveSetting<LessonMargin>;
    price?: EffectiveSetting<number>;
  } => {
    if (!margin) return price && price.value > 0 ? { price } : {};
    if (!price) return { margin };
    const priceIsNewer =
      price.effectiveFrom > margin.effectiveFrom ||
      (price.effectiveFrom === margin.effectiveFrom &&
        (!price.createdAt || !margin.createdAt || price.createdAt >= margin.createdAt));
    if (!priceIsNewer) return { margin };
    return price.value > 0 ? { price } : {};
  };
  /** ADR-043: one level's rule for the lesson's grade, else its rule for every grade. */
  const gradedLevel = (
    margins: readonly EffectiveSetting<LessonMargin>[],
    familyPrices: readonly EffectiveSetting<number>[],
    allGrades: typeof tutorLevel,
  ) => {
    const at = (graded: boolean) =>
      (graded ? tutorLevel : allGrades)(
        effectiveAt(
          margins.filter((row) => Boolean(row.gradeId) === graded),
          lessonDate,
        ),
        effectiveAt(
          familyPrices.filter((row) => Boolean(row.gradeId) === graded),
          lessonDate,
        ),
      );
    const forGrade = at(true);
    return forGrade.margin || forGrade.price ? forGrade : at(false);
  };
  const tutorSubjectLevel = gradedLevel(
    curriculum.tutorSubjectMargins ?? [],
    prices?.tutorSubject ?? [],
    tutorLevel,
  );
  const subjectLevel = gradedLevel(
    curriculum.subjectMargins,
    prices?.subject ?? [],
    newer,
  );
  const classroomMargin = classroomLevel.margin;
  const subjectMargin = subjectLevel.margin;
  const settings = resolveLessonPricing({
    // An amount of 0 ends a student's rate, so the class's applies again.
    studentTutorRateMinor: studentRate?.value || undefined,
    studentFamilyPriceMinor: familyPrice.student?.value,
    organizationTutorRateMinor: organizationRate?.value || undefined,
    subjectTutorRateMinor: subjectRate?.value,
    approvedTutorRateMinor: tutorRate?.value,
    classroomTutorRateMinor: classroomRate?.value,
    organizationMargin: organizationLevel.margin?.value,
    subjectMargin: subjectMargin?.value,
    classroomMargin: classroomMargin?.value,
    tutorSubjectMargin: tutorSubjectLevel.margin?.value,
    classroomFamilyPriceMinor: classroomLevel.price?.value,
    agreedFamilyPriceMinor: input.agreedHourlyMinor ?? undefined,
    tutorSubjectFamilyPriceMinor: tutorSubjectLevel.price?.value,
    subjectFamilyPriceMinor: subjectLevel.price?.value,
    organizationFamilyPriceMinor: organizationLevel.price?.value,
  });
  if (!settings) return null;
  const pay = payFx
    ? {
        payCurrency: payFx.payCurrency,
        billingCurrency: payFx.billingCurrency,
        rate: payFx.rate!,
        ...(payFx.rateId ? { rateId: payFx.rateId } : {}),
      }
    : undefined;
  const rateSetting = {
    student: studentRate,
    classroom: classroomRate,
    tutor: tutorRate,
    subject: subjectRate,
    organization: organizationRate,
  }[settings.tutorRateSource]!;
  const payShare =
    input.payShare && input.payShare.count > 1 && settings.tutorRateSource !== 'student'
      ? input.payShare
      : null;
  const marginSetting = {
    student_family_price: familyPrice.student,
    classroom_family_price: classroomLevel.price,
    classroom: classroomMargin,
    agreed_family_price: { id: 'agreed_at_booking', gradeId: null },
    tutor_subject_family_price: tutorSubjectLevel.price,
    tutor_subject_margin: tutorSubjectLevel.margin,
    subject_family_price: subjectLevel.price,
    subject: subjectMargin,
    organization_family_price: organizationLevel.price,
    organization: organizationLevel.margin,
  }[settings.marginSource]!;
  const undiscounted = calculateLessonPrice({
    ...settings,
    baseMinutes: input.baseMinutes,
    lessonMinutes: input.lessonMinutes,
    discountMinor: 0,
    payFx: pay,
    ...(payShare ? { payShare } : {}),
    ...(input.roundingStepMinor ? { roundingStepMinor: input.roundingStepMinor } : {}),
  });
  const { discountMinor, discounts } = calculateLessonDiscounts(
    undiscounted.familySubtotalMinor,
    [
      ...discountRulesAt(curriculum.discounts ?? [], lessonDate),
      ...(input.offerRules ?? []),
    ],
    // ADR-026: automatic offers come out of the margin and never make a loss.
    Math.max(undiscounted.marginMinor, 0),
  );
  const price = {
    ...undiscounted,
    discountMinor,
    familySubtotalMinor: undiscounted.familySubtotalMinor - discountMinor,
  };
  const snapshot = {
    lessonDate,
    baseMinutes: input.baseMinutes,
    lessonMinutes: input.lessonMinutes,
    tutorRateSettingId: rateSetting.id,
    marginSettingId: marginSetting.id,
    // Named only when a price for the grade applied, so other quotes keep their versions.
    ...(rateSetting.gradeId ? { tutorRateGradeId: rateSetting.gradeId } : {}),
    ...(marginSetting.gradeId ? { marginGradeId: marginSetting.gradeId } : {}),
    ...settings,
    ...(pay ? { payFx: pay } : {}),
    ...(payShare ? { payShare } : {}),
    ...(input.roundingStepMinor ? { roundingStepMinor: input.roundingStepMinor } : {}),
    ...(academyFx
      ? {
          academyFx: {
            payCurrency: academyFx.payCurrency,
            billingCurrency: academyFx.billingCurrency,
            rate: academyFx.rate!,
            ...(academyFx.rateId ? { rateId: academyFx.rateId } : {}),
          },
        }
      : {}),
    ...price,
    ...(discounts.length ? { discounts } : {}),
    ...taxAdjustments(
      price.familySubtotalMinor,
      taxSettingAt(curriculum.taxRates, lessonDate),
    ),
  };
  const version = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  return { version, snapshot };
}

interface AdjustableSnapshot extends LessonPriceAdjustments {
  tutorPayMinor: number;
  marginMinor: number;
  discountMinor: number;
  familySubtotalMinor: number;
}

function sumDiscounts(discounts: readonly AppliedLessonDiscount[] | undefined) {
  return (discounts ?? []).reduce((total, item) => total + item.discountMinor, 0);
}

/**
 * Re-applies the discount rules and tax in effect now to a snapshot priced
 * earlier (such as a booking quote), keeping its locked rate, margin and any
 * discount that is not a rule (an introductory offer). Discounts and tax follow their
 * effective dates for existing classrooms (REQ-014, REQ-017); rates and
 * margins stay locked at booking (REQ-019). Returns the snapshot itself when
 * nothing changed, so existing charges keep their fingerprints.
 */
export function withCurrentAdjustments<T extends AdjustableSnapshot>(
  priced: T,
  current: Pick<
    AdjustableSnapshot,
    'discounts' | 'taxSettingId' | 'taxBasisPoints' | 'taxInclusive' | 'taxLabel'
  >,
): T {
  const sameDiscounts =
    JSON.stringify(priced.discounts ?? []) === JSON.stringify(current.discounts ?? []);
  const sameTax =
    priced.taxSettingId === current.taxSettingId &&
    priced.taxBasisPoints === current.taxBasisPoints &&
    priced.taxInclusive === current.taxInclusive &&
    priced.taxLabel === current.taxLabel;
  if (sameDiscounts && sameTax) return priced;
  const otherDiscountMinor = Math.max(
    priced.discountMinor - sumDiscounts(priced.discounts),
    0,
  );
  const undiscounted = priced.tutorPayMinor + priced.marginMinor;
  // Re-cap the current rules against what is left after the non-rule discount.
  const ruleBudget = Math.max(undiscounted - otherDiscountMinor, 0);
  const rules: LessonDiscountRule[] = (current.discounts ?? []).map((item) => ({
    settingId: item.settingId,
    scope: item.scope,
    ...(item.label ? { label: item.label } : {}),
    value: { kind: 'fixed', minorUnits: item.discountMinor },
  }));
  // ADR-026: automatic offers never take the lesson below zero margin, after
  // any non-rule discount (an introductory offer) has had its share.
  const { discountMinor, discounts } = calculateLessonDiscounts(
    ruleBudget,
    rules,
    priced.marginMinor - otherDiscountMinor,
  );
  const familySubtotalMinor = ruleBudget - discountMinor;
  const {
    discounts: _discounts,
    taxSettingId: _taxSettingId,
    taxBasisPoints: _taxBasisPoints,
    taxInclusive: _taxInclusive,
    taxLabel: _taxLabel,
    taxMinor: _taxMinor,
    familyTotalMinor: _familyTotalMinor,
    ...rest
  } = priced;
  const tax =
    current.taxSettingId && current.taxBasisPoints
      ? {
          settingId: current.taxSettingId,
          basisPoints: current.taxBasisPoints,
          inclusive: current.taxInclusive ?? false,
          label: current.taxLabel ?? 'Tax',
        }
      : null;
  return {
    ...rest,
    discountMinor: otherDiscountMinor + discountMinor,
    familySubtotalMinor,
    ...(discounts.length ? { discounts } : {}),
    ...taxAdjustments(familySubtotalMinor, tax),
  } as T;
}

/** Recomputes the tax fields after a snapshot's family subtotal changed (such as an introductory offer). */
export function retaxSnapshot<T extends AdjustableSnapshot>(snapshot: T): T {
  if (!snapshot.taxSettingId || !snapshot.taxBasisPoints) return snapshot;
  return {
    ...snapshot,
    ...taxAdjustments(snapshot.familySubtotalMinor, {
      settingId: snapshot.taxSettingId,
      basisPoints: snapshot.taxBasisPoints,
      inclusive: snapshot.taxInclusive ?? false,
      label: snapshot.taxLabel ?? 'Tax',
    }),
  };
}
