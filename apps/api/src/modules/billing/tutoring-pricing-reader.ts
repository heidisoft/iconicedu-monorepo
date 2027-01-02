import type { Prisma, PrismaClient } from '@prisma/client';
import type { ClassPayShare, LessonDiscountRule } from './lesson-price';
import {
  buildEffectiveLessonQuote,
  type DiscountSetting,
  type QuoteInput,
} from './effective-lesson-quote';
import { parseGradeLevel } from '@iconicedu/shared-types';
import { payToBillingMinor, type PayFx } from './tutor-pay-fx';

interface PricingRequest extends Omit<QuoteInput, 'curriculum' | 'offerRules'> {
  orgId: string;
  currency: string;
  subjectId: string;
  qualifiedTutorProfileId?: string;
  classroomId?: string;
  /** ADR-042: the student the lesson is priced for, so their own prices in the class apply. */
  learnerProfileId?: string;
  /**
   * ADR-043: the student's grade, whose subject and tutor prices come before those for
   * every grade. Always given, so no caller leaves it out by accident: null means there is
   * no student yet, or their grade isn't known.
   */
  gradeId: string | null;
  /**
   * ADR-043 §5: the hourly price the family agreed to, in `currency`. It comes before the
   * tutor's, subject's and academy's prices, and after a price set for the class.
   */
  agreedHourlyMinor?: number | null;
  /**
   * ADR-042: how a group lesson's tutor pay is split on each lesson date, from
   * `readClassShares`. Dates without one aren't split.
   */
  payShares?: ReadonlyMap<string, ClassPayShare>;
  /**
   * Classroom overrides are effective-dated by staff after booking, so a
   * booked lesson reads them as of this time while organization, subject and
   * tutor settings stay locked at `quotedAt` (REQ-019). Defaults to `quotedAt`.
   */
  classroomSettingsAsOf?: Date;
  /**
   * The billing family the lesson is charged to, so its family discounts apply
   * (REQ-014). Omitted while booking, before a family is chosen.
   */
  billingFamilyId?: string;
  /** Automatic offers by lesson date (ADR-023), from `readOffersForDates`. */
  offerRules?: ReadonlyMap<string, readonly LessonDiscountRule[]>;
  /**
   * ADR-026 step 2: how the tutor is paid on each lesson date, from
   * `readTutorPay`. Tutor rates are read in the pay currency for those dates.
   * Leave out only where no tutor is known (the subject's default rate).
   */
  pay?: ReadonlyMap<string, PayFx | null>;
  /**
   * ADR-035 phase 3: the family pays in `currency`, not the academy currency.
   * Settings set only in the academy currency apply too: fixed amounts are
   * converted at each lesson month's rate (`fx`, from `readAcademyFx`), and
   * percentages and tax carry over. A setting in the family's currency wins
   * over one in the academy currency from the same date.
   */
  academy?: { currency: string; fx: ReadonlyMap<string, PayFx | null> };
  /** ADR-035: the step lesson prices are rounded up to, in minor units, in any currency. */
  roundingStepMinor?: number;
}

type PricingReader = Pick<PrismaClient['tutoringPricingSetting'], 'findMany'>;

