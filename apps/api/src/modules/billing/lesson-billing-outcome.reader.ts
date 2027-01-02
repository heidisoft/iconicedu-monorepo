import type { PrismaClient } from '@prisma/client';
import {
  buildClassSchedulesByIds,
  expandRecurringEvents,
} from '@iconicedu/live-sessions-core';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { guardianProfileIdsOf } from './lesson-answers';
import { resolveLessonBillingOutcome } from './lesson-billing-outcome';

type Scope = {
  orgId: string;
  scheduleId: string;
  learnerProfileId: string;
  occurrenceKey: Date;
};

type QuotedOccurrence = {
  enrollmentId: string;
  tutorProfileId: string;
  billingStartDate: Date;
  billingDate: string;
  endAt: Date;
  scheduledMinutes: number;
  lateCancellationBillable: boolean;
  noShowBillable: boolean;
};

/** Shadow read for occurrences in the original booking quote. */
export async function readQuotedLessonBillingOutcome(
  prisma: Pick<PrismaClient, '$queryRaw' | 'classSessionCompletion'>,
  scope: Scope,
  now: Date,
) {
  const matches = await prisma.$queryRaw<QuotedOccurrence[]>`
    select enrollment.id as "enrollmentId",
           enrollment.tutor_profile_id as "tutorProfileId",
           enrollment.billing_start_date as "billingStartDate",
           lesson->>'billingDate' as "billingDate",
           (lesson->>'endAt')::timestamptz as "endAt",
           coalesce(enrollment.policy_snapshot->'lateCancellationBillable' = 'true'::jsonb, false)
             as "lateCancellationBillable",
           coalesce(enrollment.policy_snapshot->'noShowBillable' = 'true'::jsonb, false)
             as "noShowBillable",
           (extract(epoch from ((lesson->>'endAt')::timestamptz
             - (lesson->>'startAt')::timestamptz)) / 60)::int as "scheduledMinutes"
      from public.class_schedules schedule
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = schedule.org_id
       and enrollment.classroom_id = schedule.source_learning_space_id
      cross join lateral jsonb_array_elements(enrollment.quote->'lessons') as quoted(lesson)
     where schedule.org_id = ${scope.orgId}::uuid
       and schedule.id = ${scope.scheduleId}::uuid
       and schedule.source_kind = 'class_session'
       and schedule.deleted_at is null
       and schedule.status <> 'cancelled'
       and enrollment.learner_profile_id = ${scope.learnerProfileId}::uuid
       and enrollment.provisioning_status = 'provisioned'
       and (lesson->>'startAt')::timestamptz = ${scope.occurrenceKey}::timestamptz
     limit 2
  `;
  const [lesson] = matches;
  if (matches.length !== 1 || !lesson) return null;

  const schedules = await buildClassSchedulesByIds(
    createSupabaseServiceClient(),
    scope.orgId,
    [scope.scheduleId],
    { strict: true },
  );
  const occurrences = expandRecurringEvents(
    schedules,
    scope.occurrenceKey,
    lesson.endAt,
    'UTC',
  );
  const stillScheduled = occurrences.some(
    (occurrence) =>
      occurrence.status !== 'cancelled' &&
      Date.parse(occurrence.startAt) === scope.occurrenceKey.getTime() &&
      Date.parse(occurrence.endAt) === lesson.endAt.getTime(),
  );
  if (!stillScheduled) return null;

  const guardianIds = await guardianProfileIdsOf(
    prisma,
    scope.orgId,
    scope.learnerProfileId,
  );
  const completions = await prisma.classSessionCompletion.findMany({
    where: {
      orgId: scope.orgId,
      scheduleId: scope.scheduleId,
      occurrenceKey: scope.occurrenceKey,
      profileId: { in: [scope.learnerProfileId, lesson.tutorProfileId, ...guardianIds] },
      deletedAt: null,
    },
    select: { status: true, resolvedAt: true, verifiedMinutes: true },
  });
  return {
    enrollmentId: lesson.enrollmentId,
    outcome: resolveLessonBillingOutcome({
      ...lesson,
      billingStartDate: lesson.billingStartDate.toISOString().slice(0, 10),
      now,
      completions,
      shortLessonPolicy: 'cover_up',
    }),
  };
}
