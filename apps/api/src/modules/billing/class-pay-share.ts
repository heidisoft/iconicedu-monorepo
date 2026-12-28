import type { PrismaClient } from '@prisma/client';
import type { ClassPayShare } from './lesson-price';

type Db = Pick<PrismaClient, '$queryRaw'>;

/** Part of a student's time in billing that a pause or a withdrawal changed. */
export interface EnrollmentAbsence {
  kind: string;
  /** Billing-timezone calendar dates, YYYY-MM-DD. */
  effectiveFrom: string;
  resumeOn?: string | null;
  createdAt: Date;
}

/**
 * Whether a student is away from their class on a date: after they left, or while
 * paused. A one-to-one class is taken off the calendar instead; a group class goes on
 * for the others, so the date decides (ADR-042 §4).
 */
export function isAwayOn(changes: readonly EnrollmentAbsence[], date: string): boolean {
  const pauses: Array<{ from: string; until: string | null }> = [];
  const sorted = [...changes].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );
  for (const change of sorted) {
    if (change.kind === 'withdrawal' && change.effectiveFrom <= date) return true;
    if (change.kind === 'pause')
      pauses.push({ from: change.effectiveFrom, until: change.resumeOn ?? null });
    if (change.kind === 'resume')
      for (const pause of pauses)
        if (!pause.until || pause.until > change.effectiveFrom)
          pause.until = change.effectiveFrom;
  }
  return pauses.some(
    (pause) => pause.from <= date && (!pause.until || date < pause.until),
  );
}

interface ClassEnrollment {
  id: string;
  billingStartDate: string;
  absences: EnrollmentAbsence[];
}

/**
 * ADR-042 §4: how the tutor's pay for a class is split on each date, for one
 * enrollment. It counts the students in billing on that date, in the order they
 * joined, so someone joining or leaving later never changes an earlier lesson. Dates
 * with one student (every one-to-one class) are left out: nothing is split.
 */
export async function readClassShares(
  db: Db,
  input: {
    orgId: string;
    classroomId: string | null;
    enrollmentId: string;
    dates: readonly string[];
  },
): Promise<Map<string, ClassPayShare>> {
  const shares = new Map<string, ClassPayShare>();
  if (!input.classroomId || !input.dates.length) return shares;
  const rows = await db.$queryRaw<
    Array<{
      id: string;
      billingStartDate: string;
      absences: Array<Omit<EnrollmentAbsence, 'createdAt'> & { createdAt: string }>;
    }>
  >`
    select enrollment.id,
           to_char(enrollment.billing_start_date, 'YYYY-MM-DD') as "billingStartDate",
           coalesce((
             select jsonb_agg(jsonb_build_object(
                      'kind', change.kind,
                      'effectiveFrom', to_char(change.effective_from, 'YYYY-MM-DD'),
                      'resumeOn', to_char(change.resume_on, 'YYYY-MM-DD'),
                      'createdAt', change.created_at))
               from public.tutoring_enrollment_changes change
              where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
                and change.kind in ('pause', 'resume', 'withdrawal')), '[]'::jsonb) as absences
      from public.tutoring_enrollments enrollment
     where enrollment.org_id = ${input.orgId}::uuid
       and enrollment.classroom_id = ${input.classroomId}::uuid
     order by enrollment.created_at, enrollment.id
  `;
  if (rows.length < 2) return shares;
  const enrollments = rows.map((row) => ({
    ...row,
    absences: row.absences.map((change) => ({
      ...change,
      createdAt: new Date(change.createdAt),
    })),
  }));
  for (const date of input.dates) {
    const share = classShareOn(enrollments, input.enrollmentId, date);
    if (share) shares.set(date, share);
  }
  return shares;
}

/** One student's place among those in billing on a date; null when there is no split. */
export function classShareOn(
  enrollments: readonly ClassEnrollment[],
  enrollmentId: string,
  date: string,
): ClassPayShare | null {
  const present = enrollments.filter(
    (row) => row.billingStartDate <= date && !isAwayOn(row.absences, date),
  );
  const index = present.findIndex((row) => row.id === enrollmentId);
  return present.length > 1 && index >= 0 ? { count: present.length, index } : null;
}

/** What `priceEnrolledLesson` needs to know about the enrolled student on one date. */
export async function studentPricingOn(
  db: Db,
  input: {
    orgId: string;
    classroomId: string | null;
    enrollmentId: string;
    learnerProfileId: string;
    billingDate: string;
  },
): Promise<{ learnerProfileId: string; share: ClassPayShare | null }> {
  const { learnerProfileId, billingDate, ...enrollment } = input;
  const shares = await readClassShares(db, { ...enrollment, dates: [billingDate] });
  return { learnerProfileId, share: shares.get(billingDate) ?? null };
}
