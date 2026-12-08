import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { expandRecurringEvents } from '@iconicedu/live-sessions-core';
import {
  DAY_KEYS,
  EMPTY_DAY_AVAILABILITY,
  type DayAvailability,
  type TutorAwayPeriodInput,
  type TutorAwayPeriodVM,
  type TutorAwayPeriodsVM,
  type TutorAwayPreviewVM,
  type TutorCalendarVM,
} from '@iconicedu/shared-types';
import { getLocalDate, getLocalTime, isValidTimezone } from '@iconicedu/utils';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { assertTutoringBookingEnabled } from './booking-access';
import { BookingConflictGuard, proposedSchedule } from './booking-conflict-guard';
import { readBookingOccupancy } from './booking-occupancy-reader';
import { parseAvailability } from './tutor-availability-reader';
import {
  addDays,
  buildTutorBusyPeriods,
  busyHoursForWeek,
  currentWeekStart,
  resolveAwayInterval,
  tutorWeekRange,
} from './tutor-calendar';

interface SignedInTutor {
  profileId: string;
  accountId: string;
  authUserId: string;
  timezone: string;
}

interface AwayRow {
  id: string;
  scheduleId: string;
  allDay: boolean;
  timezone: string;
  startsAt: Date;
  endsAt: Date;
  reason: string | null;
}

function normalizeReason(reason: string | null | undefined) {
  const trimmed = reason?.trim() ?? '';
  if (trimmed.length > 500) throw new BadRequestException('Reason is too long');
  return trimmed || null;
}

function toAwayVM(row: AwayRow): TutorAwayPeriodVM {
  const startAt = row.startsAt.toISOString();
  const endAt = row.endsAt.toISOString();
  const startDate = getLocalDate(startAt, row.timezone) ?? startAt.slice(0, 10);
  const endLocalDate = getLocalDate(endAt, row.timezone) ?? endAt.slice(0, 10);
  return {
    id: row.id,
    allDay: row.allDay,
    timezone: row.timezone,
    startAt,
    endAt,
    startDate,
    endDate: row.allDay ? addDays(endLocalDate, -1) : endLocalDate,
    startTime: row.allDay ? null : getLocalTime(startAt, row.timezone),
    endTime: row.allDay ? null : getLocalTime(endAt, row.timezone),
    reason: row.reason,
  };
}

/** Validates a weekly availability grid: each day lists whole hours 0-23. */
export function normalizeAvailabilityInput(value: unknown): DayAvailability {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('Availability must list hours for each day');
  }
  const source = value as Record<string, unknown>;
  for (const [key, hours] of Object.entries(source)) {
    if (!(DAY_KEYS as readonly string[]).includes(key)) {
      throw new BadRequestException(`Unknown day ${key}`);
    }
    if (
      !Array.isArray(hours) ||
      hours.some(
        (hour) =>
          typeof hour !== 'number' || !Number.isInteger(hour) || hour < 0 || hour > 23,
      )
    ) {
      throw new BadRequestException('Hours must be whole numbers from 0 to 23');
    }
  }
  return parseAvailability(source) ?? { ...EMPTY_DAY_AVAILABILITY };
}

/**
 * The signed-in tutor's booking readiness: their calendar with existing
 * classes as read-only busy time (TASK-037), their weekly availability, and
 * their own away periods (TASK-038). Busy time comes from the same occupancy
 * reader slot search and hold revalidation use, and away periods are written
 * through the shared booking conflict guard.
 */
