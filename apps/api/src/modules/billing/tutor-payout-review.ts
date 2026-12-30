import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type {
  TutorEarningLessonVM,
  TutorEarningsPeriodVM,
  TutorPayoutEvidence,
  TutorPayoutReviewVM,
} from '@iconicedu/shared-types';
import { ANSWERS_THIS_LESSON } from './lesson-answers';
import { ON_HOLD_REASON, UNCONFIRMED_REASON } from './tutor-earnings-plan';

/**
 * The check before a tutor is paid (ADR-044). One confirmation is enough to charge a
 * family and earn a tutor's pay, and it can be the tutor's own, so staff look over the
 * month and approve exactly what they saw before a payout is recorded.
 */

/** What is known about who confirmed one lesson. */
export interface LessonEvidence {
  staff: boolean;
  family: boolean;
  tutor: boolean;
  cancelled: boolean;
  reported: boolean;
}

/** Changes whenever a payable lesson or adjustment, or its amount, does. */
export function payoutFingerprint(
  period: Pick<TutorEarningsPeriodVM, 'month' | 'currency' | 'payable' | 'adjustments'>,
) {
  const lines = [
    ...period.payable.map((item) => `${item.key}=${item.payMinor}`),
    ...period.adjustments.map((item) => `${item.key}=${item.deltaMinor}`),
  ].sort();
  return createHash('sha256')
    .update([period.month, period.currency, ...lines].join('\n'))
    .digest('hex');
}

/** A period with nothing in it has nothing to approve. */
export const hasPay = (
  period: Pick<TutorEarningsPeriodVM, 'payable' | 'adjustments'>,
): boolean => period.payable.length > 0 || period.adjustments.length > 0;

export function evidenceOf(
  lesson: Pick<TutorEarningLessonVM, 'kind'>,
  evidence: LessonEvidence | undefined,
): TutorPayoutEvidence {
  // Staff confirm a cover-up themselves; a late cancellation follows the booking's rules.
  if (lesson.kind === 'cover_up') return 'staff';
  if (lesson.kind !== 'lesson') return 'not_needed';
  if (evidence?.staff) return 'staff';
  if (evidence?.family) return 'family';
  if (evidence?.cancelled) return 'not_needed';
  return evidence?.tutor ? 'tutor_only' : 'nobody';
}

/** `enrollment|start` of a lesson row's key, without its kind. */
const lessonOf = (key: string) => key.split('|').slice(0, 2).join('|');

export function buildPayoutReview(input: {
  tutorProfileId: string;
  tutorName: string | null;
  period: TutorEarningsPeriodVM;
  paidOutMinor: number;
  evidence: ReadonlyMap<string, LessonEvidence>;
  approval: PayoutApproval | undefined;
}): TutorPayoutReviewVM {
  const { period, approval } = input;
  const fingerprint = payoutFingerprint(period);
  const waitingFor = (reason: string) =>
    period.other.filter((item) => item.statusReason === reason).length;
  return {
    tutorProfileId: input.tutorProfileId,
    tutorName: input.tutorName,
    currency: period.currency,
    payableMinor: period.totals.payableMinor,
    paidOutMinor: input.paidOutMinor,
    lessons: period.payable.map((item) => {
      const evidence = input.evidence.get(lessonOf(item.key));
      return {
        key: item.key,
        kind: item.kind,
        startAt: item.startAt,
        learnerName: item.learnerName,
        classroomTitle: item.classroomTitle,
        minutes: item.minutes,
        payMinor: item.payMinor,
        evidence: evidenceOf(item, evidence),
        reported: evidence?.reported ?? false,
      };
    }),
    adjustments: period.adjustments,
    unconfirmedCount: waitingFor(UNCONFIRMED_REASON),
    onHoldCount: waitingFor(ON_HOLD_REASON),
    fingerprint,
    approval: approval
      ? {
          approvedAt: approval.createdAt.toISOString(),
          approvedByName: approval.approvedByName,
          approvedMinor: Number(approval.approvedMinor),
          note: approval.note,
          current: approval.fingerprint === fingerprint,
        }
      : null,
  };
}

