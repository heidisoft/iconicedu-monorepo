import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  BookExtraLessonPayload,
  ExtraLessonOptionsVM,
  ExtraLessonResultVM,
  StaffBookExtraLessonPayload,
} from '@iconicedu/shared-types';
import { getLocalDate, getLocalTime, toUtcFromLocal } from '@iconicedu/utils';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  enqueueBillingNotice,
  enqueueProfileBillingNotice,
} from '@iconicedu/api/modules/billing/billing-notice-event';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import {
  postLedgerOperation,
  readBalances,
} from '@iconicedu/api/modules/billing/credit-ledger.repository';
import type { OccurrenceLister } from '@iconicedu/api/modules/billing/lesson-charge.reader';
import { readMonthlyProgress } from '@iconicedu/api/modules/billing/monthly-offers.reader';
import { readUpcomingCreditLessons } from '@iconicedu/api/modules/billing/upcoming-lessons.reader';
import { ReminderReconcileService } from '@iconicedu/api/modules/reminders/reminder-reconcile.service';
import { requireGuardianForFamily } from './booking-access';
import { bookingLockKeys, takeBookingLocks } from './booking-conflict-guard';
import { extraLessonCandidates } from './family-reschedule-options';
import {
  findOccupancyConflicts,
  localDateOf,
  readClassroomContext,
  readTutorWeeklyHours,
  type ClassroomContext,
} from './lesson-change-context';
import { moveNoticeHours } from './lesson-changes.service';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, '$queryRaw' | 'orgClosure'>;

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
const REQUEST_SOURCE = 'extra-lessons';
/** Staff agree a time with the tutor, so they only need the lesson to be this far ahead. */
export const STAFF_EXTRA_LESSON_LEAD_HOURS = 1;

/**
 * Who is booking: the family from the classroom (ADR-041), staff for them (ADR-025), or a tutor's
 * proposal the family accepted (ADR-032), booked by `bookAccepted`.
 */
type Booker =
  | { kind: 'family'; authUserId: string; familyId: string }
  | { kind: 'staff'; staffId: string; reason: string };
type BookerKind = Booker['kind'] | 'tutor';

/** Options for the times on offer: a tutor's proposal looks further ahead (ADR-032). */
export interface PlanOptions {
  windowDays?: number;
}

/** The classroom's current weekly schedule: an extra lesson copies its look and length. */
interface WeeklySchedule {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  meetingLink: string | null;
  visibility: string;
  themeKey: string | null;
  sourceChannelId: string | null;
  durationMinutes: number;
}

async function readWeeklySchedule(db: Db, context: ClassroomContext) {
  const [row] = await db.$queryRaw<WeeklySchedule[]>`
    select schedule.id, schedule.title, schedule.description, schedule.location,
           schedule.meeting_link as "meetingLink", schedule.visibility,
           schedule.theme_key as "themeKey", schedule.source_channel_id as "sourceChannelId",
           round(extract(epoch from schedule.end_at - schedule.start_at) / 60)::int
             as "durationMinutes"
      from public.class_schedules schedule
      join public.class_schedule_recurrence recurrence
        on recurrence.org_id = schedule.org_id and recurrence.schedule_id = schedule.id
       and recurrence.deleted_at is null and recurrence.count is null
     where schedule.org_id = ${context.orgId}::uuid
       and schedule.source_learning_space_id = ${context.classroomId}::uuid
       and schedule.source_kind = 'class_session' and schedule.deleted_at is null
     order by schedule.start_at desc
     limit 1
  `;
  return row ?? null;
}

/** The first instant the class no longer runs, when a withdrawal is recorded. */
async function readClassEnd(db: Db, context: ClassroomContext) {
  const [row] = await db.$queryRaw<Array<{ effectiveFrom: string | null }>>`
    select to_char(min(effective_from), 'YYYY-MM-DD') as "effectiveFrom"
      from public.tutoring_enrollment_changes
     where org_id = ${context.orgId}::uuid and enrollment_id = ${context.enrollmentId}::uuid
       and kind = 'withdrawal'
  `;
  if (!row?.effectiveFrom) return null;
  const start = toUtcFromLocal(row.effectiveFrom, '00:00', context.timezone);
  return start ? new Date(start) : null;
}

/**
 * Dated pauses that are not over yet, as instants. A pause runs from its
 * `effective_from` to `resume_on` (local midnights in the billing timezone);
 * a later resume ends it early.
 */
