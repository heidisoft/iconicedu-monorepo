import type { Prisma, PrismaClient } from '@prisma/client';
import type { LessonDiscountRule } from './lesson-price';
import {
  buildEffectiveLessonQuote,
  type DiscountSetting,
  type QuoteInput,
} from './effective-lesson-quote';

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
        kind: 'tutor_family_price',
        tutorProfileId: request.qualifiedTutorProfileId,
        ...lockedAt,
      },
      {
        kind: 'tutor_subject_family_price',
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
  const rows = await reader.findMany({
    where: {
      orgId: request.orgId,
      currency: request.currency,
      effectiveFrom: { lte: effectiveDate },
      OR: scopes,
    },
    select: {
      id: true,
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
    },
  });
  const rates = (kind: string) =>
    rows
      .filter((row) => row.kind === kind)
      .map((row) => ({
        id: row.id,
        effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
        value: row.amount,
        approvedAt: row.approvedAt,
      }));
  const margins = (kind: string): QuoteInput['curriculum']['organizationMargins'] =>
    rows
      .filter((row) => row.kind === kind)
      .map((row) => {
        const { id, effectiveFrom, marginUnit, amount } = row;
        if (marginUnit !== 'fixed' && marginUnit !== 'percentage') {
          throw new Error('Invalid persisted margin unit');
        }
        return {
          id,
          effectiveFrom: effectiveFrom.toISOString().slice(0, 10),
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
  const taxRates = rows
    .filter((row) => row.kind === 'tax_rate')
    .map((row) => ({
      id: row.id,
      effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
      value: {
        basisPoints: row.amount,
        inclusive: row.taxInclusive ?? false,
        label: row.label ?? 'Tax',
      },
    }));
  const curriculum = {
    discounts,
    taxRates,
    subjectRates: rates('subject_rate'),
    tutorRates: rates('tutor_rate'),
    classroomRates: rates('classroom_rate'),
    tutorClassroomRates: rates('tutor_classroom_rate'),
    organizationMargins: margins('organization_margin'),
    subjectMargins: margins('subject_margin'),
    classroomMargins: margins('classroom_margin'),
    familyPrices: {
      organization: rates('organization_family_price'),
      subject: rates('subject_family_price'),
      tutor: rates('tutor_family_price'),
      tutorSubject: rates('tutor_subject_family_price'),
      classroom: rates('classroom_family_price'),
    },
  };
  for (const lessonDate of lessonDates) {
    quotes.set(
      lessonDate,
      buildEffectiveLessonQuote({
        lessonDate,
        quotedAt: request.quotedAt,
        baseMinutes: request.baseMinutes,
        lessonMinutes: request.lessonMinutes,
        curriculum,
        offerRules: request.offerRules?.get(lessonDate),
      }),
    );
  }
  return quotes;
}