/** Who confirmed the lessons, by `enrollment|start`. */
export async function readLessonEvidence(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  periods: readonly TutorEarningsPeriodVM[],
): Promise<Map<string, LessonEvidence>> {
  const keys = [
    ...new Set(
      periods.flatMap((period) =>
        period.payable
          .filter((item) => item.kind === 'lesson')
          .map((item) => lessonOf(item.key)),
      ),
    ),
  ];
  if (!keys.length) return new Map();
  const lessons = keys.map((key) => key.split('|') as [string, string]);
  const rows = await prisma.$queryRaw<
    Array<LessonEvidence & { enrollmentId: string; occurrenceKey: Date }>
  >`
    select lesson.enrollment_id as "enrollmentId", lesson.occurrence_key as "occurrenceKey",
           coalesce(answers.staff, false) or exists (
             select 1 from public.lesson_billing_resolutions resolution
              where resolution.org_id = enrollment.org_id
                and resolution.enrollment_id = enrollment.id
                and resolution.occurrence_key = lesson.occurrence_key
                and resolution.undone_at is null) as staff,
           coalesce(answers.family, false) as family,
           coalesce(answers.tutor, false) as tutor,
           coalesce(answers.reported, false) as reported,
           exists (
             select 1 from public.tutoring_lesson_changes change
              where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
                and change.occurrence_key = lesson.occurrence_key
                and change.kind = 'cancellation') as cancelled
      from unnest(${lessons.map(([id]) => id)}::uuid[],
                  ${lessons.map(([, start]) => start)}::timestamptz[])
             as lesson(enrollment_id, occurrence_key)
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = ${orgId}::uuid and enrollment.id = lesson.enrollment_id
      left join lateral (
        select bool_or(completion.status = 'confirmed'
                       and completion.confirmed_by <> completion.profile_id) as staff,
               bool_or(completion.status = 'confirmed' and completion.role <> 'educator'
                       and coalesce(completion.confirmed_by, completion.profile_id)
                           = completion.profile_id) as family,
               bool_or(completion.status = 'confirmed' and completion.role = 'educator') as tutor,
               bool_or(completion.reported_at is not null) as reported
          from public.class_session_completions completion
          join public.class_schedules schedule
            on schedule.org_id = completion.org_id and schedule.id = completion.schedule_id
         where completion.org_id = enrollment.org_id and completion.deleted_at is null
           and schedule.source_learning_space_id = enrollment.classroom_id
           and completion.occurrence_key = lesson.occurrence_key
           and ${ANSWERS_THIS_LESSON}
      ) answers on true
  `;
  return new Map(
    rows.map(({ enrollmentId, occurrenceKey, ...evidence }) => [
      `${enrollmentId}|${occurrenceKey.toISOString()}`,
      evidence,
    ]),
  );
}

export interface PayoutApproval {
  tutorProfileId: string;
  currency: string;
  fingerprint: string;
  approvedMinor: bigint;
  note: string | null;
  approvedByName: string | null;
  createdAt: Date;
}

export const approvalKey = (tutorProfileId: string, currency: string) =>
  `${tutorProfileId}|${currency}`;

/** The latest approval of each tutor's month, by tutor and currency. */
export async function readPayoutApprovals(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  month: string,
): Promise<Map<string, PayoutApproval>> {
  const rows = await prisma.$queryRaw<PayoutApproval[]>`
    select distinct on (review.tutor_profile_id, review.currency)
           review.tutor_profile_id as "tutorProfileId", review.currency, review.fingerprint,
           review.approved_minor as "approvedMinor", review.note,
           review.created_at as "createdAt",
           (select coalesce(nullif(person.display_name, ''), person.first_name)
              from public.profiles person
             where person.org_id = review.org_id
               and person.account_id = review.reviewed_by_account_id
               and person.deleted_at is null
             order by (person.kind = 'staff') desc limit 1) as "approvedByName"
      from public.tutor_payout_reviews review
     where review.org_id = ${orgId}::uuid and review.period_month = ${`${month}-01`}::date
     order by review.tutor_profile_id, review.currency, review.created_at desc
  `;
  return new Map(rows.map((row) => [approvalKey(row.tutorProfileId, row.currency), row]));
}
