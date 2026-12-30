import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  addLessonTallyCounts,
  emptyLessonTallyCounts,
  type LessonTallyVM,
} from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import {
  lessonKey,
  tallyClassroom,
  type TallyChangeFact,
  type TallyCompletion,
  type TallyEnrollmentFact,
  type TallyResolution,
} from '@iconicedu/api/lib/lesson-tally/lesson-tally';
import {
  listScheduledOccurrences,
  type OccurrenceLister,
} from '@iconicedu/api/modules/billing/lesson-charge.reader';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A year and a day, so any calendar year fits. */
const LONGEST_PERIOD_DAYS = 367;

export interface LessonTallyQuery {
  from: string;
  to: string;
  /** Staff: one tutor's bookings. */
  tutorProfileId?: string;
  /** Staff: one family's bookings. */
  familyId?: string;
}

type EnrollmentRow = TallyEnrollmentFact & { billingStart: Date | null };

/** Every booking with a classroom, as the tally names it. Callers add the `where`. */
const enrollmentSelect = (role: Prisma.Sql) => Prisma.sql`
  select enrollment.id as "enrollmentId", enrollment.classroom_id as "classroomId",
         ${role} as role, enrollment.billing_family_id as "familyId",
         space.title, nullif(btrim(space.subject), '') as subject,
         learner.display_name as "learnerName", tutor.display_name as "tutorName",
         coalesce(enrollment.policy_snapshot ->> 'billingTimezone', 'UTC') as timezone,
         enrollment.billing_start_date as "billingStart"
    from public.tutoring_enrollments enrollment
    left join public.learning_spaces space
      on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
    left join public.profiles learner
      on learner.org_id = enrollment.org_id and learner.id = enrollment.learner_profile_id
    left join public.profiles tutor
      on tutor.org_id = enrollment.org_id and tutor.id = enrollment.tutor_profile_id
`;

/**
 * ADR-032 §4: counts lessons the way tutors, families and staff all read them.
 * Without a filter it counts the caller's own bookings, as the tutor or as a
 * guardian with billing access, the same bookings `listMyLessons` shows. Staff
 * filter by tutor (needs `reports.tutors`) or family (needs `reports.people`).
 */
@Injectable()
export class LessonTallyService {
  /** Test seam. */
  listOccurrences: OccurrenceLister = listScheduledOccurrences;
  now = () => new Date();

  constructor(private readonly prisma: PrismaService) {}