export function parsePricingDate(date: string) {
  const effectiveDate = new Date(`${date}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Number.isNaN(effectiveDate.getTime()) ||
    effectiveDate.toISOString().slice(0, 10) !== date
  ) {
    throw new RangeError('Invalid lesson date');
  }
  return effectiveDate;
}

/**
 * Internal API helper: the caller authorizes the enrollment and verifies tutor
 * eligibility. Prices several lesson dates from one read of the settings in
 * effect on or before the latest date. Each date uses the rates effective on that date.
 */
export async function readEffectiveLessonQuotes(
  reader: PricingReader,
  request: Omit<PricingRequest, 'lessonDate'>,
  lessonDates: readonly string[],
) {
  const quotes = new Map<string, ReturnType<typeof buildEffectiveLessonQuote>>();
  if (!lessonDates.length) return quotes;
  const latestDate = [...lessonDates].sort().at(-1)!;
  for (const date of lessonDates) parsePricingDate(date);
  const effectiveDate = parsePricingDate(latestDate);
  // ADR-043: prices for the student's grade, and those for every grade.
  // Older profiles hold a label ("Grade 6") or another spelling, so the grade is read first.
  const gradeId = parseGradeLevel(request.gradeId) ?? request.gradeId;
  const forGrade = gradeId
    ? { AND: [{ OR: [{ gradeId: null }, { gradeId }] }] }
    : { gradeId: null };
  const lockedAt = { createdAt: { lte: request.quotedAt } };
  // Discounts and tax follow their effective dates for existing classrooms
  // (REQ-014, REQ-017), so they are read as of the same time as classroom overrides.
  const adjustedAt = {
    createdAt: { lte: request.classroomSettingsAsOf ?? request.quotedAt },
  };
  const scopes: Prisma.TutoringPricingSettingWhereInput[] = [
    { kind: { in: ['organization_margin', 'organization_family_price'] }, ...lockedAt },
    {
      kind: { in: ['subject_rate', 'subject_margin', 'subject_family_price'] },
      subjectId: request.subjectId,
      ...forGrade,
      ...lockedAt,
    },
    { kind: 'organization_rate', ...lockedAt },
    { kind: { in: ['tax_rate', 'organization_discount'] }, ...adjustedAt },
    { kind: 'subject_discount', subjectId: request.subjectId, ...adjustedAt },
  ];
  if (request.qualifiedTutorProfileId) {
    // A family price for the tutor (ADR-026) is known before any classroom
    // exists, so it prices the first booking. Locked at booking like the margin.
    scopes.push({
      // ADR-027: a margin for the tutor sits at the same level. ADR-043 §8: rows for
      // all their subjects (`tutor_family_price`, `tutor_margin`) are only history.
      kind: { in: ['tutor_subject_family_price', 'tutor_subject_margin'] },
      subjectId: request.subjectId,
      tutorProfileId: request.qualifiedTutorProfileId,
      ...forGrade,
      ...lockedAt,
    });
    scopes.push({
      kind: 'tutor_rate',
      subjectId: request.subjectId,
      tutorProfileId: request.qualifiedTutorProfileId,
      approvedAt: { lte: request.quotedAt },
      ...forGrade,
      ...lockedAt,
    });
  }
  if (request.classroomId && request.qualifiedTutorProfileId) {
    // The tutor's own rate for this classroom counts only while they teach it,
    // once approved, and changes existing classrooms like a staff override.
    scopes.push({
      kind: 'tutor_classroom_rate',
      classroomId: request.classroomId,
      tutorProfileId: request.qualifiedTutorProfileId,
      approvedAt: { lte: request.classroomSettingsAsOf ?? request.quotedAt },
      ...adjustedAt,
    });
  }
  if (request.classroomId) {
    scopes.push({
      kind: {
        in: [
          'classroom_rate',
          'classroom_margin',
          'classroom_discount',
          'classroom_family_price',
        ],
      },
      classroomId: request.classroomId,
      learnerProfileId: null,
      ...adjustedAt,
    });
    if (request.learnerProfileId)
      scopes.push({
        kind: { in: ['classroom_rate', 'classroom_family_price'] },
        classroomId: request.classroomId,
        learnerProfileId: request.learnerProfileId,
        ...adjustedAt,
      });
  }
  if (request.billingFamilyId) {
    scopes.push({
      kind: 'family_discount',
      billingFamilyId: request.billingFamilyId,
      ...adjustedAt,
    });
  }
  const payCurrencies = new Set(
    [...(request.pay?.values() ?? [])].flatMap((pay) => (pay ? [pay.payCurrency] : [])),
  );
  const academy =
    request.academy && request.academy.currency !== request.currency
      ? request.academy
      : undefined;
  const currencies = new Set([
    request.currency,
    ...payCurrencies,
    ...(academy ? [academy.currency] : []),
  ]);
  const rows = await reader.findMany({
    where: {
      orgId: request.orgId,
      currency: currencies.size > 1 ? { in: [...currencies] } : request.currency,
      effectiveFrom: { lte: effectiveDate },
      OR: scopes,
    },
    select: {
      id: true,
      currency: true,
      kind: true,
      amount: true,
      marginUnit: true,
      effectiveFrom: true,
      approvedAt: true,
      subjectId: true,
      classroomId: true,
      billingFamilyId: true,
      learnerProfileId: true,
      gradeId: true,
      label: true,
      taxInclusive: true,
      createdAt: true,
    },
  });
  type Row = (typeof rows)[number];
  // Tutor pay is in the tutor's pay currency; everything families pay is in the billing currency.
  const rates = (kind: string, rateCurrency: string, forStudent = false) =>
    rows
      .filter(
        (row) =>
          row.kind === kind &&
          row.currency === rateCurrency &&
          Boolean(row.learnerProfileId) === forStudent,
      )
      .map(rateOf);

  /**
   * What the family pays is set in its currency. ADR-035: in a family currency
   * other than the academy's, academy-currency rows apply too, converted at the
   * month's rate. Family-currency rows come first, so they win a same-date tie.
   * Null when a conversion is needed but no rate is known.
   */
  const familyRows = (
    kind: string,
    fx: PayFx | null,
    forStudent = false,
  ): Row[] | null => {
    const inScope = rows.filter(
      (row) => row.kind === kind && Boolean(row.learnerProfileId) === forStudent,
    );
    const own = inScope.filter((row) => row.currency === request.currency);
    if (!academy) return own;
    // ADR-043 §5: a class has one price per currency, so once it has one in the family's,
    // a later one in the academy's is for other families.
    const ownSince =
      kind === 'classroom_family_price'
        ? own.map((row) => dateOf(row.effectiveFrom)).sort()[0]
        : undefined;
    const fromAcademy = inScope.filter(
      (row) =>
        row.currency === academy.currency &&
        (!ownSince || dateOf(row.effectiveFrom) < ownSince),
    );
    if (!fromAcademy.length) return own;
    // Fixed amounts are converted; percentages and the tax rate carry over as they are.
    const converts = (row: Row) =>
      kind !== 'tax_rate' &&
      (kind.endsWith('_family_price') || (row.marginUnit ?? 'fixed') === 'fixed');
    if (fromAcademy.some(converts) && !fx?.rate) return null;
    const step = BigInt(request.roundingStepMinor ?? 1);
    return [
      ...own,
      ...fromAcademy.map((row) => {
        if (!converts(row)) return row;
        let amount = payToBillingMinor(
          row.amount,
          academy.currency,
          request.currency,
          fx!.rate!,
        );
        // A converted hourly family price is rounded up like any family-currency price.
        if (kind.endsWith('_family_price') && amount > 0)
          amount = Number(((BigInt(amount) + step - 1n) / step) * step);
        return { ...row, amount };
      }),
    ];
  };
  const discountScopes: Record<string, DiscountSetting['scope']> = {
    organization_discount: 'organization',
    subject_discount: 'subject',
    classroom_discount: 'classroom',
    family_discount: 'family',
  };
  const familySide = (fx: PayFx | null) => {
    const read = (kind: string) => familyRows(kind, fx);
    const margins = (kind: string) => read(kind)?.map(marginOf) ?? null;
    const prices = (kind: string) => read(kind)?.map(rateOf) ?? null;
    const discounts = Object.keys(discountScopes).flatMap((kind) =>
      (read(kind) ?? [null]).map((row) =>
        row ? discountOf(row, discountScopes[kind]!) : null,
      ),
    );
    const parts = {
      taxRates: read('tax_rate')?.map(taxOf) ?? null,
      organizationMargins: margins('organization_margin'),
      subjectMargins: margins('subject_margin'),
      classroomMargins: margins('classroom_margin'),
      tutorSubjectMargins: margins('tutor_subject_margin'),
      organization: prices('organization_family_price'),
      subject: prices('subject_family_price'),
      tutorSubject: prices('tutor_subject_family_price'),
      classroom: prices('classroom_family_price'),
      student: familyRows('classroom_family_price', fx, true)?.map(rateOf) ?? null,
    };
    if (discounts.includes(null) || Object.values(parts).some((part) => part === null))
      return null;
    return {
      discounts: discounts as DiscountSetting[],
      taxRates: parts.taxRates!,
      organizationMargins: parts.organizationMargins!,
      subjectMargins: parts.subjectMargins!,
      classroomMargins: parts.classroomMargins!,
      tutorSubjectMargins: parts.tutorSubjectMargins!,
      familyPrices: {
        organization: parts.organization!,
        subject: parts.subject!,
        tutorSubject: parts.tutorSubject!,
        classroom: parts.classroom!,
        student: parts.student!,
      },
    };
  };
  const curricula = new Map<string, QuoteInput['curriculum'] | null>();
  const curriculumIn = (rateCurrency: string, fx: PayFx | null) => {
    const key = `${rateCurrency}|${fx?.rateId ?? fx?.rate ?? ''}`;
    if (!curricula.has(key)) {
      const shared = familySide(fx);
      curricula.set(
        key,
        shared && {
          ...shared,
          organizationRates: rates('organization_rate', rateCurrency),
          studentRates: rates('classroom_rate', rateCurrency, true),
          subjectRates: rates('subject_rate', rateCurrency),
          tutorRates: rates('tutor_rate', rateCurrency),
          classroomRates: rates('classroom_rate', rateCurrency),
          tutorClassroomRates: rates('tutor_classroom_rate', rateCurrency),
        },
      );
    }
    return curricula.get(key)!;
  };
  for (const lessonDate of lessonDates) {
    const payFx = request.pay?.get(lessonDate) ?? null;
    const academyFx = academy ? (academy.fx.get(lessonDate) ?? null) : null;
    const curriculum = curriculumIn(payFx?.payCurrency ?? request.currency, academyFx);
    quotes.set(
      lessonDate,
      curriculum
        ? buildEffectiveLessonQuote({
            lessonDate,
            quotedAt: request.quotedAt,
            baseMinutes: request.baseMinutes,
            lessonMinutes: request.lessonMinutes,
            curriculum,
            offerRules: request.offerRules?.get(lessonDate),
            payFx,
            agreedHourlyMinor: request.agreedHourlyMinor ?? null,
            payShare: request.payShares?.get(lessonDate) ?? null,
            ...(academy
              ? {
                  academyFx: academyFx ?? {
                    payCurrency: academy.currency,
                    billingCurrency: request.currency,
                    rate: null,
                  },
                }
              : {}),
            ...(request.roundingStepMinor
              ? { roundingStepMinor: request.roundingStepMinor }
              : {}),
          })
        : null,
    );
  }
  return quotes;
}

type SettingRow = {
  id: string;
  currency: string;
  kind: string;
  amount: number;
  marginUnit: string | null;
  effectiveFrom: Date;
  approvedAt: Date | null;
  subjectId: string | null;
  classroomId: string | null;
  billingFamilyId: string | null;
  learnerProfileId?: string | null;
  label: string | null;
  taxInclusive: boolean | null;
  createdAt: Date;
  gradeId?: string | null;
};

const dateOf = (date: Date) => date.toISOString().slice(0, 10);

function rateOf(row: SettingRow) {
  return {
    id: row.id,
    effectiveFrom: dateOf(row.effectiveFrom),
    value: row.amount,
    approvedAt: row.approvedAt,
    createdAt: row.createdAt,
    gradeId: row.gradeId ?? null,
  };
}

function marginOf(
  row: SettingRow,
): QuoteInput['curriculum']['organizationMargins'][number] {
  const { id, effectiveFrom, marginUnit, amount, createdAt, gradeId = null } = row;
  if (marginUnit !== 'fixed' && marginUnit !== 'percentage') {
    throw new Error('Invalid persisted margin unit');
  }
  return {
    id,
    effectiveFrom: dateOf(effectiveFrom),
    createdAt,
    gradeId,
    value:
      marginUnit === 'fixed'
        ? { kind: marginUnit, minorUnits: amount }
        : { kind: marginUnit, basisPoints: amount },
  };
}

function discountOf(row: SettingRow, scope: DiscountSetting['scope']): DiscountSetting {
  if (row.marginUnit !== 'fixed' && row.marginUnit !== 'percentage') {
    throw new Error('Invalid persisted discount unit');
  }
  return {
    id: row.id,
    scope,
    scopeId: row.subjectId ?? row.classroomId ?? row.billingFamilyId ?? '',
    effectiveFrom: dateOf(row.effectiveFrom),
    ...(row.label ? { label: row.label } : {}),
    value:
      row.marginUnit === 'fixed'
        ? { kind: 'fixed' as const, minorUnits: row.amount }
        : { kind: 'percentage' as const, basisPoints: row.amount },
  };
}

function taxOf(row: SettingRow) {
  return {
    id: row.id,
    effectiveFrom: dateOf(row.effectiveFrom),
    value: {
      basisPoints: row.amount,
      inclusive: row.taxInclusive ?? false,
      label: row.label ?? 'Tax',
    },
  };
}
