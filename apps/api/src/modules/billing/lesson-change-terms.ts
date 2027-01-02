import type { PrismaClient } from '@prisma/client';

/** How a cancelled lesson is billed (plan §1.2). */
export type LessonCancellation = 'family_on_time' | 'family_late' | 'tutor';

export interface LessonChangeRecord {
  kind: string;
  cancellation: string | null;
  scheduledStartAt: Date;
  scheduledEndAt: Date;
  createdAt: Date;
  /** #370: the month's allowance forgave this late cancellation. */
  covered?: boolean;
  /** The tutor's share for it, already earned. */
  tutorShareProfileId?: string | null;
  tutorShareMinor?: number;
}

/**
 * The cancellation that stands for a lesson (TASK-014): the latest change
 * decides. A make-up recorded after a cancellation replaces it, so the lesson
 * is billed once, from the make-up's own completion.
 */
export function standingCancellation(changes: readonly LessonChangeRecord[]): {
  cancellation: LessonCancellation;
  startAt: Date;
  endAt: Date;
  covered: boolean;
} | null {
  const latest = [...changes].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  )[0];
  if (!latest || latest.kind !== 'cancellation' || !latest.cancellation) return null;
  return {
    cancellation: latest.cancellation as LessonCancellation,
    startAt: latest.scheduledStartAt,
    endAt: latest.scheduledEndAt,
    covered: latest.covered ?? false,
  };
}

export interface EnrollmentChangeRecord {
  kind: string;
  /** A billing-timezone calendar date, YYYY-MM-DD. */
  effectiveFrom: string;
  tutorProfileId: string | null;
  subjectId: string | null;
  billingFamilyId: string | null;
  applyNewRate: boolean;
  /** ADR-035: the new billing currency, for a `billing_currency` change. */
  currency?: string | null;
  /** ADR-043: the student's new grade, for a `grade` change. */
  gradeId?: string | null;
  /** ADR-043: the family's hourly price agreed with a change that applies a new rate. */
  agreedHourlyMinor?: number | null;
  /** When a `pause` ends, YYYY-MM-DD. */
  resumeOn?: string | null;
  createdAt: Date;
}

export interface EnrollmentTerms {
  tutorProfileId: string;
  subjectId: string;
  billingFamilyId: string;
  /** The currency the lesson is billed in (ADR-035): the hold's until a currency change. */
  currency: string;
  /** Whose rate prices the lesson: the classroom's unless staff applied the new one. */
  pricingTutorProfileId: string;
  pricingSubjectId: string;
  /** ADR-043: the student's grade as staff last recorded it, and the one prices are for. */
  gradeId: string | null;
  pricingGradeId: string | null;
  /** ADR-043: what the family agreed to pay per hour, in `currency`; null when nothing was. */
  agreedHourlyMinor: number | null;
  /** Set when staff applied a new rate: lessons are priced from settings as of then. */
  repricedAt: Date | null;
}

/**
 * The tutor, subject and billing family for a lesson on a billing date
 * (TASK-016, DEP-006). Each dated change applies from its effective date, so
 * earlier lessons keep their tutor, family and rate. A tutor or subject change
 * keeps the classroom's rate unless staff chose to apply the new one (REQ-019).
 * So does a new grade (ADR-043). A change that applies new rates starts a new agreed price.
 * A billing currency change (ADR-035) moves later lessons to the new currency.
 */