async function readPauses(db: Db, context: ClassroomContext, today: string) {
  const rows = await db.$queryRaw<Array<{ from: string; until: string | null }>>`
    select to_char(pause.effective_from, 'YYYY-MM-DD') as "from",
           to_char(least(pause.resume_on, (
             select min(resume.effective_from) from public.tutoring_enrollment_changes resume
              where resume.org_id = pause.org_id and resume.enrollment_id = pause.enrollment_id
                and resume.kind = 'resume' and resume.created_at > pause.created_at
                and resume.effective_from >= pause.effective_from
           )), 'YYYY-MM-DD') as until
      from public.tutoring_enrollment_changes pause
     where pause.org_id = ${context.orgId}::uuid
       and pause.enrollment_id = ${context.enrollmentId}::uuid
       and pause.kind = 'pause'
       and (pause.resume_on is null or pause.resume_on > ${today}::date)
  `;
  return pauseWindows(rows, context.timezone);
}

/** Local pause dates as instants; a pause with no resume date never ends. */
export function pauseWindows(
  rows: Array<{ from: string; until: string | null }>,
  timezone: string,
) {
  const midnight = (date: string) => {
    const iso = toUtcFromLocal(date, '00:00', timezone);
    return iso ? Date.parse(iso) : Number.NaN;
  };
  return rows
    .map((row) => ({
      from: midnight(row.from),
      until: row.until ? midnight(row.until) : Number.POSITIVE_INFINITY,
    }))
    .filter((window) => window.until > window.from);
}

/** A lesson that overlaps a pause can't be booked. */
export function outsidePauses(
  lesson: { startAt: string; endAt: string },
  pauses: Array<{ from: number; until: number }>,
) {
  const start = Date.parse(lesson.startAt);
  const end = Date.parse(lesson.endAt);
  return !pauses.some((pause) => start < pause.until && end > pause.from);
}

/**
 * ADR-025: a family, or staff for them, books one more lesson on a weekly class. The lesson is one
 * more date on the classroom calendar (its own schedule, a weekly rule with a
 * count of 1), so completion, charging, reminders, cancelling, moving and tutor
 * pay all treat it like any other lesson of the class.
 */
@Injectable()
export class ExtraLessonsService {
  private readonly logger = new Logger(ExtraLessonsService.name);
  now = () => new Date();

  constructor(
    private readonly prisma: PrismaService,
    private readonly reminders: ReminderReconcileService,
  ) {}

  async options(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
  ): Promise<ExtraLessonOptionsVM> {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const context = await readClassroomContext(
      this.prisma,
      orgId,
      enrollmentId,
      familyId,
    );
    return this.describe(context, 'family');
  }