@Injectable()
export class TutorBookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly conflicts: BookingConflictGuard,
  ) {}

  async calendar(
    authUserId: string,
    orgId: string,
    weekStart: string | undefined,
    now = new Date(),
  ): Promise<TutorCalendarVM> {
    await assertTutoringBookingEnabled(orgId);
    const tutor = await this.requireTutor(authUserId, orgId);
    const week = weekStart ?? currentWeekStart(now, tutor.timezone);
    const { from, to } = tutorWeekRange(week, tutor.timezone);

    const [availabilityRows, occupancy] = await Promise.all([
      this.prisma.$queryRaw<Array<{ availability: unknown }>>`
        select availability from public.educator_availabilities
         where org_id = ${orgId}::uuid and profile_id = ${tutor.profileId}::uuid
           and deleted_at is null
         limit 1
      `,
      readBookingOccupancy(this.prisma, createSupabaseServiceClient(), {
        orgId,
        tutorProfileIds: [tutor.profileId],
        from,
        to,
      }),
    ]);
    const tutorOccupancy = occupancy.forTutor(tutor.profileId);
    const blockIds = tutorOccupancy.occupiedSchedules
      .filter((schedule) => schedule.source.kind === 'availability_block')
      .map((schedule) => schedule.ids.id);
    const awayRows = blockIds.length
      ? await this.prisma.$queryRaw<Array<{ id: string; scheduleId: string }>>`
          select id, schedule_id as "scheduleId" from public.tutor_away_periods
           where org_id = ${orgId}::uuid and tutor_profile_id = ${tutor.profileId}::uuid
             and schedule_id = any(${blockIds}::uuid[]) and deleted_at is null
        `
      : [];

    const busy = buildTutorBusyPeriods({
      ...tutorOccupancy,
      closures: occupancy.closures,
      awayPeriodIdBySchedule: new Map(awayRows.map((row) => [row.scheduleId, row.id])),
      from,
      to,
      timezone: tutor.timezone,
    });
    return {
      timezone: tutor.timezone,
      weekStart: week,
      availability: parseAvailability(availabilityRows[0]?.availability) ?? {
        ...EMPTY_DAY_AVAILABILITY,
      },
      busy,
      busyHours: busyHoursForWeek(busy, week, tutor.timezone),
    };
  }

  async saveAvailability(authUserId: string, orgId: string, value: unknown) {
    await assertTutoringBookingEnabled(orgId);
    const tutor = await this.requireTutor(authUserId, orgId);
    const availability = normalizeAvailabilityInput(value);
    const updated = await this.prisma.$executeRaw`
      update public.educator_availabilities
         set availability = ${JSON.stringify(availability)}::jsonb,
             updated_at = now(), updated_by = ${tutor.accountId}::uuid
       where org_id = ${orgId}::uuid and profile_id = ${tutor.profileId}::uuid
         and deleted_at is null
    `;
    if (!updated) {
      throw new NotFoundException(
        'Finish your teaching profile before setting availability.',
      );
    }
    return { availability };
  }

  async listAway(
    authUserId: string,
    orgId: string,
    now = new Date(),
  ): Promise<TutorAwayPeriodsVM> {
    await assertTutoringBookingEnabled(orgId);
    const tutor = await this.requireTutor(authUserId, orgId);
    const rows = await this.prisma.$queryRaw<AwayRow[]>`
      select id, schedule_id as "scheduleId", all_day as "allDay", timezone,
             starts_at as "startsAt", ends_at as "endsAt", reason
        from public.tutor_away_periods
       where org_id = ${orgId}::uuid and tutor_profile_id = ${tutor.profileId}::uuid
         and deleted_at is null and ends_at > ${now}
       order by starts_at, id
       limit 100
    `;
    return { timezone: tutor.timezone, periods: rows.map(toAwayVM) };
  }

  async previewAway(
    authUserId: string,
    orgId: string,
    input: TutorAwayPeriodInput,
  ): Promise<TutorAwayPreviewVM> {
    await assertTutoringBookingEnabled(orgId);
    const tutor = await this.requireTutor(authUserId, orgId);
    const interval = resolveAwayInterval(input, tutor.timezone);
    return this.preview(orgId, tutor, interval);
  }

  async createAway(authUserId: string, orgId: string, input: TutorAwayPeriodInput) {
    await assertTutoringBookingEnabled(orgId);
    const tutor = await this.requireTutor(authUserId, orgId);
    const interval = resolveAwayInterval(input, tutor.timezone);
    const reason = normalizeReason(input.reason);
    const scheduleId = randomUUID();
    const id = await this.guardedWrite(orgId, tutor, scheduleId, interval, async (tx) => {
      await tx.$executeRaw`
        insert into public.class_schedules (
          id, org_id, title, start_at, end_at, timezone, status, visibility,
          source_kind, source_owner_user_id, source_created_by_user_id,
          created_by, updated_by
        ) values (
          ${scheduleId}::uuid, ${orgId}::uuid, 'Away',
          ${interval.startAt}::timestamptz, ${interval.endAt}::timestamptz, ${tutor.timezone},
          'scheduled', 'private', 'availability_block',
          ${tutor.authUserId}::uuid, ${tutor.authUserId}::uuid,
          ${tutor.accountId}::uuid, ${tutor.accountId}::uuid
        )
      `;
      const [row] = await tx.$queryRaw<Array<{ id: string }>>`
        insert into public.tutor_away_periods (
          org_id, tutor_profile_id, schedule_id, timezone, all_day,
          starts_at, ends_at, reason, created_by_account_id
        ) values (
          ${orgId}::uuid, ${tutor.profileId}::uuid, ${scheduleId}::uuid, ${tutor.timezone},
          ${input.allDay}, ${interval.startAt}::timestamptz, ${interval.endAt}::timestamptz,
          ${reason}, ${tutor.accountId}::uuid
        )
        returning id
      `;
      return row!.id;
    });
    return this.readOwnAway(orgId, tutor.profileId, id);
  }

  async updateAway(
    authUserId: string,
    orgId: string,
    awayPeriodId: string,
    input: TutorAwayPeriodInput,
  ) {
    await assertTutoringBookingEnabled(orgId);
    const tutor = await this.requireTutor(authUserId, orgId);
    const existing = await this.readOwnAwayRow(orgId, tutor.profileId, awayPeriodId);
    const interval = resolveAwayInterval(input, tutor.timezone);
    const reason = normalizeReason(input.reason);
    await this.guardedWrite(orgId, tutor, existing.scheduleId, interval, async (tx) => {
      await tx.$executeRaw`
        update public.class_schedules
           set start_at = ${interval.startAt}::timestamptz, end_at = ${interval.endAt}::timestamptz,
               timezone = ${tutor.timezone}, updated_by = ${tutor.accountId}::uuid
         where org_id = ${orgId}::uuid and id = ${existing.scheduleId}::uuid
      `;
      await tx.$executeRaw`
        update public.tutor_away_periods
           set starts_at = ${interval.startAt}::timestamptz, ends_at = ${interval.endAt}::timestamptz,
               all_day = ${input.allDay}, timezone = ${tutor.timezone}, reason = ${reason},
               updated_at = now()
         where org_id = ${orgId}::uuid and id = ${awayPeriodId}::uuid and deleted_at is null
      `;
      return awayPeriodId;
    });
    return this.readOwnAway(orgId, tutor.profileId, awayPeriodId);
  }

  /** Removing an away period only frees time, so it needs no conflict check. */
  async removeAway(authUserId: string, orgId: string, awayPeriodId: string) {
    await assertTutoringBookingEnabled(orgId);
    const tutor = await this.requireTutor(authUserId, orgId);
    const existing = await this.readOwnAwayRow(orgId, tutor.profileId, awayPeriodId);
    await this.prisma.$transaction([
      this.prisma.$executeRaw`
        update public.tutor_away_periods set deleted_at = now(), updated_at = now()
         where org_id = ${orgId}::uuid and id = ${awayPeriodId}::uuid and deleted_at is null
      `,
      this.prisma.$executeRaw`
        update public.class_schedules
           set deleted_at = now(), deleted_by = ${tutor.accountId}::uuid
         where org_id = ${orgId}::uuid and id = ${existing.scheduleId}::uuid and deleted_at is null
      `,
    ]);
    return { id: awayPeriodId, removed: true };
  }

  /**
   * Writes the block under the shared booking locks. Active holds that overlap
   * make the write fail; confirmed bookings stay booked (their claims are
   * ignored here) and are reported by the preview for staff to move.
   */
  private async guardedWrite(
    orgId: string,
    tutor: SignedInTutor,
    scheduleId: string,
    interval: { startAt: string; endAt: string },
    write: (tx: Prisma.TransactionClient) => Promise<string>,
  ) {
    const confirmed = await this.prisma.$queryRaw<Array<{ holdId: string }>>`
      select distinct claim.hold_id as "holdId"
        from public.booking_occurrence_claims claim
        join public.booking_holds hold on hold.org_id = claim.org_id and hold.id = claim.hold_id
       where claim.org_id = ${orgId}::uuid and claim.active
         and claim.tutor_profile_id = ${tutor.profileId}::uuid
         and hold.status = 'confirmed'
         and claim.slot && tstzrange(${interval.startAt}::timestamptz, ${interval.endAt}::timestamptz)
    `;
    return this.conflicts.runScheduleWrite({
      orgId,
      profileIds: [tutor.profileId],
      proposed: [
        proposedSchedule({
          id: scheduleId,
          orgId,
          startAt: interval.startAt,
          endAt: interval.endAt,
          timezone: tutor.timezone,
        }),
      ],
      // A confirmed booking never goes back to held, so ignoring it cannot hide a live hold.
      ignoreHoldIds: confirmed.map((row) => row.holdId),
      write,
    });
  }

  private async preview(
    orgId: string,
    tutor: SignedInTutor,
    interval: { startAt: string; endAt: string },
  ): Promise<TutorAwayPreviewVM> {
    const from = new Date(interval.startAt);
    const to = new Date(interval.endAt);
    const [occupancy, claims] = await Promise.all([
      readBookingOccupancy(this.prisma, createSupabaseServiceClient(), {
        orgId,
        tutorProfileIds: [tutor.profileId],
        from,
        to,
      }),
      this.prisma.$queryRaw<Array<{ status: string; startAt: Date; endAt: Date }>>`
        select hold.status, lower(claim.slot) as "startAt", upper(claim.slot) as "endAt"
          from public.booking_occurrence_claims claim
          join public.booking_holds hold on hold.org_id = claim.org_id and hold.id = claim.hold_id
         where claim.org_id = ${orgId}::uuid and claim.active
           and claim.tutor_profile_id = ${tutor.profileId}::uuid
           and upper(claim.slot) > now()
           and claim.slot && tstzrange(${from}, ${to})
         order by lower(claim.slot)
      `,
    ]);
    const range = { startAt: interval.startAt, endAt: interval.endAt };
    const lessons = expandRecurringEvents(
      occupancy
        .forTutor(tutor.profileId)
        .occupiedSchedules.filter(
          (schedule) => schedule.source.kind !== 'availability_block',
        ),
      new Date(from.getTime() - 2 * 24 * 60 * 60 * 1000),
      to,
      tutor.timezone,
    )
      .filter(
        (event) =>
          event.status !== 'cancelled' &&
          Date.parse(event.startAt) < to.getTime() &&
          Date.parse(event.endAt) > from.getTime(),
      )
      .map((event) => ({
        title: event.title,
        startAt: event.startAt,
        endAt: event.endAt,
      }));
    const iso = (claim: { startAt: Date; endAt: Date }) => ({
      startAt: claim.startAt.toISOString(),
      endAt: claim.endAt.toISOString(),
    });
    // Confirmed bookings not yet provisioned into a class still count as lessons.
    const confirmedOnly = claims
      .filter((claim) => claim.status === 'confirmed')
      .map(iso)
      .filter((claim) => !lessons.some((lesson) => lesson.startAt === claim.startAt))
      .map((claim) => ({ title: 'Booked lesson', ...claim }));
    const activeHolds = claims.filter((claim) => claim.status === 'held').map(iso);
    return {
      ...range,
      timezone: tutor.timezone,
      affectedLessons: [...lessons, ...confirmedOnly].sort(
        (left, right) => Date.parse(left.startAt) - Date.parse(right.startAt),
      ),
      activeHolds,
      canSave: activeHolds.length === 0,
    };
  }

  private async readOwnAwayRow(
    orgId: string,
    tutorProfileId: string,
    awayPeriodId: string,
  ) {
    const [row] = await this.prisma.$queryRaw<AwayRow[]>`
      select id, schedule_id as "scheduleId", all_day as "allDay", timezone,
             starts_at as "startsAt", ends_at as "endsAt", reason
        from public.tutor_away_periods
       where org_id = ${orgId}::uuid and id = ${awayPeriodId}::uuid
         and tutor_profile_id = ${tutorProfileId}::uuid and deleted_at is null
    `;
    if (!row) throw new NotFoundException('Away period not found');
    return row;
  }

  private async readOwnAway(orgId: string, tutorProfileId: string, awayPeriodId: string) {
    return toAwayVM(await this.readOwnAwayRow(orgId, tutorProfileId, awayPeriodId));
  }

  private async requireTutor(authUserId: string, orgId: string): Promise<SignedInTutor> {
    const tutors = await this.prisma.$queryRaw<
      Array<{ profileId: string; accountId: string; timezone: string | null }>
    >`
      select profile.id as "profileId", account.id as "accountId", profile.timezone
        from public.accounts account
        join public.profiles profile
          on profile.org_id = account.org_id and profile.account_id = account.id
        join public.educator_profiles tutor
          on tutor.org_id = profile.org_id and tutor.profile_id = profile.id
       where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
         and account.status = 'active' and account.deleted_at is null
         and profile.kind = 'educator' and profile.deleted_at is null
         and tutor.deleted_at is null
       limit 2
    `;
    const [tutor] = tutors;
    if (!tutor || tutors.length !== 1) {
      throw new ForbiddenException('Active tutor account required');
    }
    return {
      profileId: tutor.profileId,
      accountId: tutor.accountId,
      authUserId,
      timezone: isValidTimezone(tutor.timezone) ? tutor.timezone! : 'UTC',
    };
  }
}
