import type { Prisma, PrismaClient } from '@prisma/client';
import type { LessonDiscountRule } from './lesson-price';
import {
  buildEffectiveLessonQuote,
  type DiscountSetting,
  type QuoteInput,
} from './effective-lesson-quote';
import type { PayFx } from './tutor-pay-fx';

interface PricingRequest extends Omit<QuoteInput, 'curriculum' | 'offerRules'> {
  orgId: string;
  currency: string;
  subjectId: string;
  qualifiedTutorProfileId?: string;
  classroomId?: string;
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
}

type PricingReader = Pick<PrismaClient['tutoringPricingSetting'], 'findMany'>;

/** Kinds that set what the tutor is paid: stored in the tutor's pay currency (ADR-026). */
const RATE_KINDS = new Set([
  'subject_rate',
  'tutor_rate',
  'classroom_rate',
  'tutor_classroom_rate',
]);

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
      ...lockedAt,
    },
    { kind: { in: ['tax_rate', 'organization_discount'] }, ...adjustedAt },
    { kind: 'subject_discount', subjectId: request.subjectId, ...adjustedAt },
  ];
  if (request.qualifiedTutorProfileId) {
    // A family price for the tutor (ADR-026) is known before any classroom
    // exists, so it prices the first booking. Locked at booking like the margin.
    scopes.push(
      {
        // ADR-027: a margin for the tutor sits at the same levels.
        kind: { in: ['tutor_family_price', 'tutor_margin'] },
        tutorProfileId: request.qualifiedTutorProfileId,
        ...lockedAt,
      },
      {
        kind: { in: ['tutor_subject_family_price', 'tutor_subject_margin'] },
        subjectId: request.subjectId,
        tutorProfileId: request.qualifiedTutorProfileId,
        ...lockedAt,
      },
    );
    scopes.push({
      kind: 'tutor_rate',
      subjectId: request.subjectId,
      tutorProfileId: request.qualifiedTutorProfileId,
      approvedAt: { lte: request.quotedAt },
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
  const rows = await reader.findMany({
    where: {
      orgId: request.orgId,
      currency: payCurrencies.size
        ? { in: [request.currency, ...payCurrencies] }
        : request.currency,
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
      label: true,
      taxInclusive: true,
      createdAt: true,
    },
  });
  // Tutor pay is in the tutor's pay currency; everything families pay is in the billing currency.
  const inCurrency = (kind: string, rateCurrency: string) =>
    rows.filter(
      (row) =>
        row.kind === kind &&
        row.currency === (RATE_KINDS.has(kind) ? rateCurrency : request.currency),
    );
  const rates = (kind: string, rateCurrency = request.currency) =>
    inCurrency(kind, rateCurrency).map((row) => ({
      id: row.id,
      effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
      value: row.amount,
      approvedAt: row.approvedAt,
      createdAt: row.createdAt,
    }));
  const margins = (kind: string): QuoteInput['curriculum']['organizationMargins'] =>
    inCurrency(kind, request.currency).map((row) => {
      const { id, effectiveFrom, marginUnit, amount, createdAt } = row;
      if (marginUnit !== 'fixed' && marginUnit !== 'percentage') {
        throw new Error('Invalid persisted margin unit');
      }
      return {
        id,
        effectiveFrom: effectiveFrom.toISOString().slice(0, 10),
        createdAt,
        value:
          marginUnit === 'fixed'
            ? { kind: marginUnit, minorUnits: amount }
            : { kind: marginUnit, basisPoints: amount },
      };
    });
  const discountScopes: Record<string, DiscountSetting['scope']> = {
    organization_discount: 'organization',
    subject_discount: 'subject',
    classroom_discount: 'classroom',
    family_discount: 'family',
  };
  const discounts: DiscountSetting[] = rows.flatMap((row) => {
    const scope = discountScopes[row.kind];
    if (row.currency !== request.currency) return [];
    if (!scope) return [];
    if (row.marginUnit !== 'fixed' && row.marginUnit !== 'percentage') {
      throw new Error('Invalid persisted discount unit');
    }
    return [
      {
        id: row.id,
        scope,
        scopeId: row.subjectId ?? row.classroomId ?? row.billingFamilyId ?? '',
        effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
        ...(row.label ? { label: row.label } : {}),
        value:
          row.marginUnit === 'fixed'
            ? { kind: 'fixed' as const, minorUnits: row.amount }
            : { kind: 'percentage' as const, basisPoints: row.amount },
      },
    ];
  });
  const taxRates = inCurrency('tax_rate', request.currency).map((row) => ({
    id: row.id,
    effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
    value: {
      basisPoints: row.amount,
      inclusive: row.taxInclusive ?? false,
      label: row.label ?? 'Tax',
    },
  }));
  const shared = {
    discounts,
    taxRates,
    organizationMargins: margins('organization_margin'),
    subjectMargins: margins('subject_margin'),
    classroomMargins: margins('classroom_margin'),
    tutorMargins: margins('tutor_margin'),
    tutorSubjectMargins: margins('tutor_subject_margin'),
    familyPrices: {
      organization: rates('organization_family_price'),
      subject: rates('subject_family_price'),
      tutor: rates('tutor_family_price'),
      tutorSubject: rates('tutor_subject_family_price'),
      classroom: rates('classroom_family_price'),
    },
  };
  const curricula = new Map<string, QuoteInput['curriculum']>();
  const curriculumIn = (rateCurrency: string) => {
    let curriculum = curricula.get(rateCurrency);
    if (!curriculum) {
      curriculum = {
        ...shared,
        subjectRates: rates('subject_rate', rateCurrency),
        tutorRates: rates('tutor_rate', rateCurrency),
        classroomRates: rates('classroom_rate', rateCurrency),
        tutorClassroomRates: rates('tutor_classroom_rate', rateCurrency),
      };
      curricula.set(rateCurrency, curriculum);
    }
    return curriculum;
  };
  for (const lessonDate of lessonDates) {
    const payFx = request.pay?.get(lessonDate) ?? null;
    quotes.set(
      lessonDate,
      buildEffectiveLessonQuote({
        lessonDate,
        quotedAt: request.quotedAt,
        baseMinutes: request.baseMinutes,
        lessonMinutes: request.lessonMinutes,
        curriculum: curriculumIn(payFx?.payCurrency ?? request.currency),
        offerRules: request.offerRules?.get(lessonDate),
        payFx,
      }),
    );
  }
  return quotes;
}