  /** The same times for staff, who need not give the family's notice. */
  async staffOptions(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
  ): Promise<ExtraLessonOptionsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.operate');
    const context = await readClassroomContext(this.prisma, orgId, enrollmentId);
    return this.describe(context, 'staff');
  }

  private async describe(
    context: ClassroomContext,
    by: Booker['kind'],
  ): Promise<ExtraLessonOptionsVM> {
    const now = this.now();
    const planned = await this.plan(this.prisma, context, now, by);
    const today = localDateOf(now, context.timezone);
    const progress = (
      await readMonthlyProgress(this.prisma, {
        orgId: context.orgId,
        learnerProfileIds: [context.learnerProfileId],
        today,
        now,
      }).catch(() => new Map())
    ).get(context.learnerProfileId);
    return {
      unavailable: planned.unavailable,
      durationMinutes: planned.weekly?.durationMinutes ?? 0,
      currency: context.currency,
      paymentOption: context.booked,
      options: planned.options,
      ...(progress
        ? {
            monthlyOffer: {
              label: progress.label,
              basisPoints: progress.basisPoints,
              minCount: progress.minCount,
              expected: progress.expected,
            },
          }
        : {}),
    };
  }

  book(
    authUserId: string,
    orgId: string,
    familyId: string,
    enrollmentId: string,
    input: BookExtraLessonPayload,
  ): Promise<ExtraLessonResultVM> {
    return this.bookAs(
      { kind: 'family', authUserId, familyId },
      orgId,
      enrollmentId,
      input,
    );
  }

  async staffBook(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    input: StaffBookExtraLessonPayload,
  ): Promise<ExtraLessonResultVM> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    return this.bookAs(
      { kind: 'staff', staffId, reason: input.reason.trim() },
      orgId,
      enrollmentId,
      input,
    );
  }

  private async bookAs(
    by: Booker,
    orgId: string,
    enrollmentId: string,
    input: BookExtraLessonPayload,
  ): Promise<ExtraLessonResultVM> {
    const requested = new Date(input.startAt);
    if (!Number.isFinite(requested.getTime()))
      throw new ConflictException('Choose one of the times shown.');
    const result = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          select id from public.tutoring_enrollments
           where org_id = ${orgId}::uuid and id = ${enrollmentId}::uuid for update
        `;
        const actorId =
          by.kind === 'family'
            ? await requireGuardianForFamily(tx, {
                authUserId: by.authUserId,
                orgId,
                familyId: by.familyId,
              })
            : by.staffId;
        const context = await readClassroomContext(
          tx,
          orgId,
          enrollmentId,
          by.kind === 'family' ? by.familyId : undefined,
        );
        const replay = await tx.tutoringExtraLesson.findUnique({
          where: { orgId_operationKey: { orgId, operationKey: input.operationKey } },
        });
        if (replay) {
          if (
            replay.enrollmentId !== enrollmentId ||
            replay.bookedByAccountId !== actorId ||
            replay.startAt.getTime() !== requested.getTime()
          )
            throw new ConflictException('That operation key belongs to another booking.');
          return { row: replay, context, fresh: false, toPayMinor: 0 };
        }
        await takeBookingLocks(
          tx,
          bookingLockKeys(orgId, {
            tutorProfileIds: [context.tutorProfileId],
            learnerProfileIds: [context.learnerProfileId],
          }),
        );
        const now = this.now();
        const { row, chosen, reservedMinor, toPayMinor, timezone } = await this.bookInTx(
          tx,
          context,
          {
            kind: by.kind,
            startAt: requested,
            actorAccountId: actorId,
            operationKey: input.operationKey,
          },
          now,
        );
        const planned = { timezone };
        await recordBillingAudit(tx, {
          orgId,
          actorKind: by.kind === 'family' ? 'guardian' : 'staff',
          actorId,
          action: 'extra_lesson_booked',
          targetId: enrollmentId,
          reason: by.kind === 'family' ? 'Extra lesson booked by the family' : by.reason,
          requestSource: REQUEST_SOURCE,
          beforeValues: {},
          afterValues: {
            extraLessonId: row.id,
            scheduleId: row.scheduleId,
            startAt: chosen.startAt,
            endAt: chosen.endAt,
            reservedMinor,
          },
        });
        await enqueueProfileBillingNotice(tx, {
          orgId,
          dedupeKey: `billing_notice:extra_lesson:${row.id}`,
          source: { table: 'tutoring_extra_lessons', id: row.id },
          notice: {
            verb: 'billing.extra_lesson.booked',
            recipientProfileIds: [context.tutorProfileId],
            amountMinor: null,
            currency: context.currency,
            classroomTitle: context.classroomTitle,
            classroomId: context.classroomId,
            lessonAt: lessonLabel(chosen.startAt, planned.timezone),
            bookedBy: by.kind,
          },
        });
        // Staff booked it: the family hears about it too, in their timezone.
        if (by.kind === 'staff' && context.familyId)
          await enqueueBillingNotice(tx, {
            orgId,
            dedupeKey: `billing_notice:extra_lesson_added:${row.id}`,
            familyId: context.familyId,
            verb: 'billing.extra_lesson.added',
            amountMinor: toPayMinor > 0 ? toPayMinor : null,
            currency: context.currency,
            classroomTitle: context.classroomTitle,
            classroomId: context.classroomId,
            lessonAt: lessonLabel(chosen.startAt, context.timezone),
            bookedBy: 'staff',
          });
        return { row, context, fresh: true, toPayMinor };
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    if (result.fresh)
      await this.reminders
        .reconcileAllSchedulesForLearningSpace(orgId, result.context.classroomId)
        .catch((error: unknown) =>
          this.logger.warn(`Extra lesson reminders not set: ${String(error)}`),
        );
    return {
      extraLessonId: result.row.id,
      startAt: result.row.startAt.toISOString(),
      endAt: result.row.endAt.toISOString(),
      paymentOption: result.context.booked,
      reservedMinor: Number(result.row.reservedMinor),
      toPayMinor: result.toPayMinor,
      currency: result.context.currency,
    };
  }

  /**
   * Books one time of a tutor's proposal the family accepted (ADR-032), in the
   * caller's transaction. The caller has locked the class, freed the time's own claim
   * and taken the booking locks; this re-plans, so a time no longer free is refused.
   */
  async bookAccepted(
    tx: Tx,
    context: ClassroomContext,
    input: { startAt: Date; actorAccountId: string; operationKey: string },
    now: Date,
  ) {
    const booked = await this.bookInTx(tx, context, { kind: 'tutor', ...input }, now);
    return {
      extraLessonId: booked.row.id,
      reservedMinor: booked.reservedMinor,
      toPayMinor: booked.toPayMinor,
    };
  }

  /** Sets reminders for a class's new lessons; failures are logged, not thrown. */
  async refreshReminders(orgId: string, classroomId: string) {
    await this.reminders
      .reconcileAllSchedulesForLearningSpace(orgId, classroomId)
      .catch((error: unknown) =>
        this.logger.warn(`Extra lesson reminders not set: ${String(error)}`),
      );
  }

  /** Adds the lesson to the calendar, reserves credit when it covers it, and records it. */
  private async bookInTx(
    tx: Tx,
    context: ClassroomContext,
    input: {
      kind: BookerKind;
      startAt: Date;
      actorAccountId: string;
      operationKey: string;
    },
    now: Date,
  ) {
    const planned = await this.plan(tx, context, now, input.kind, {
      // An accepted proposal books what the tutor offered, as far ahead as that was.
      ...(input.kind === 'tutor' ? { windowDays: 366 } : {}),
    });
    const chosen = planned.options.find(
      (option) => Date.parse(option.startAt) === input.startAt.getTime(),
    );
    if (!chosen || !planned.weekly || !planned.timezone)
      throw new ConflictException('This time is no longer available. Choose another.');
    const scheduleId = await this.addToCalendar(
      tx,
      context,
      planned.weekly,
      chosen,
      planned.timezone,
    );
    const { reservedMinor, toPayMinor } = await this.reserveCredit(
      tx,
      context,
      { scheduleId, ...chosen },
      now,
    );
    const row = await tx.tutoringExtraLesson.create({
      data: {
        orgId: context.orgId,
        enrollmentId: context.enrollmentId,
        scheduleId,
        startAt: new Date(chosen.startAt),
        endAt: new Date(chosen.endAt),
        bookedBy: input.kind,
        bookedByAccountId: input.actorAccountId,
        reservedMinor: BigInt(reservedMinor),
        operationKey: input.operationKey,
      },
    });
    return { row, chosen, reservedMinor, toPayMinor, timezone: planned.timezone };
  }

  /** The times a tutor may propose on a class (ADR-032), or why there are none. */
  proposalPlan(db: Db, context: ClassroomContext, now: Date, windowDays: number) {
    return this.plan(db, context, now, 'proposal', { windowDays });
  }

  /** The times on offer now, or why there are none. */
  private async plan(
    db: Db,
    context: ClassroomContext,
    now: Date,
    by: BookerKind | 'proposal',
    options: PlanOptions = {},
  ) {
    const none = (unavailable: ExtraLessonOptionsVM['unavailable']) => ({
      unavailable,
      options: [] as Array<{ startAt: string; endAt: string }>,
      weekly: null,
      timezone: null,
    });
    if (context.status !== 'active') return none('not_active');
    // A lesson added for one student would bill the others too (ADR-042 §4).
    if (context.shared) return none('group_class');
    const weekly = await readWeeklySchedule(db, context);
    if (!weekly || weekly.durationMinutes <= 0) return none('not_active');
    const hours = await readTutorWeeklyHours(db, context);
    if (!hours) return { ...none('no_tutor_hours'), weekly };
    const candidates = extraLessonCandidates({
      durationMinutes: weekly.durationMinutes,
      now,
      // Staff agree times with the tutor, and an accepted proposal was agreed by the
      // family, so both need only the short lead. A family, or a tutor proposing, gives
      // the family's notice.
      noticeHours:
        by === 'staff' || by === 'tutor'
          ? STAFF_EXTRA_LESSON_LEAD_HOURS
          : moveNoticeHours(context),
      timezone: hours.timezone,
      availability: hours.availability,
      endsAt: await readClassEnd(db, context),
      ...(options.windowDays ? { windowDays: options.windowDays } : {}),
    });
    const pauses = await readPauses(db, context, localDateOf(now, context.timezone));
    const unpaused = candidates.filter((candidate) => outsidePauses(candidate, pauses));
    if (candidates.length > 0 && unpaused.length === 0)
      return { ...none('paused'), weekly, timezone: hours.timezone };
    const conflicts = new Set(
      await findOccupancyConflicts(db, {
        orgId: context.orgId,
        tutorProfileId: context.tutorProfileId,
        learnerProfileId: context.learnerProfileId,
        classroomScheduleIds: [],
        proposed: unpaused,
      }),
    );
    return {
      unavailable: null,
      options: unpaused.filter((candidate) => !conflicts.has(candidate)),
      weekly,
      timezone: hours.timezone,
    };
  }

  /** One more lesson on the classroom calendar: its own schedule, a weekly rule with a count of 1. */
  private async addToCalendar(
    tx: Tx,
    context: ClassroomContext,
    weekly: WeeklySchedule,
    lesson: { startAt: string; endAt: string },
    timezone: string,
  ) {
    const scheduleId = randomUUID();
    const date = getLocalDate(lesson.startAt, timezone)!;
    const time = getLocalTime(lesson.startAt, timezone)!;
    const [hour, minute] = time.split(':').map(Number) as [number, number];
    const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]!;
    await tx.$executeRaw`
      insert into public.class_schedules (
        id, org_id, title, description, location, meeting_link, start_at, end_at, timezone,
        status, visibility, theme_key, source_kind, source_learning_space_id, source_channel_id
      ) values (
        ${scheduleId}::uuid, ${context.orgId}::uuid, ${weekly.title}, ${weekly.description},
        ${weekly.location}, ${weekly.meetingLink}, ${lesson.startAt}::timestamptz,
        ${lesson.endAt}::timestamptz, ${timezone}, 'scheduled', ${weekly.visibility},
        ${weekly.themeKey}, 'class_session', ${context.classroomId}::uuid,
        ${weekly.sourceChannelId}::uuid
      )
    `;
    await tx.$executeRaw`
      insert into public.class_schedule_recurrence (
        org_id, schedule_id, frequency, interval, count, timezone, raw_rrule,
        byminute, byhour, byday, wkst
      ) values (
        ${context.orgId}::uuid, ${scheduleId}::uuid, 'weekly', 1, 1, ${timezone},
        ${`FREQ=WEEKLY;COUNT=1;BYMINUTE=${minute};BYHOUR=${hour};BYDAY=${weekday};WKST=MO`},
        array[${minute}]::int[], array[${hour}]::int[], array[${weekday}]::public.rrule_byday[],
        'MO'
      )
    `;
    await tx.$executeRaw`
      insert into public.class_schedule_participants
        (org_id, schedule_id, profile_id, role, status, display_name, avatar_url, theme_key)
      select org_id, ${scheduleId}::uuid, profile_id, role, status, display_name, avatar_url,
             theme_key
        from public.class_schedule_participants
       where org_id = ${context.orgId}::uuid and schedule_id = ${weekly.id}::uuid
         and deleted_at is null
    `;
    return scheduleId;
  }

  /**
   * Lesson credit: reserves the lesson's price now when credit covers it.
   * Otherwise the daily catch-up top-up asks for it before the lesson
   * (REQ-004). Pay-after lessons are billed with the month.
   */
  private async reserveCredit(
    tx: Tx,
    context: ClassroomContext,
    lesson: { scheduleId: string; startAt: string; endAt: string },
    now: Date,
  ) {
    if (!context.billingAccountId) return { reservedMinor: 0, toPayMinor: 0 };
    const start = new Date(lesson.startAt);
    const proposed: OccurrenceLister = async () => [
      {
        scheduleId: lesson.scheduleId,
        occurrenceKey: start,
        startAt: start,
        endAt: new Date(lesson.endAt),
      },
    ];
    const [priced] = await readUpcomingCreditLessons(
      tx,
      {
        orgId: context.orgId,
        billingAccountId: context.billingAccountId,
        familyId: context.familyId,
        currency: context.currency,
        from: start,
        to: new Date(start.getTime() + 1),
        now,
      },
      proposed,
    );
    // Not a lesson-credit lesson on its date.
    if (!priced) return { reservedMinor: 0, toPayMinor: 0 };
    const balances = await readBalances(tx, context.billingAccountId);
    if (balances.paid_available + balances.promo_available < priced.priceMinor)
      return { reservedMinor: 0, toPayMinor: priced.priceMinor };
    await postLedgerOperation(tx, {
      orgId: context.orgId,
      billingAccountId: context.billingAccountId,
      operationKey: `extra-lesson:${lesson.scheduleId}:reserve`,
      operation: { type: 'reservation', amountMinor: priced.priceMinor },
      lesson: {
        enrollmentId: context.enrollmentId,
        occurrenceKey: start,
        learnerProfileId: context.learnerProfileId,
        classroomId: context.classroomId,
      },
      actor: { kind: 'system', id: null },
      reason: 'Extra lesson',
      requestSource: REQUEST_SOURCE,
    });
    return { reservedMinor: priced.priceMinor, toPayMinor: 0 };
  }
}

/** "Tue 12 Jan, 17:00" in the tutor's timezone, for the tutor's notice. */
function lessonLabel(startAt: string, timezone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  }).format(new Date(startAt));
}