export function enrollmentTermsOn(
  base: {
    tutorProfileId: string;
    subjectId: string;
    billingFamilyId: string;
    currency: string;
    gradeId: string | null;
    agreedHourlyMinor: number | null;
  },
  changes: readonly EnrollmentChangeRecord[],
  billingDate: string,
): EnrollmentTerms {
  const terms: EnrollmentTerms = {
    ...base,
    pricingTutorProfileId: base.tutorProfileId,
    pricingSubjectId: base.subjectId,
    pricingGradeId: base.gradeId,
    repricedAt: null,
  };
  /** Prices are read again as of the change, for whoever teaches what to whom now. */
  const reprice = (change: EnrollmentChangeRecord) => {
    terms.pricingTutorProfileId = terms.tutorProfileId;
    terms.pricingSubjectId = terms.subjectId;
    terms.pricingGradeId = terms.gradeId;
    terms.agreedHourlyMinor = change.agreedHourlyMinor ?? null;
    terms.repricedAt = change.createdAt;
  };
  const ordered = [...changes]
    .filter((change) => change.effectiveFrom <= billingDate)
    .sort(
      (a, b) =>
        a.effectiveFrom.localeCompare(b.effectiveFrom) ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    );
  for (const change of ordered) {
    if (change.kind === 'tutor' && change.tutorProfileId) {
      terms.tutorProfileId = change.tutorProfileId;
      if (change.applyNewRate) reprice(change);
    } else if (change.kind === 'subject' && change.subjectId) {
      terms.subjectId = change.subjectId;
      if (change.applyNewRate) reprice(change);
    } else if (change.kind === 'grade' && change.gradeId) {
      terms.gradeId = change.gradeId;
      if (change.applyNewRate) reprice(change);
    } else if (change.kind === 'billing_family' && change.billingFamilyId) {
      terms.billingFamilyId = change.billingFamilyId;
    } else if (change.kind === 'billing_currency' && change.currency) {
      // ADR-035: the booking quote is in the old currency, so lessons from the
      // date are priced from the settings as of the change, for the current
      // tutor and subject.
      terms.currency = change.currency;
      reprice(change);
    }
  }
  return terms;
}

/** Every dated change for these classrooms, by enrollment. */
export async function readEnrollmentChanges(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  enrollmentIds: readonly string[],
): Promise<Map<string, EnrollmentChangeRecord[]>> {
  const byEnrollment = new Map<string, EnrollmentChangeRecord[]>();
  if (!enrollmentIds.length) return byEnrollment;
  const rows = await prisma.$queryRaw<
    Array<EnrollmentChangeRecord & { enrollmentId: string }>
  >`
    select enrollment_id as "enrollmentId", kind,
           to_char(effective_from, 'YYYY-MM-DD') as "effectiveFrom",
           tutor_profile_id as "tutorProfileId", subject_id as "subjectId",
           billing_family_id as "billingFamilyId", apply_new_rate as "applyNewRate",
           currency, grade_id as "gradeId", agreed_hourly_minor as "agreedHourlyMinor",
           to_char(resume_on, 'YYYY-MM-DD') as "resumeOn", created_at as "createdAt"
      from public.tutoring_enrollment_changes
     where org_id = ${orgId}::uuid and enrollment_id = any(${[...enrollmentIds]}::uuid[])
  `;
  for (const { enrollmentId, ...change } of rows)
    byEnrollment.set(enrollmentId, [...(byEnrollment.get(enrollmentId) ?? []), change]);
  return byEnrollment;
}

/** The changes recorded for one lesson, newest first. */
export async function readLessonChanges(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  scope: { orgId: string; enrollmentId: string; occurrenceKey: Date },
): Promise<LessonChangeRecord[]> {
  return prisma.$queryRaw<LessonChangeRecord[]>`
    select kind, cancellation, scheduled_start_at as "scheduledStartAt",
           scheduled_end_at as "scheduledEndAt", created_at as "createdAt",
           allowance_month is not null as covered,
           tutor_share_profile_id as "tutorShareProfileId",
           coalesce(tutor_share_minor, 0)::float8 as "tutorShareMinor"
      from public.tutoring_lesson_changes
     where org_id = ${scope.orgId}::uuid and enrollment_id = ${scope.enrollmentId}::uuid
       and occurrence_key = ${scope.occurrenceKey}::timestamptz
     order by created_at desc
  `;
}