  async read(
    authUserId: string,
    orgId: string,
    query: LessonTallyQuery,
  ): Promise<LessonTallyVM> {
    const { from, to } = query;
    if (!DATE.test(from) || !DATE.test(to) || from >= to)
      throw new BadRequestException('Choose a period that starts before it ends.');
    const span =
      (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;
    if (!Number.isFinite(span) || span > LONGEST_PERIOD_DAYS)
      throw new BadRequestException('Choose a period of a year or less.');
    if (query.tutorProfileId && query.familyId)
      throw new BadRequestException('Count one tutor or one family, not both.');

    const enrollments =
      query.tutorProfileId || query.familyId
        ? await this.staffEnrollments(authUserId, orgId, query)
        : await this.myEnrollments(authUserId, orgId);
    const classrooms = await this.tally(orgId, enrollments, {
      from,
      to,
      now: this.now(),
    });
    return {
      from,
      to,
      classrooms,
      total: classrooms.reduce(
        (total, classroom) => addLessonTallyCounts(total, classroom.counts),
        emptyLessonTallyCounts(),
      ),
    };
  }

  private async staffEnrollments(
    authUserId: string,
    orgId: string,
    query: LessonTallyQuery,
  ) {
    const { permissions } = await requireOrgPermission(authUserId, orgId, 'reports.view');
    const needed = query.tutorProfileId ? 'reports.tutors' : 'reports.people';
    if (!permissions.includes(needed))
      throw new ForbiddenException(
        query.tutorProfileId
          ? 'You need the tutors report to see a tutor’s lessons.'
          : 'You need the people report to see a family’s lessons.',
      );
    const tutor = query.tutorProfileId ?? null;
    const family = query.familyId ?? null;
    return this.prisma.$queryRaw<EnrollmentRow[]>`
      ${enrollmentSelect(Prisma.sql`'staff'`)}
       where enrollment.org_id = ${orgId}::uuid and enrollment.classroom_id is not null
         and (${tutor}::uuid is null or enrollment.tutor_profile_id = ${tutor}::uuid)
         and (${family}::uuid is null or enrollment.billing_family_id = ${family}::uuid)
       order by space.title, enrollment.id
    `;
  }

  private myEnrollments(authUserId: string, orgId: string) {
    return this.prisma.$queryRaw<EnrollmentRow[]>`
      with me as (
        select account.id from public.accounts account
         where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
           and account.status = 'active' and account.deleted_at is null
      ),
      my_families as (
        select link.family_id from public.family_links link
          join me on me.id = link.guardian_account_id
          join public.families family on family.org_id = link.org_id
           and family.id = link.family_id and family.deleted_at is null
         where link.org_id = ${orgId}::uuid and link.deleted_at is null
           and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
           and link.child_account_id <> link.guardian_account_id
           and exists (
             select 1 from public.profiles guardian_profile
              where guardian_profile.org_id = link.org_id
                and guardian_profile.account_id = link.guardian_account_id
                and guardian_profile.kind = 'guardian' and guardian_profile.deleted_at is null
           )
      ),
      my_tutor_profiles as (
        select profile.id from public.profiles profile
          join me on me.id = profile.account_id
         where profile.org_id = ${orgId}::uuid and profile.kind = 'educator'
           and profile.deleted_at is null
      )
      ${enrollmentSelect(
        Prisma.sql`case when enrollment.tutor_profile_id in (select id from my_tutor_profiles)
                        then 'tutor' else 'family' end`,
      )}
       where enrollment.org_id = ${orgId}::uuid and enrollment.classroom_id is not null
         and (enrollment.billing_family_id in (select family_id from my_families)
              or enrollment.tutor_profile_id in (select id from my_tutor_profiles))
       order by space.title, enrollment.id
    `;
  }

  private async tally(
    orgId: string,
    enrollments: EnrollmentRow[],
    period: { from: string; to: string; now: Date },
  ) {
    if (!enrollments.length) return [];
    const enrollmentIds = enrollments.map((row) => row.enrollmentId);
    const classroomIds = [...new Set(enrollments.map((row) => row.classroomId))];
    // A day either side covers every time zone; each booking then reads its own dates.
    const windowFrom = new Date(Date.parse(`${period.from}T00:00:00Z`) - 2 * DAY_MS);
    const windowTo = new Date(Date.parse(`${period.to}T00:00:00Z`) + 2 * DAY_MS);

    const [schedules, extras, changes, completions, resolutions, states, coverUps] =
      await Promise.all([
        this.prisma.$queryRaw<Array<{ id: string; classroomId: string }>>`
          select id, source_learning_space_id as "classroomId" from public.class_schedules
           where org_id = ${orgId}::uuid and source_kind = 'class_session' and deleted_at is null
             and source_learning_space_id = any(${classroomIds}::uuid[])
        `,
        this.prisma.$queryRaw<
          Array<{
            enrollmentId: string;
            scheduleId: string;
            bookedBy: 'family' | 'staff' | 'tutor';
          }>
        >`
          select enrollment_id as "enrollmentId", schedule_id as "scheduleId",
                 booked_by as "bookedBy"
            from public.tutoring_extra_lessons
           where org_id = ${orgId}::uuid and enrollment_id = any(${enrollmentIds}::uuid[])
             and schedule_id is not null
        `,
        this.prisma.$queryRaw<Array<TallyChangeFact & { enrollmentId: string }>>`
          select change.enrollment_id as "enrollmentId", change.schedule_id as "scheduleId",
                 change.occurrence_key as "occurrenceKey", change.kind, change.cancellation,
                 change.moved_by as "movedBy", change.scheduled_start_at as "scheduledStartAt",
                 change.scheduled_end_at as "scheduledEndAt",
                 change.replacement_start_at as "replacementStartAt",
                 change.replacement_end_at as "replacementEndAt",
                 change.allowance_number as "allowanceNumber", change.make_up_by as "makeUpBy"
            from public.tutoring_lesson_changes change
           where change.org_id = ${orgId}::uuid
             and change.enrollment_id = any(${enrollmentIds}::uuid[])
             and (change.scheduled_start_at >= ${windowFrom} and change.scheduled_start_at < ${windowTo}
                  or change.replacement_start_at >= ${windowFrom}
                     and change.replacement_start_at < ${windowTo}
                  or change.make_up_by is not null)
           order by change.created_at
        `,
        this.prisma.$queryRaw<
          Array<{ scheduleId: string; occurrenceKey: Date; outcome: TallyCompletion }>
        >`
          select completion.schedule_id as "scheduleId",
                 completion.occurrence_key as "occurrenceKey",
                 case when bool_or(completion.status in ('confirmed', 'auto_confirmed'))
                        then 'completed'
                      when bool_or(completion.status = 'disputed') then 'disputed'
                      else 'awaiting' end as outcome
            from public.class_session_completions completion
            join public.class_schedules schedule
              on schedule.org_id = completion.org_id and schedule.id = completion.schedule_id
           where completion.org_id = ${orgId}::uuid and completion.deleted_at is null
             and schedule.source_learning_space_id = any(${classroomIds}::uuid[])
             and completion.occurrence_key >= ${windowFrom}
             and completion.occurrence_key < ${windowTo}
           group by completion.schedule_id, completion.occurrence_key
        `,
        this.prisma.$queryRaw<
          Array<{ enrollmentId: string; occurrenceKey: Date; decision: TallyResolution }>
        >`
          select distinct on (enrollment_id, occurrence_key)
                 enrollment_id as "enrollmentId", occurrence_key as "occurrenceKey", decision
            from public.lesson_billing_resolutions
           where org_id = ${orgId}::uuid and enrollment_id = any(${enrollmentIds}::uuid[])
             and occurrence_key >= ${windowFrom} and occurrence_key < ${windowTo}
             and undone_at is null
           order by enrollment_id, occurrence_key, created_at desc
        `,
        this.prisma.$queryRaw<Array<{ enrollmentId: string; occurrenceKey: Date }>>`
          select enrollment_id as "enrollmentId", occurrence_key as "occurrenceKey"
            from public.lesson_billing_states
           where org_id = ${orgId}::uuid and enrollment_id = any(${enrollmentIds}::uuid[])
             and status in ('outside_billing', 'not_scheduled')
             and occurrence_key >= ${windowFrom} and occurrence_key < ${windowTo}
        `,
        this.prisma.$queryRaw<
          Array<{ enrollmentId: string; scheduledFor: Date; minutes: number }>
        >`
          select enrollment_id as "enrollmentId", scheduled_for as "scheduledFor",
                 missing_minutes as minutes
            from public.lesson_cover_ups
           where org_id = ${orgId}::uuid and enrollment_id = any(${enrollmentIds}::uuid[])
             and status in ('scheduled', 'confirmed') and scheduled_for is not null
             and scheduled_for >= ${windowFrom} and scheduled_for < ${windowTo}
        `,
      ]);

    const occurrences = await this.listOccurrences(
      orgId,
      schedules.map((row) => row.id),
      windowFrom,
      windowTo,
    );
    const classroomOf = new Map(schedules.map((row) => [row.id, row.classroomId]));
    // An extra lesson's schedule belongs to one booking; the classroom's others are weekly.
    const extraOwner = new Map(extras.map((row) => [row.scheduleId, row]));
    const completionOf = new Map(
      completions.map((row) => [
        lessonKey(row.scheduleId, row.occurrenceKey),
        row.outcome,
      ]),
    );

    return enrollments.map(({ billingStart, ...enrollment }) => {
      const mine = <T extends { enrollmentId: string }>(rows: T[]) =>
        rows.filter((row) => row.enrollmentId === enrollment.enrollmentId);
      return tallyClassroom(
        {
          enrollment: {
            ...enrollment,
            billingStartDate: billingStart
              ? billingStart.toISOString().slice(0, 10)
              : null,
          },
          occurrences: occurrences.filter((occurrence) => {
            if (classroomOf.get(occurrence.scheduleId) !== enrollment.classroomId)
              return false;
            const extra = extraOwner.get(occurrence.scheduleId);
            return !extra || extra.enrollmentId === enrollment.enrollmentId;
          }),
          extraSchedules: new Map(
            mine(extras).map((row) => [row.scheduleId, row.bookedBy] as const),
          ),
          changes: mine(changes).map(({ enrollmentId: _, ...change }) => ({
            ...change,
            allowanceNumber:
              change.allowanceNumber == null ? null : Number(change.allowanceNumber),
          })),
          completions: completionOf,
          resolutions: new Map(
            mine(resolutions).map(
              (row) => [row.occurrenceKey.getTime(), row.decision] as const,
            ),
          ),
          offBooking: new Set(mine(states).map((row) => row.occurrenceKey.getTime())),
          coverUps: mine(coverUps).map((row) => ({
            scheduledFor: row.scheduledFor,
            minutes: Number(row.minutes),
          })),
        },
        period,
      );
    });
  }
}
