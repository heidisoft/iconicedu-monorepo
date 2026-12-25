import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  buildClassSchedulesByIds,
  buildClassSchedulesByOrg,
} from '@iconicedu/live-sessions-core';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import {
  requireOrgPermissionOn,
  type PermissionTarget,
} from '@iconicedu/api/lib/auth/team-access';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { ReminderReconcileService } from '@iconicedu/api/modules/reminders/reminder-reconcile.service';
import {
  BookingConflictGuard,
  proposedSchedule,
  type GuardedScheduleWrite,
} from '@iconicedu/api/modules/booking/booking-conflict-guard';
import {
  cutSeries,
  firstMovedSession,
  isCancelled,
  moveSeries,
  nextSessionDate,
  sessionDate,
  startsAt,
  type SeriesException,
  type SeriesMove,
  type SeriesOverride,
  type WeeklySeries,
} from './series-edit';
import {
  keepsEverySession,
  planScheduleRemoval,
  planScheduleUpdate,
  sameMove,
  type SavedSchedule,
  type ScheduleUpdatePlan,
  type SeriesEnd,
} from './schedule-editor-plan';
import type {
  CancelSessionDto,
  DeleteSchedulesDto,
  RecurrenceExceptionInput,
  RecurrenceOverrideInput,
  ReplaceSchedulesDto,
  RescheduleSessionDto,
  ScheduleRowInput,
  SplitRecurringSessionDto,
} from '@iconicedu/api/modules/schedules/dto';
import type {
  ClassScheduleSessionContextVM,
  ClassScheduleVM,
  LearningSpaceEditContextVM,
  OrgPermissionKey,
} from '@iconicedu/shared-types';

const CLASS_SCHEDULE_SELECT = `
  id, org_id, title, description, location, meeting_link,
  start_at, end_at, timezone, status, visibility, theme_key,
  source_kind, source_learning_space_id, source_channel_id,
  source_session_id, source_owner_user_id, source_created_by_user_id,
  source_related_learning_space_id,
  created_at, created_by, updated_at, updated_by,
  participants:class_schedule_participants(
    id, org_id, profile_id, role, status, display_name, avatar_url, theme_key
  ),
  recurrence:class_schedule_recurrence(
    id, org_id, frequency, interval, count, until, timezone, byday,
    exceptions:class_schedule_recurrence_exceptions(id, occurrence_key, reason),
    overrides:class_schedule_recurrence_overrides(id, occurrence_key, patch)
  )
`;

type InsertedScheduleActivityInput = {
  scheduleId: string;
  schedule: ScheduleRowInput;
};

type RescheduleActivityContext = {
  scheduleId: string;
  title: string;
  startAt: string;
  endAt: string;
  timezone: string | null;
  learningSpaceId: string | null;
  channelId: string | null;
  members: Array<{
    profileId: string;
    role: string | null;
    displayName: string | null;
    avatarUrl: string | null;
    themeKey: string | null;
  }>;
};

type ScheduleOverrideLookupRow = {
  id: string;
  patch: Record<string, unknown> | null;
  updated_at: string | null;
  created_at: string | null;
};

/** Detail shape needed for both the "whole series" reschedule and the
 * "this and following" split — enough to validate the recurrence is a simple
 * weekly/single-weekday rule and to partition its exceptions/overrides. */
type RecurrenceSplitLookupRow = {
  id: string;
  frequency: string;
  interval?: number | null;
  timezone: string | null;
  until: string | null;
  count: number | null;
  byday: string[] | null;
  exceptions: SeriesException[] | null;
  overrides: SeriesOverride[] | null;
};

type SeriesEditConfirmation = {
  requiresConfirmation: true;
  futureOverrideCount: number;
  futureExceptionCount: number;
};

const toRpcExceptions = (rows: SeriesException[]) =>
  rows.map((row) => ({
    occurrenceKey: row.occurrence_key,
    reason: row.reason,
    suppressNotifications: row.suppress_notifications ?? false,
  }));
const toRpcOverrides = (rows: SeriesOverride[]) =>
  rows.map((row) => ({
    occurrenceKey: row.occurrence_key,
    patch: row.patch,
    suppressNotifications: row.suppress_notifications ?? false,
  }));

@Injectable()
export class SchedulesService {
  /** Test seam. */
  now: () => Date = () => new Date();

  constructor(
    private readonly reminderReconcileService?: ReminderReconcileService,
    private readonly bookingConflictGuard?: BookingConflictGuard,
  ) {}

  /**
   * Runs a schedule write under the booking conflict rule shared with booking
   * holds: the same tutor and learner locks, and a refusal (409
   * `booking_conflict`) when the new time overlaps an active booking claim.
   */
  private guardScheduleWrite<T>(
    input: Omit<GuardedScheduleWrite<T>, 'write'> & { write: () => Promise<T> },
  ): Promise<T> {
    if (!this.bookingConflictGuard) return input.write();
    return this.bookingConflictGuard.runScheduleWrite({
      ...input,
      write: () => input.write(),
    });
  }

  private static bookedProfileIds(
    members: ReadonlyArray<{
      profileId: string;
      role?: string | null;
      kind?: string | null;
    }>,
  ) {
    return members
      .filter((member) => {
        const role = member.role ?? member.kind;
        return role === 'educator' || role === 'child';
      })
      .map((member) => member.profileId);
  }

  // ─── Read endpoints ──────────────────────────────────────────────────────────

  async list(accessToken: string, input: { orgId: string; channelId?: string }) {
    const supabase = createSupabaseSessionClient(accessToken);
    let query = supabase
      .from('class_schedules')
      .select(CLASS_SCHEDULE_SELECT)
      .eq('org_id', input.orgId)
      .eq('source_kind', 'class_session')
      .is('deleted_at', null)
      .order('start_at', { ascending: true });
    if (input.channelId) query = query.eq('source_channel_id', input.channelId);

    const { data, error } = await query;
    if (error) throw new InternalServerErrorException(error.message);
    return this.attachLearningSpaceArchiveMetadata(input.orgId, data ?? []);
  }

  /** Fully-mapped `ClassScheduleVM`s for the web calendar, the channel-schedules
   * route, and learning-space schedule lookups. Unlike `list()` this covers every
   * `source_kind` (class_session/availability_block/manual) — what the calendar
   * has always shown — and returns VMs, not raw rows.
   *
   * Reads run through the caller's RLS-scoped session client and reuse the
   * `@iconicedu/live-sessions-core` builder (the same one live-session scope
   * resolution uses), so there is exactly one row → VM mapping to keep correct. */
  async listForCalendar(
    accessToken: string,
    input: { orgId: string; scheduleIds?: string[] },
  ): Promise<ClassScheduleVM[]> {
    if (input.scheduleIds && input.scheduleIds.length === 0) {
      return [];
    }

    const supabase = createSupabaseSessionClient(accessToken);
    return input.scheduleIds
      ? buildClassSchedulesByIds(supabase, input.orgId, input.scheduleIds)
      : buildClassSchedulesByOrg(supabase, input.orgId);
  }

  /** Bootstrap for the reschedule / split quick-edit flows. Replaces the
   * service-role `class_schedules` + `learning_spaces` reads apps/web used to do
   * itself: rejects missing schedules and archived classrooms server-side, so the
   * web action only proceeds for editable sessions. The mutations re-check both
   * (see `assertLearningSpaceEditable`), so this is a fast-fail, not the gate. */
  async getSessionEditContext(
    accessToken: string,
    input: { orgId: string; scheduleId: string },
  ): Promise<ClassScheduleSessionContextVM> {
    await this.requireOrgActor(accessToken, input.orgId, {
      scheduleId: input.scheduleId,
    });
    const supabase = createSupabaseServiceClient();
    const activityContext = await this.loadRescheduleActivityContext(
      supabase,
      input.orgId,
      input.scheduleId,
    );
    if (!activityContext) {
      throw new BadRequestException('Schedule not found');
    }
    await this.assertLearningSpaceEditable(
      supabase,
      input.orgId,
      activityContext.learningSpaceId,
    );

    return {
      scheduleId: activityContext.scheduleId,
      title: activityContext.title,
      startAt: activityContext.startAt,
      endAt: activityContext.endAt,
      timezone: activityContext.timezone,
      sourceLearningSpaceId: activityContext.learningSpaceId,
      sourceChannelId: activityContext.channelId,
    };
  }

  /** Snapshot of a learning space's own participants/schedules/recurrences/
   * channel settings, for the admin classroom editor to diff an incoming
   * save against. Replaces what apps/web used to fetch directly via a
   * service-role client — recurrence/exception/override reads are scoped to
   * this learning space's own schedules, not the whole org. */
  async getLearningSpaceEditContext(
    accessToken: string,
    input: { orgId: string; learningSpaceId: string; channelId: string | null },
  ): Promise<LearningSpaceEditContextVM> {
    // A read for the classroom edit form, which roles that cannot change
    // schedules also open (ADR-012).
    await this.requireOrgActor(
      accessToken,
      input.orgId,
      { classroomId: input.learningSpaceId },
      'classrooms.view',
    );
    const supabase = createSupabaseServiceClient();

    const [participantsResult, schedulesResult, channelResult] = await Promise.all([
      supabase
        .from('learning_space_participants')
        .select('profile_id')
        .eq('org_id', input.orgId)
        .eq('learning_space_id', input.learningSpaceId)
        .is('deleted_at', null)
        .returns<Array<{ profile_id: string }>>(),
      supabase
        .from('class_schedules')
        .select('id, title, start_at, end_at, timezone')
        .eq('org_id', input.orgId)
        .eq('source_learning_space_id', input.learningSpaceId)
        .is('deleted_at', null)
        .returns<
          Array<{
            id: string;
            title: string;
            start_at: string;
            end_at: string;
            timezone: string | null;
          }>
        >(),
      // Only the classroom's own channel: access to one classroom opens no other channel.
      input.channelId
        ? supabase
            .from('channels')
            .select(
              'topic, description, icon_key, ui_theme_key, ui_defaults, live_session_config, learning_space_channels!inner(learning_space_id)',
            )
            .eq('org_id', input.orgId)
            .eq('id', input.channelId)
            .eq('learning_space_channels.learning_space_id', input.learningSpaceId)
            .is('learning_space_channels.deleted_at', null)
            .is('deleted_at', null)
            .maybeSingle<{
              topic: string | null;
              description: string | null;
              icon_key: string | null;
              ui_theme_key: string | null;
              ui_defaults: unknown;
              live_session_config: unknown;
            }>()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (participantsResult.error) {
      throw new InternalServerErrorException(participantsResult.error.message);
    }
    if (schedulesResult.error) {
      throw new InternalServerErrorException(schedulesResult.error.message);
    }
    if (channelResult.error) {
      throw new InternalServerErrorException(channelResult.error.message);
    }

    const schedules = schedulesResult.data ?? [];
    const scheduleIds = schedules.map((schedule) => schedule.id);

    let recurrenceRows: Array<{
      id: string;
      schedule_id: string;
      frequency: string;
      interval: number | null;
      count: number | null;
      until: string | null;
      timezone: string | null;
      bysecond: number[] | null;
      byminute: number[] | null;
      byhour: number[] | null;
      byday: string[] | null;
      bymonthday: number[] | null;
      byyearday: number[] | null;
      byweekno: number[] | null;
      bymonth: number[] | null;
      bysetpos: number[] | null;
      wkst: string | null;
    }> = [];
    if (scheduleIds.length) {
      const { data, error } = await supabase
        .from('class_schedule_recurrence')
        .select(
          'id, schedule_id, frequency, interval, count, until, timezone, bysecond, byminute, byhour, byday, bymonthday, byyearday, byweekno, bymonth, bysetpos, wkst',
        )
        .eq('org_id', input.orgId)
        .in('schedule_id', scheduleIds)
        .is('deleted_at', null);
      if (error) throw new InternalServerErrorException(error.message);
      recurrenceRows = data ?? [];
    }

    const recurrenceIds = recurrenceRows.map((row) => row.id);
    let exceptionRows: Array<{
      recurrence_id: string;
      occurrence_key: string;
      reason: string | null;
    }> = [];
    let overrideRows: Array<{
      recurrence_id: string;
      occurrence_key: string;
      patch: Record<string, unknown> | null;
    }> = [];
    if (recurrenceIds.length) {
      const [exceptionsResult, overridesResult] = await Promise.all([
        supabase
          .from('class_schedule_recurrence_exceptions')
          .select('recurrence_id, occurrence_key, reason')
          .eq('org_id', input.orgId)
          .in('recurrence_id', recurrenceIds),
        supabase
          .from('class_schedule_recurrence_overrides')
          .select('recurrence_id, occurrence_key, patch')
          .eq('org_id', input.orgId)
          .in('recurrence_id', recurrenceIds),
      ]);
      if (exceptionsResult.error) {
        throw new InternalServerErrorException(exceptionsResult.error.message);
      }
      if (overridesResult.error) {
        throw new InternalServerErrorException(overridesResult.error.message);
      }
      exceptionRows = exceptionsResult.data ?? [];
      overrideRows = overridesResult.data ?? [];
    }

    const channel = channelResult.data;

    return {
      participantProfileIds: (participantsResult.data ?? []).map((row) => row.profile_id),
      schedules: schedules.map((schedule) => ({
        id: schedule.id,
        title: schedule.title,
        startAt: schedule.start_at,
        endAt: schedule.end_at,
        timezone: schedule.timezone,
      })),
      recurrences: recurrenceRows.map((row) => ({
        id: row.id,
        scheduleId: row.schedule_id,
        frequency: row.frequency,
        interval: row.interval,
        count: row.count,
        until: row.until,
        timezone: row.timezone,
        bySecond: row.bysecond,
        byMinute: row.byminute,
        byHour: row.byhour,
        byDay: row.byday,
        byMonthDay: row.bymonthday,
        byYearDay: row.byyearday,
        byWeekNo: row.byweekno,
        byMonth: row.bymonth,
        bySetPos: row.bysetpos,
        wkst: row.wkst,
      })),
      exceptions: exceptionRows.map((row) => ({
        recurrenceId: row.recurrence_id,
        occurrenceKey: row.occurrence_key,
        reason: row.reason,
      })),
      overrides: overrideRows.map((row) => ({
        recurrenceId: row.recurrence_id,
        occurrenceKey: row.occurrence_key,
        patch: row.patch,
      })),
      channel: channel
        ? {
            topic: channel.topic,
            description: channel.description,
            iconKey: channel.icon_key,
            themeKey: channel.ui_theme_key,
            uiDefaults: channel.ui_defaults,
            liveSessionConfig: channel.live_session_config,
          }
        : null,
    };
  }

  async createException(
    accessToken: string,
    body: { orgId: string; scheduleId: string; date: string; reason?: string | null },
  ) {
    // `scheduleId` here is the recurrence's id, as it always has been.
    const supabase = createSupabaseServiceClient();
    const recurrence = await supabase
      .from('class_schedule_recurrence')
      .select('schedule_id')
      .eq('org_id', body.orgId)
      .eq('id', body.scheduleId)
      .is('deleted_at', null)
      .maybeSingle<{ schedule_id: string }>();
    if (recurrence.error)
      throw new InternalServerErrorException(recurrence.error.message);
    if (!recurrence.data) throw new NotFoundException('Schedule not found');
    // Clients no longer write schedules directly (ADR-037): the role, or a team that looks
    // after the schedule's classroom.
    await this.requireOrgActor(accessToken, body.orgId, {
      scheduleId: recurrence.data.schedule_id,
    });
    await this.assertScheduleEditable(supabase, body.orgId, recurrence.data.schedule_id);
    await this.bookingConflictGuard?.refuseBookedSession(
      body.orgId,
      recurrence.data.schedule_id,
    );
    const { data, error } = await supabase
      .from('class_schedule_recurrence_exceptions')
      .insert({
        org_id: body.orgId,
        recurrence_id: body.scheduleId,
        occurrence_key: body.date,
        reason: body.reason?.trim() || null,
      })
      .select('occurrence_key, reason')
      .single();
    if (error) throw new InternalServerErrorException(error.message);
    return data;
  }

  // ─── Write endpoints ─────────────────────────────────────────────────────────

  async replaceSchedulesForLearningSpace(
    accessToken: string,
    dto: ReplaceSchedulesDto,
  ): Promise<{ scheduleIds: string[] }> {
    const actor = await this.requireOrgActor(accessToken, dto.orgId, {
      classroomId: dto.learningSpaceId,
    });
    return this.replaceSchedulesForLearningSpaceAs(dto, actor.profileId ?? dto.createdBy);
  }

  /**
   * Internal entry for trusted API callers (classroom provisioning from a
   * confirmed booking). The caller has already authorized the change.
   * `ignoreHoldIds` lists booking holds whose claimed time this write turns
   * into the classroom's own schedule. `publishActivity: false` leaves the
   * schedule announcement to the caller, which publishes it durably once the
   * whole classroom is ready.
   */
  async replaceSchedulesForLearningSpaceAs(
    dto: ReplaceSchedulesDto,
    actorProfileId: string,
    options: { ignoreHoldIds?: readonly string[]; publishActivity?: boolean } = {},
  ): Promise<{ scheduleIds: string[] }> {
    const { ignoreHoldIds, publishActivity = true } = options;
    const supabase = createSupabaseServiceClient();
    const now = new Date().toISOString();
    const { updates, inserts, removals } = await this.planSchedulesForLearningSpace(
      supabase,
      dto,
    );

    const scheduleIds: string[] = [];
    const insertedForActivity: InsertedScheduleActivityInput[] = [];
    const endedForActivity: Array<InsertedScheduleActivityInput & { until: string }> = [];
    const written = [
      ...updates.flatMap(({ saved, plan }) =>
        plan.schedule ? [{ id: saved.id, schedule: plan.schedule }] : [],
      ),
      ...inserts.map((schedule, index) => ({ id: `proposed-${index}`, schedule })),
    ];

    await this.guardScheduleWrite({
      orgId: dto.orgId,
      profileIds: SchedulesService.bookedProfileIds(dto.participants),
      proposed: written.map(({ id, schedule }) =>
        proposedSchedule({ ...schedule, id, orgId: dto.orgId }),
      ),
      ignoreHoldIds: ignoreHoldIds ?? [],
      write: async () => {
        // Remove first: cancel-before-hard-delete ordering for the FK on reminder_jobs
        // (see cascadeDeleteSchedules) needs the removed set settled before we touch
        // anything else, and keeps this step self-contained/easy to reason about.
        const deletedIds = removals
          .filter(({ end }) => !end)
          .map(({ saved }) => saved.id);
        if (deletedIds.length) {
          await this.cascadeDeleteSchedules(
            supabase,
            dto.orgId,
            deletedIds,
            actorProfileId,
          );
        }
        for (const { saved, end } of removals) {
          if (!end) continue;
          await this.endSeries(supabase, dto.orgId, saved.id, end, actorProfileId);
          endedForActivity.push(SchedulesService.endedActivity(saved, end.until));
        }

        for (const { saved, plan } of updates) {
          if (plan.kind === 'inPlace') {
            scheduleIds.push(saved.id);
            await this.updateScheduleInPlace(
              supabase,
              dto,
              saved,
              plan,
              actorProfileId,
              now,
            );
            const until = plan.schedule.recurrence?.until ?? null;
            if (until && until !== (saved.recurrence?.until ?? null))
              endedForActivity.push({
                scheduleId: saved.id,
                schedule: plan.schedule,
                until,
              });
            continue;
          }
          const newId = await this.cutSchedule(
            supabase,
            dto,
            saved,
            plan,
            actorProfileId,
            now,
          );
          if (newId && plan.schedule) {
            scheduleIds.push(newId);
            insertedForActivity.push({ scheduleId: newId, schedule: plan.schedule });
          }
          if (plan.end)
            endedForActivity.push(SchedulesService.endedActivity(saved, plan.end.until));
        }

        for (const schedule of inserts) {
          const scheduleId = await this.insertSchedule(supabase, dto, schedule, now);
          scheduleIds.push(scheduleId);
          insertedForActivity.push({ scheduleId, schedule });
        }
      },
    });

    if (publishActivity) {
      for (const inserted of insertedForActivity)
        await this.publishScheduleActivity(supabase, dto, inserted, 'created');
      for (const ended of endedForActivity)
        await this.publishScheduleActivity(supabase, dto, ended, 'ended');
    }

    // Reconcile reminders once, after all writes commit — reads the current
    // schedule set from the DB, cancels orphaned jobs for removed schedules, and
    // idempotently (re)builds jobs for every remaining one, including untouched
    // schedules (a cheap no-op for those). Closes the gap where this bulk-edit
    // flow previously never generated reminder/completion-check jobs synchronously
    // at all, relying solely on an async DB-trigger reconciliation pass.
    await this.reminderReconcileService?.reconcileAllSchedulesForLearningSpace(
      dto.orgId,
      dto.learningSpaceId,
    );

    return { scheduleIds };
  }

  /**
   * Refuses, as saving would, a schedule change that can't be made. For callers that
   * save other things first, so a refusal doesn't leave half of the edit behind.
   */
  async assertSchedulesCanChange(dto: ReplaceSchedulesDto): Promise<void> {
    await this.planSchedulesForLearningSpace(createSupabaseServiceClient(), dto);
  }

  /**
   * Decides what happens to each schedule: a schedule carrying an `id` that matches
   * an existing row updates it; everything else is a fresh insert. A client-supplied
   * id is never trusted on its own — it only ever takes effect if it matches a row we
   * just loaded for this exact org + learning space, so a stale/foreign/cross-tenant
   * id degrades safely into "treat as insert" rather than updating the wrong row.
   * Any existing schedule without a match is removed, which covers
   * `dto.removedScheduleIds`.
   */
  private async planSchedulesForLearningSpace(
    supabase: SupabaseServiceClient,
    dto: ReplaceSchedulesDto,
  ) {
    const existing = await this.loadExistingSchedulesForSync(
      supabase,
      dto.orgId,
      dto.learningSpaceId,
    );
    const unmatched = new Map(existing.map((saved) => [saved.id, saved]));
    const matched: Array<{ saved: SavedSchedule; next: ScheduleRowInput }> = [];
    const inserts: ScheduleRowInput[] = [];
    for (const next of dto.schedules) {
      const saved = next.id ? unmatched.get(next.id) : undefined;
      if (saved) {
        unmatched.delete(saved.id);
        matched.push({ saved, next });
      } else {
        inserts.push(next);
      }
    }
    const removed = [...unmatched.values()];

    const now = this.now();
    if (
      removed.length ||
      matched.some(({ saved, next }) => !keepsEverySession(saved, next, now))
    )
      await this.bookingConflictGuard?.refuseBookedClassroom(
        dto.orgId,
        dto.learningSpaceId,
      );

    const attended = await this.schedulesWithAttendance(
      supabase,
      dto.orgId,
      matched.filter(({ saved }) => !saved.recurrence).map(({ saved }) => saved.id),
    );
    return {
      inserts,
      removals: removed.map((saved) => ({ saved, end: planScheduleRemoval(saved, now) })),
      updates: matched.map(({ saved, next }) => ({
        saved,
        plan: planScheduleUpdate(saved, next, {
          now,
          hasAttendance: attended.has(saved.id),
        }),
      })),
    };
  }

  private static endedActivity(saved: SavedSchedule, until: string) {
    const { id: scheduleId, startAt, endAt, timezone } = saved;
    return {
      scheduleId,
      schedule: { id: scheduleId, startAt, endAt, timezone, recurrence: null },
      until,
    };
  }

  async deleteSchedulesForLearningSpace(
    accessToken: string,
    dto: DeleteSchedulesDto,
  ): Promise<{ success: true }> {
    const actor = await this.requireOrgActor(accessToken, dto.orgId, {
      classroomId: dto.learningSpaceId,
    });
    const supabase = createSupabaseServiceClient();

    await this.cascadeDeleteSchedulesForLearningSpace(
      supabase,
      dto.orgId,
      dto.learningSpaceId,
      actor.profileId ?? null,
    );

    return { success: true };
  }

  /** Staff cancelling a session from the calendar; booked lessons go through booking instead. */
  async cancelUnbookedSession(accessToken: string, dto: CancelSessionDto) {
    await this.requireOrgActor(accessToken, dto.orgId, {
      scheduleId: dto.scheduleId,
    });
    await this.bookingConflictGuard?.refuseBookedSession(dto.orgId, dto.scheduleId);
    return dto.scope === 'occurrence' || !dto.scope
      ? this.cancelScheduleSession(accessToken, dto)
      : this.cancelSeries(accessToken, dto);
  }

  /** Staff moving one session, or every coming one, from the calendar. */
  async rescheduleFromCalendar(accessToken: string, dto: RescheduleSessionDto) {
    if (dto.scope === 'all') {
      await this.requireOrgActor(accessToken, dto.orgId, {
        scheduleId: dto.scheduleId,
      });
      await this.bookingConflictGuard?.refuseBookedSeries(dto.orgId, dto.scheduleId);
    }
    return this.rescheduleScheduleSession(accessToken, dto);
  }

  /** Staff moving a session and the ones after it from the calendar. */
  async splitFromCalendar(accessToken: string, dto: SplitRecurringSessionDto) {
    await this.requireOrgActor(accessToken, dto.orgId, {
      scheduleId: dto.scheduleId,
    });
    await this.bookingConflictGuard?.refuseBookedSeries(dto.orgId, dto.scheduleId);
    return this.splitRecurringSeries(accessToken, dto);
  }

  /**
   * "This and following" ends the series the day before the session; "All events"
   * does so at the next session, because the ones already held are history. A
   * series with nothing before that is taken off the classroom, as the classroom
   * editor does.
   */
  private async cancelSeries(
    accessToken: string,
    dto: CancelSessionDto,
  ): Promise<{ success: true; mode: 'recurring' }> {
    const actor = await this.requireOrgActor(accessToken, dto.orgId, {
      scheduleId: dto.scheduleId,
    });
    const supabase = createSupabaseServiceClient();
    const { context, series } = await this.loadSeries(supabase, dto);
    const cut = cutSeries(series, this.seriesEditDate(series, dto));

    if (cut.wholeSeries) {
      await this.cascadeDeleteSchedules(
        supabase,
        dto.orgId,
        [dto.scheduleId],
        actor.profileId,
      );
    } else {
      await this.endSeries(supabase, dto.orgId, dto.scheduleId, cut, actor.profileId);
    }

    // Already cancelled: telling people must not turn it into a failure.
    try {
      await this.publishSeriesEnded({
        supabase,
        orgId: dto.orgId,
        actorProfileId: actor.profileId,
        context,
        until: cut.until,
        reason: dto.reason,
        suppressNotifications: dto.suppressNotifications,
      });
      if (!cut.wholeSeries)
        await this.reconcileRemindersForSchedule(dto.orgId, dto.scheduleId);
    } catch (postCommitError) {
      // eslint-disable-next-line no-console
      console.error(
        'cancelSeries: post-commit activity/reconcile failed',
        { scheduleId: dto.scheduleId },
        postCommitError,
      );
    }
    return { success: true, mode: 'recurring' };
  }

  private async endSeries(
    supabase: SupabaseServiceClient,
    orgId: string,
    scheduleId: string,
    end: Pick<SeriesEnd, 'until' | 'from'>,
    actorProfileId: string | null,
  ) {
    const { error } = await supabase.rpc('end_class_schedule_series', {
      p_org_id: orgId,
      p_schedule_id: scheduleId,
      p_until: end.until,
      p_from: end.from,
      p_actor_profile_id: actorProfileId,
      p_now: new Date().toISOString(),
    });
    if (error) throw new InternalServerErrorException(error.message);
  }

  async cancelScheduleSession(
    accessToken: string,
    dto: CancelSessionDto,
  ): Promise<{ success: true; mode: 'single' | 'recurring' }> {
    const actor = await this.requireOrgActor(accessToken, dto.orgId, {
      scheduleId: dto.scheduleId,
    });
    const supabase = createSupabaseServiceClient();
    const now = new Date().toISOString();
    await this.assertScheduleEditable(supabase, dto.orgId, dto.scheduleId);

    // Check if it has recurrence
    const { data: recurrenceRow, error: recurrenceError } = await supabase
      .from('class_schedule_recurrence')
      .select('id')
      .eq('org_id', dto.orgId)
      .eq('schedule_id', dto.scheduleId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();

    if (recurrenceError) {
      throw new InternalServerErrorException(recurrenceError.message);
    }

    if (!recurrenceRow) {
      // Non-recurring: update status
      const { error: updateError } = await supabase
        .from('class_schedules')
        .update({
          status: 'cancelled',
          updated_at: now,
          updated_by: actor.profileId,
        })
        .eq('id', dto.scheduleId)
        .eq('org_id', dto.orgId)
        .is('deleted_at', null);

      if (updateError) {
        throw new InternalServerErrorException(updateError.message);
      }

      return { success: true, mode: 'single' };
    }

    const occurrenceKey = dto.occurrenceKey;
    if (!occurrenceKey) {
      throw new BadRequestException('occurrenceKey is required for recurring sessions');
    }

    // Delete any existing override for this occurrence
    await supabase
      .from('class_schedule_recurrence_overrides')
      .delete()
      .eq('org_id', dto.orgId)
      .eq('recurrence_id', recurrenceRow.id)
      .eq('occurrence_key', occurrenceKey);

    // Upsert exception
    const { data: existingException } = await supabase
      .from('class_schedule_recurrence_exceptions')
      .select('id')
      .eq('org_id', dto.orgId)
      .eq('recurrence_id', recurrenceRow.id)
      .eq('occurrence_key', occurrenceKey)
      .maybeSingle<{ id: string }>();

    if (existingException) {
      const { error: updateError } = await supabase
        .from('class_schedule_recurrence_exceptions')
        .update({
          reason: dto.reason,
          suppress_notifications: dto.suppressNotifications,
          updated_at: now,
          updated_by: actor.profileId,
        })
        .eq('id', existingException.id)
        .eq('org_id', dto.orgId);

      if (updateError) {
        throw new InternalServerErrorException(updateError.message);
      }
    } else {
      const { error: insertError } = await supabase
        .from('class_schedule_recurrence_exceptions')
        .insert({
          id: randomUUID(),
          org_id: dto.orgId,
          recurrence_id: recurrenceRow.id,
          occurrence_key: occurrenceKey,
          reason: dto.reason,
          suppress_notifications: dto.suppressNotifications,
          created_at: now,
          created_by: actor.profileId,
          updated_at: now,
          updated_by: actor.profileId,
        });

      if (insertError) {
        throw new InternalServerErrorException(insertError.message);
      }
    }

    return { success: true, mode: 'recurring' };
  }

  async rescheduleScheduleSession(
    accessToken: string,
    dto: RescheduleSessionDto,
  ): Promise<
    | { success: true; mode: 'single' | 'recurring' }
    | {
        requiresConfirmation: true;
        futureOverrideCount: number;
        futureExceptionCount: number;
      }
  > {
    const actor = await this.requireOrgActor(accessToken, dto.orgId, {
      scheduleId: dto.scheduleId,
    });
    const supabase = createSupabaseServiceClient();
    const now = new Date().toISOString();
    const activityContext = await this.loadRescheduleActivityContext(
      supabase,
      dto.orgId,
      dto.scheduleId,
    );
    if (!activityContext) {
      throw new BadRequestException('Schedule not found');
    }
    await this.assertLearningSpaceEditable(
      supabase,
      dto.orgId,
      activityContext.learningSpaceId,
    );

    const { data: recurrenceRow, error: recurrenceError } = await supabase
      .from('class_schedule_recurrence')
      .select('id')
      .eq('org_id', dto.orgId)
      .eq('schedule_id', dto.scheduleId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();

    if (recurrenceError) {
      throw new InternalServerErrorException(recurrenceError.message);
    }

    if (!recurrenceRow) {
      const oldStartAt = activityContext?.startAt ?? null;
      const oldEndAt = activityContext?.endAt ?? null;

      await this.guardScheduleWrite({
        orgId: dto.orgId,
        profileIds: SchedulesService.bookedProfileIds(activityContext.members),
        proposed: [
          proposedSchedule({
            id: dto.scheduleId,
            orgId: dto.orgId,
            startAt: dto.startAt,
            endAt: dto.endAt,
            timezone: dto.timezone ?? activityContext.timezone,
          }),
        ],
        write: async () => {
          const { error: updateError } = await supabase
            .from('class_schedules')
            .update({
              start_at: dto.startAt,
              end_at: dto.endAt,
              timezone: dto.timezone,
              updated_at: now,
              updated_by: actor.profileId,
            })
            .eq('id', dto.scheduleId)
            .eq('org_id', dto.orgId)
            .is('deleted_at', null);

          if (updateError) {
            throw new InternalServerErrorException(updateError.message);
          }
        },
      });

      await this.publishSessionRescheduledActivity({
        supabase,
        orgId: dto.orgId,
        actorProfileId: actor.profileId,
        context: activityContext,
        oldStartAt,
        oldEndAt,
        newStartAt: dto.startAt,
        newEndAt: dto.endAt,
        reason: dto.reason,
        suppressNotifications: dto.suppressNotifications,
        dedupeKey: `class.session.rescheduled:${dto.orgId}:${dto.scheduleId}:${oldStartAt ?? dto.startAt}`,
      });
      await this.reconcileRemindersForSchedule(dto.orgId, dto.scheduleId);

      return { success: true, mode: 'single' };
    }

    if (dto.scope === 'all') {
      return this.rescheduleEntireRecurringSeries(supabase, dto, actor.profileId);
    }

    const occurrenceKey = dto.occurrenceKey;
    if (!occurrenceKey) {
      throw new BadRequestException('occurrenceKey is required for recurring sessions');
    }

    const patch = {
      startAt: dto.startAt,
      endAt: dto.endAt,
      ...(dto.reason ? { reason: dto.reason } : {}),
    };

    const existingOverrides = await this.loadActiveOverridesForOccurrence({
      supabase,
      orgId: dto.orgId,
      recurrenceId: recurrenceRow.id,
      occurrenceKey,
    });
    const existingOverride = existingOverrides[0] ?? null;
    const duplicateOverrideIds = existingOverrides
      .slice(1)
      .map((override) => override.id);

    const overrideId = existingOverride?.id ?? randomUUID();
    // Back at its own time, it is an ordinary session again rather than a moved one.
    const restored =
      Date.parse(dto.startAt) === Date.parse(occurrenceKey) &&
      Date.parse(dto.endAt) ===
        Date.parse(this.shiftOccurrenceEnd(occurrenceKey, activityContext) ?? '');

    await this.guardScheduleWrite({
      orgId: dto.orgId,
      profileIds: SchedulesService.bookedProfileIds(activityContext.members),
      proposed: [
        proposedSchedule({
          id: `${dto.scheduleId}:${occurrenceKey}`,
          orgId: dto.orgId,
          startAt: dto.startAt,
          endAt: dto.endAt,
          timezone: dto.timezone ?? activityContext.timezone,
        }),
      ],
      write: async () => {
        await supabase
          .from('class_schedule_recurrence_exceptions')
          .delete()
          .eq('org_id', dto.orgId)
          .eq('recurrence_id', recurrenceRow.id)
          .eq('occurrence_key', occurrenceKey);

        if (restored) {
          if (existingOverrides.length)
            await this.deleteDuplicateOverrides({
              supabase,
              orgId: dto.orgId,
              duplicateOverrideIds: existingOverrides.map((override) => override.id),
            });
          return;
        }

        if (existingOverride) {
          const { error: updateError } = await supabase
            .from('class_schedule_recurrence_overrides')
            .update({
              patch,
              suppress_notifications: dto.suppressNotifications,
              updated_at: now,
              updated_by: actor.profileId,
            })
            .eq('id', existingOverride.id)
            .eq('org_id', dto.orgId);

          if (updateError) {
            throw new InternalServerErrorException(updateError.message);
          }
        } else {
          const { error: insertError } = await supabase
            .from('class_schedule_recurrence_overrides')
            .insert({
              id: overrideId,
              org_id: dto.orgId,
              recurrence_id: recurrenceRow.id,
              occurrence_key: occurrenceKey,
              patch,
              suppress_notifications: dto.suppressNotifications,
              created_at: now,
              created_by: actor.profileId,
              updated_at: now,
              updated_by: actor.profileId,
            });

          if (insertError) {
            throw new InternalServerErrorException(insertError.message);
          }
        }

        if (duplicateOverrideIds.length) {
          await this.deleteDuplicateOverrides({
            supabase,
            orgId: dto.orgId,
            duplicateOverrideIds,
          });
        }
      },
    });

    const oldStartAt =
      typeof existingOverride?.patch?.startAt === 'string'
        ? existingOverride.patch.startAt
        : occurrenceKey;
    const oldEndAt =
      typeof existingOverride?.patch?.endAt === 'string'
        ? existingOverride.patch.endAt
        : this.shiftOccurrenceEnd(occurrenceKey, activityContext);

    await this.publishSessionRescheduledActivity({
      supabase,
      orgId: dto.orgId,
      actorProfileId: actor.profileId,
      context: activityContext,
      oldStartAt,
      oldEndAt,
      newStartAt: dto.startAt,
      newEndAt: dto.endAt,
      reason: dto.reason,
      suppressNotifications: dto.suppressNotifications,
      dedupeKey: `class.session.rescheduled:${dto.orgId}:${overrideId}`,
    });
    await this.reconcileRemindersForSchedule(dto.orgId, dto.scheduleId);

    return { success: true, mode: 'recurring' };
  }

  /**
   * "This and following events": the series ends the day before the edited session,
   * and a new series carries the new day and time on from there. The old
   * `class_schedules.id` keeps its past sessions, so attendance and charges stay
   * with them. When nothing comes before the session, the series moves in place.
   * Only a weekly series on one day can be edited this way; anything else goes
   * through the full classroom editor.
   *
   * `forEnrollmentChange`: a dated change to a booked classroom, which has checked
   * its own date and accounts for every later lesson itself, so one-off changes
   * are not carried over.
   */
  async splitRecurringSeries(
    accessToken: string,
    dto: SplitRecurringSessionDto,
    { forEnrollmentChange = false }: { forEnrollmentChange?: boolean } = {},
  ): Promise<
    | { success: true; oldScheduleId: string; newScheduleId: string }
    | SeriesEditConfirmation
  > {
    const actor = await this.requireOrgActor(accessToken, dto.orgId, {
      scheduleId: dto.scheduleId,
    });
    const supabase = createSupabaseServiceClient();
    if (!dto.byWeekday || dto.byWeekday.length !== 1) {
      throw new BadRequestException('byWeekday must contain exactly one weekday');
    }
    const loaded = await this.loadSeries(supabase, dto);
    const { context, series } = loaded;

    const date = sessionDate(series, dto.occurrenceKey);
    if (isCancelled(series, date)) {
      throw new BadRequestException('Cannot split a series on a cancelled occurrence');
    }
    if (series.until && date > sessionDate(series, series.until)) {
      throw new BadRequestException(
        'This occurrence is past the series end date and can no longer be split — the series may have just been ended by another edit.',
      );
    }
    if (!forEnrollmentChange) {
      this.seriesEditDate(series, { ...dto, scope: 'thisAndFollowing' });
      if (Date.parse(dto.newStartAt) <= this.now().getTime())
        throw new BadRequestException(
          'The new time has already passed. Pick a later date or time.',
        );
    }

    const newTimezone = dto.timezone ?? series.timezone;
    const move = moveSeries(series, {
      date,
      newStartAt: dto.newStartAt,
      newTimezone,
      carryOneOffs: !forEnrollmentChange,
      editedDate: date,
    });
    const confirmation = this.confirmationFor(move, dto.confirmDropFutureOverrides);
    if (confirmation) return confirmation;

    const newScheduleId = await this.writeSeriesMove(supabase, loaded, move, {
      orgId: dto.orgId,
      scheduleId: dto.scheduleId,
      startAt: dto.newStartAt,
      endAt: dto.newEndAt,
      timezone: newTimezone,
      byWeekday: dto.byWeekday,
      actorProfileId: actor.profileId,
    });

    // The move already committed: a failure past this point must not turn it into an
    // error response. The DB-trigger-driven reconcile queue is the fallback.
    try {
      if (move.wholeSeries)
        await this.publishSeriesMoved(supabase, loaded, dto, actor.profileId, {
          date,
          startAt: dto.newStartAt,
          endAt: dto.newEndAt,
        });
      else
        await this.publishScheduleSplitActivities({
          supabase,
          orgId: dto.orgId,
          actorProfileId: actor.profileId,
          context,
          oldUntil: move.until,
          newScheduleId,
          newStartAt: dto.newStartAt,
          newEndAt: dto.newEndAt,
          reason: dto.reason,
          suppressNotifications: dto.suppressNotifications,
        });
      await this.reconcileMovedSeries(dto.orgId, dto.scheduleId, newScheduleId);
    } catch (postCommitError) {
      // eslint-disable-next-line no-console
      console.error(
        'splitRecurringSeries: post-commit activity/reconcile failed',
        { scheduleId: dto.scheduleId, newScheduleId },
        postCommitError,
      );
    }

    return { success: true, oldScheduleId: dto.scheduleId, newScheduleId };
  }

  // ─── Private helpers ─────────────────────────────────────────────────────────

  private async requireOrgActor(
    accessToken: string,
    orgId: string,
    // ADR-037: the role, or a team that looks after the schedule's classroom.
    target: PermissionTarget,
    permission: OrgPermissionKey = 'classrooms.schedule',
  ) {
    const sessionSupabase = createSupabaseSessionClient(accessToken);
    const {
      data: { user },
      error: userError,
    } = await sessionSupabase.auth.getUser();

    if (userError || !user) {
      throw new UnauthorizedException('Unauthorized');
    }

    const { data: account, error: accountError } = await createSupabaseServiceClient()
      .from('accounts')
      .select('id, active_profile_id')
      .eq('auth_user_id', user.id)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string; active_profile_id: string | null }>();

    if (accountError) {
      throw new InternalServerErrorException(accountError.message);
    }
    if (!account) {
      throw new ForbiddenException('Not a member of this organization');
    }

    // Owners, admins or staff whose role includes it (ADR-012), or a team (ADR-037).
    await requireOrgPermissionOn(user.id, orgId, permission, target);

    const profileId =
      account.active_profile_id ??
      (await this.resolveFallbackActorProfileId(orgId, account.id)) ??
      account.id;

    return {
      accountId: account.id,
      profileId,
    };
  }

  private async resolveFallbackActorProfileId(orgId: string, accountId: string) {
    const { data, error } = await createSupabaseServiceClient()
      .from('profiles')
      .select('id')
      .eq('org_id', orgId)
      .eq('account_id', accountId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (error) {
      throw new InternalServerErrorException(error.message);
    }

    return data?.id ?? null;
  }

  private async loadActiveOverridesForOccurrence(input: {
    supabase: SupabaseServiceClient;
    orgId: string;
    recurrenceId: string;
    occurrenceKey: string;
  }) {
    const { data, error } = await input.supabase
      .from('class_schedule_recurrence_overrides')
      .select('id, patch, updated_at, created_at')
      .eq('org_id', input.orgId)
      .eq('recurrence_id', input.recurrenceId)
      .eq('occurrence_key', input.occurrenceKey)
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
      .order('created_at', { ascending: false })
      .returns<ScheduleOverrideLookupRow[]>();

    if (error) {
      throw new InternalServerErrorException(error.message);
    }

    return data ?? [];
  }

  private async deleteDuplicateOverrides(input: {
    supabase: SupabaseServiceClient;
    orgId: string;
    duplicateOverrideIds: string[];
  }) {
    const { error } = await input.supabase
      .from('class_schedule_recurrence_overrides')
      .delete()
      .eq('org_id', input.orgId)
      .in('id', input.duplicateOverrideIds);

    if (error) {
      throw new InternalServerErrorException(error.message);
    }
  }

  private async loadRescheduleActivityContext(
    supabase: SupabaseServiceClient,
    orgId: string,
    scheduleId: string,
  ): Promise<RescheduleActivityContext | null> {
    const { data, error } = await supabase
      .from('class_schedules')
      .select(
        `
          id, title, start_at, end_at, timezone,
          source_learning_space_id, source_channel_id,
          participants:class_schedule_participants(
            profile_id, role, display_name, avatar_url, theme_key
          )
        `,
      )
      .eq('org_id', orgId)
      .eq('id', scheduleId)
      .is('deleted_at', null)
      .maybeSingle<{
        id: string;
        title: string;
        start_at: string;
        end_at: string;
        timezone: string | null;
        source_learning_space_id: string | null;
        source_channel_id: string | null;
        participants: Array<{
          profile_id: string;
          role: string | null;
          display_name: string | null;
          avatar_url: string | null;
          theme_key: string | null;
        }> | null;
      }>();

    if (error) {
      throw new InternalServerErrorException(error.message);
    }
    if (!data) {
      return null;
    }

    return {
      scheduleId: data.id,
      title: data.title,
      startAt: data.start_at,
      endAt: data.end_at,
      timezone: data.timezone,
      learningSpaceId: data.source_learning_space_id,
      channelId: data.source_channel_id,
      members: (data.participants ?? []).map((participant) => ({
        profileId: participant.profile_id,
        role: participant.role,
        displayName: participant.display_name,
        avatarUrl: participant.avatar_url,
        themeKey: participant.theme_key,
      })),
    };
  }

  private async publishSessionRescheduledActivity(input: {
    supabase: SupabaseServiceClient;
    orgId: string;
    actorProfileId: string | null;
    context: RescheduleActivityContext | null;
    oldStartAt: string | null;
    oldEndAt: string | null;
    newStartAt: string;
    newEndAt: string;
    reason: string | null;
    suppressNotifications: boolean;
    dedupeKey: string;
  }) {
    if (!input.context?.learningSpaceId || !input.context.channelId) {
      return;
    }

    await publishActivityEvent({
      supabase: input.supabase,
      orgId: input.orgId,
      eventType: 'class.session.rescheduled',
      sourceKind: input.actorProfileId ? 'profile' : 'system',
      actorProfileId: input.actorProfileId,
      scope: {
        kind: 'learning_space',
        learningSpaceId: input.context.learningSpaceId,
      },
      objectRef: {
        kind: 'session',
        id: input.oldStartAt ?? input.newStartAt,
      },
      targetRef: { kind: 'learning_space', id: input.context.learningSpaceId },
      audienceRules: [{ kind: 'all_in_scope' }],
      payload: {
        learningSpaceId: input.context.learningSpaceId,
        channelId: input.context.channelId,
        scheduleId: input.context.scheduleId,
        title: input.context.title,
        learningSpaceTitle: input.context.title,
        channelRouteKind: 'space',
        startAt: input.newStartAt,
        endAt: input.newEndAt,
        occurrenceStart: input.oldStartAt,
        rescheduledFromStartAt: input.oldStartAt,
        rescheduledFromEndAt: input.oldEndAt,
        rescheduledToStartAt: input.newStartAt,
        rescheduledToEndAt: input.newEndAt,
        rescheduledReason: input.reason,
        reason: input.reason,
        timezone: input.context.timezone,
        firstSessionStartAt: input.newStartAt,
        firstSessionTimezone: input.context.timezone,
        members: input.context.members,
        suppressNotifications: input.suppressNotifications,
      },
      dedupeKey: input.dedupeKey,
      refreshOnDedupe: true,
      createdBy: input.actorProfileId,
    });
  }

  private async loadRecurrenceSplitDetail(
    supabase: SupabaseServiceClient,
    orgId: string,
    scheduleId: string,
  ): Promise<RecurrenceSplitLookupRow | null> {
    const { data, error } = await supabase
      .from('class_schedule_recurrence')
      .select(
        `
          id, frequency, interval, timezone, until, count, byday,
          exceptions:class_schedule_recurrence_exceptions(occurrence_key, reason, suppress_notifications),
          overrides:class_schedule_recurrence_overrides(occurrence_key, patch, suppress_notifications)
        `,
      )
      .eq('org_id', orgId)
      .eq('schedule_id', scheduleId)
      .is('deleted_at', null)
      .maybeSingle<RecurrenceSplitLookupRow>();

    if (error) {
      throw new InternalServerErrorException(error.message);
    }
    return data ?? null;
  }

  /** v1 of the quick-edit "This and following"/"All events" scopes only
   * supports the simple weekly + single-weekday shape that `expandRecurringEvents`
   * actually implements (monthly/yearly/multi-weekday DB columns exist but
   * aren't consumed by expansion) — anything else must go through the full
   * classroom editor, which accepts arbitrary RecurrenceRowInput shapes. */
  private assertSimpleWeeklyRecurrence(recurrence: RecurrenceSplitLookupRow) {
    if (recurrence.frequency !== 'weekly' || (recurrence.byday ?? []).length !== 1) {
      throw new BadRequestException(
        'This quick edit only supports a simple weekly, single-weekday recurrence — use the full classroom editor for this schedule.',
      );
    }
  }

  /** The schedule and its weekly rule, checked to be editable as a series. */
  private async loadSeries(
    supabase: SupabaseServiceClient,
    dto: { orgId: string; scheduleId: string },
  ) {
    const context = await this.loadRescheduleActivityContext(
      supabase,
      dto.orgId,
      dto.scheduleId,
    );
    if (!context) {
      throw new BadRequestException('Schedule not found');
    }
    await this.assertLearningSpaceEditable(supabase, dto.orgId, context.learningSpaceId);
    const recurrence = await this.loadRecurrenceSplitDetail(
      supabase,
      dto.orgId,
      dto.scheduleId,
    );
    if (!recurrence) {
      throw new BadRequestException('This schedule is not recurring');
    }
    this.assertSimpleWeeklyRecurrence(recurrence);
    const series: WeeklySeries = {
      startAt: context.startAt,
      // As the calendar reads it. A new timezone never applies to existing dates.
      timezone: context.timezone ?? recurrence.timezone ?? 'UTC',
      weekday: recurrence.byday![0]!,
      interval: recurrence.interval ?? 1,
      until: recurrence.until,
      count: recurrence.count,
      exceptions: recurrence.exceptions ?? [],
      overrides: recurrence.overrides ?? [],
    };
    return { context, series, recurrenceId: recurrence.id };
  }

  /** The date a series-wide edit applies from: never a session that has started. */
  private seriesEditDate(
    series: WeeklySeries,
    dto: {
      scope?: 'occurrence' | 'thisAndFollowing' | 'all';
      occurrenceKey: string | null;
    },
  ) {
    if (dto.scope === 'all') {
      const next = nextSessionDate(series, this.now());
      if (!next) throw new BadRequestException('This series has no sessions to come.');
      return next;
    }
    if (!dto.occurrenceKey) {
      throw new BadRequestException('occurrenceKey is required for recurring sessions');
    }
    const date = sessionDate(series, dto.occurrenceKey);
    if (Date.parse(startsAt(series, date)) <= this.now().getTime())
      throw new BadRequestException(
        'This session has already started. Change the series from a later session.',
      );
    return date;
  }

  private confirmationFor(
    move: SeriesMove,
    confirmed: boolean,
  ): SeriesEditConfirmation | null {
    if (confirmed || !(move.droppedExceptionCount || move.droppedOverrideCount))
      return null;
    return {
      requiresConfirmation: true,
      futureOverrideCount: move.droppedOverrideCount,
      futureExceptionCount: move.droppedExceptionCount,
    };
  }

  /** Stores a planned move in one transaction; returns the id its sessions now have. */
  private async writeSeriesMove(
    supabase: SupabaseServiceClient,
    { context, series, recurrenceId }: Awaited<ReturnType<typeof this.loadSeries>>,
    move: SeriesMove,
    to: {
      orgId: string;
      scheduleId: string;
      startAt: string;
      endAt: string;
      timezone: string;
      byWeekday: string[];
      actorProfileId: string;
    },
  ): Promise<string> {
    const shared = {
      p_org_id: to.orgId,
      p_schedule_id: to.scheduleId,
      p_new_start_at: to.startAt,
      p_new_end_at: to.endAt,
      p_new_timezone: to.timezone,
      p_new_byday: to.byWeekday,
      p_actor_profile_id: to.actorProfileId,
      p_now: new Date().toISOString(),
    };
    const { data, error } = await this.guardScheduleWrite({
      orgId: to.orgId,
      profileIds: SchedulesService.bookedProfileIds(context.members),
      proposed: [
        proposedSchedule({
          id: to.scheduleId,
          orgId: to.orgId,
          startAt: to.startAt,
          endAt: to.endAt,
          timezone: to.timezone,
          recurrence: {
            frequency: 'weekly',
            interval: series.interval,
            count: move.count,
            until: series.until,
            timezone: to.timezone,
            byday: to.byWeekday,
            exceptions: move.carriedExceptions.map((row) => ({
              occurrenceKey: row.occurrence_key,
            })),
            overrides: move.carriedOverrides.map((row) => ({
              occurrenceKey: row.occurrence_key,
              patch: row.patch,
            })),
          },
        }),
      ],
      write: async () =>
        move.wholeSeries
          ? supabase.rpc('update_class_schedule_series', {
              ...shared,
              p_recurrence_id: recurrenceId,
              p_kept_exceptions: toRpcExceptions(move.carriedExceptions),
              p_kept_overrides: toRpcOverrides(move.carriedOverrides),
            })
          : supabase.rpc('split_class_schedule_series', {
              ...shared,
              p_old_until: move.until,
              p_kept_exceptions: toRpcExceptions(move.keptExceptions),
              p_kept_overrides: toRpcOverrides(move.keptOverrides),
              p_new_count: move.count,
              p_new_exceptions: toRpcExceptions(move.carriedExceptions),
              p_new_overrides: toRpcOverrides(move.carriedOverrides),
            }),
    });
    if (error) {
      throw new InternalServerErrorException(error.message);
    }
    return move.wholeSeries ? to.scheduleId : (data as string);
  }

  /** Reminders are kept per schedule, so each schedule needs its own call. */
  private async reconcileMovedSeries(
    orgId: string,
    oldScheduleId: string,
    newScheduleId: string,
  ) {
    for (const scheduleId of new Set([oldScheduleId, newScheduleId]))
      await this.reconcileRemindersForSchedule(orgId, scheduleId);
  }

  /** Tells the classroom, naming the first session that moved. */
  private publishSeriesMoved(
    supabase: SupabaseServiceClient,
    { context, series }: Awaited<ReturnType<typeof this.loadSeries>>,
    dto: {
      orgId: string;
      scheduleId: string;
      reason: string | null;
      suppressNotifications: boolean;
    },
    actorProfileId: string,
    to: { date: string; startAt: string; endAt: string },
  ) {
    const oldStartAt = startsAt(series, to.date);
    return this.publishSessionRescheduledActivity({
      supabase,
      orgId: dto.orgId,
      actorProfileId,
      context,
      oldStartAt,
      oldEndAt: this.shiftOccurrenceEnd(oldStartAt, context),
      newStartAt: to.startAt,
      newEndAt: to.endAt,
      reason: dto.reason,
      suppressNotifications: dto.suppressNotifications,
      dedupeKey: `class.session.rescheduled:${dto.orgId}:${dto.scheduleId}:all:${new Date().toISOString()}`,
    });
  }

  /**
   * "All events": every session still to come moves by as much as the edited one.
   * Sessions that have started keep their time, because attendance and charges are
   * stored under it; the series is split at the next session when there are any.
   */
  private async rescheduleEntireRecurringSeries(
    supabase: SupabaseServiceClient,
    dto: RescheduleSessionDto,
    actorProfileId: string,
  ): Promise<{ success: true; mode: 'recurring' } | SeriesEditConfirmation> {
    // Defensive: `parseRescheduleSessionDto` already enforces this for HTTP callers.
    if (!dto.byWeekday || dto.byWeekday.length !== 1) {
      throw new BadRequestException("scope 'all' requires exactly one byWeekday entry");
    }
    const loaded = await this.loadSeries(supabase, dto);
    const { series } = loaded;
    const timezone = dto.timezone ?? series.timezone;
    const editedDate = dto.occurrenceKey ? sessionDate(series, dto.occurrenceKey) : null;
    const date = this.seriesEditDate(series, dto);
    const first = firstMovedSession(series, {
      nextDate: date,
      editedDate,
      newStartAt: dto.startAt,
      newEndAt: dto.endAt,
      newTimezone: timezone,
      now: this.now(),
    });
    const move = moveSeries(series, {
      date,
      newStartAt: first.startAt,
      newTimezone: timezone,
      carryOneOffs: true,
      editedDate,
    });
    const confirmation = this.confirmationFor(move, dto.confirmDropFutureOverrides);
    if (confirmation) return confirmation;

    const newScheduleId = await this.writeSeriesMove(supabase, loaded, move, {
      orgId: dto.orgId,
      scheduleId: dto.scheduleId,
      ...first,
      timezone,
      byWeekday: dto.byWeekday,
      actorProfileId,
    });

    // Committed above, so a failure from here on must not become an error response.
    try {
      await this.publishSeriesMoved(supabase, loaded, dto, actorProfileId, {
        date,
        ...first,
      });
      await this.reconcileMovedSeries(dto.orgId, dto.scheduleId, newScheduleId);
    } catch (postCommitError) {
      // eslint-disable-next-line no-console
      console.error(
        'rescheduleEntireRecurringSeries: post-commit activity/reconcile failed',
        { scheduleId: dto.scheduleId },
        postCommitError,
      );
    }

    return { success: true, mode: 'recurring' };
  }

  private static seriesPayload(input: {
    context: RescheduleActivityContext;
    reason: string | null;
    suppressNotifications: boolean;
  }) {
    return {
      learningSpaceId: input.context.learningSpaceId,
      channelId: input.context.channelId,
      suppressNotifications: input.suppressNotifications,
      title: input.context.title,
      learningSpaceTitle: input.context.title,
      channelRouteKind: 'space',
      members: input.context.members,
      reason: input.reason,
    };
  }

  private async publishSeriesEnded(input: {
    supabase: SupabaseServiceClient;
    orgId: string;
    actorProfileId: string | null;
    context: RescheduleActivityContext;
    until: string;
    reason: string | null;
    suppressNotifications: boolean;
  }) {
    if (!input.context.learningSpaceId || !input.context.channelId) {
      return;
    }
    await publishActivityEvent({
      supabase: input.supabase,
      orgId: input.orgId,
      eventType: 'class.schedule.ended',
      sourceKind: input.actorProfileId ? 'profile' : 'system',
      actorProfileId: input.actorProfileId,
      scope: { kind: 'learning_space', learningSpaceId: input.context.learningSpaceId },
      objectRef: { kind: 'schedule', id: input.context.scheduleId },
      targetRef: { kind: 'learning_space', id: input.context.learningSpaceId },
      audienceRules: [{ kind: 'all_in_scope' }],
      payload: {
        ...SchedulesService.seriesPayload(input),
        scheduleId: input.context.scheduleId,
        until: input.until,
        recurrenceUntil: input.until,
        timezone: input.context.timezone,
      },
      dedupeKey: `class.schedule.ended:${input.orgId}:${input.context.scheduleId}:${input.until}`,
      createdBy: input.actorProfileId,
    });
  }

  private async publishScheduleSplitActivities(input: {
    supabase: SupabaseServiceClient;
    orgId: string;
    actorProfileId: string | null;
    context: RescheduleActivityContext;
    oldUntil: string;
    newScheduleId: string;
    newStartAt: string;
    newEndAt: string;
    reason: string | null;
    suppressNotifications: boolean;
  }) {
    if (!input.context.learningSpaceId || !input.context.channelId) {
      return;
    }

    await this.publishSeriesEnded({ ...input, until: input.oldUntil });

    await publishActivityEvent({
      supabase: input.supabase,
      orgId: input.orgId,
      eventType: 'class.schedule.created',
      sourceKind: input.actorProfileId ? 'profile' : 'system',
      actorProfileId: input.actorProfileId,
      scope: { kind: 'learning_space', learningSpaceId: input.context.learningSpaceId },
      objectRef: { kind: 'schedule', id: input.newScheduleId },
      targetRef: { kind: 'learning_space', id: input.context.learningSpaceId },
      audienceRules: [{ kind: 'all_in_scope' }],
      payload: {
        ...SchedulesService.seriesPayload(input),
        scheduleId: input.newScheduleId,
        startAt: input.newStartAt,
        endAt: input.newEndAt,
      },
      dedupeKey: `class.schedule.created:${input.orgId}:${input.newScheduleId}`,
      createdBy: input.actorProfileId,
    });
  }

  private async reconcileRemindersForSchedule(orgId: string, scheduleId: string) {
    await this.reminderReconcileService?.reconcileNextReminderJobForSchedule({
      orgId,
      scheduleId,
    });
  }

  private shiftOccurrenceEnd(
    occurrenceStartAt: string,
    context: RescheduleActivityContext | null,
  ) {
    if (!context) {
      return null;
    }
    const baseStart = new Date(context.startAt).getTime();
    const baseEnd = new Date(context.endAt).getTime();
    const occurrenceStart = new Date(occurrenceStartAt).getTime();
    if (
      Number.isNaN(baseStart) ||
      Number.isNaN(baseEnd) ||
      Number.isNaN(occurrenceStart)
    ) {
      return null;
    }

    return new Date(occurrenceStart + (baseEnd - baseStart)).toISOString();
  }

  /** Thin wrapper preserving "delete every schedule in this learning space"
   * semantics for callers that want it (e.g. archiving/deleting a classroom). */
  private async cascadeDeleteSchedulesForLearningSpace(
    supabase: SupabaseServiceClient,
    orgId: string,
    learningSpaceId: string,
    actorProfileId: string | null,
  ) {
    const { data: existingSchedules, error: fetchError } = await supabase
      .from('class_schedules')
      .select('id')
      .eq('org_id', orgId)
      .eq('source_learning_space_id', learningSpaceId)
      .is('deleted_at', null)
      .returns<Array<{ id: string }>>();

    if (fetchError) {
      throw new InternalServerErrorException(fetchError.message);
    }

    await this.cascadeDeleteSchedules(
      supabase,
      orgId,
      (existingSchedules ?? []).map((r) => r.id),
      actorProfileId,
    );
  }

  private async cascadeDeleteSchedules(
    supabase: SupabaseServiceClient,
    orgId: string,
    scheduleIds: string[],
    actorProfileId: string | null,
  ) {
    if (!scheduleIds.length) return;
    const now = new Date().toISOString();

    // Cancel active reminder jobs before source_schedule_id is nulled by the FK.
    const { error: cancelJobsError } = await supabase
      .from('reminder_jobs')
      .update({
        status: 'canceled',
        lease_owner: null,
        lease_until: null,
        updated_at: now,
      })
      .eq('org_id', orgId)
      .in('source_schedule_id', scheduleIds)
      .not('status', 'in', '("succeeded","canceled","dead_letter")')
      .is('deleted_at', null);

    if (cancelJobsError) {
      throw new InternalServerErrorException(cancelJobsError.message);
    }

    const referencedScheduleIds = await this.schedulesWithAttendance(
      supabase,
      orgId,
      scheduleIds,
    );
    const softDeleteScheduleIds = scheduleIds.filter((id) =>
      referencedScheduleIds.has(id),
    );
    const hardDeleteScheduleIds = scheduleIds.filter(
      (id) => !referencedScheduleIds.has(id),
    );

    const { data: recurrenceRows, error: recurrenceError } = await supabase
      .from('class_schedule_recurrence')
      .select('id')
      .eq('org_id', orgId)
      .in('schedule_id', scheduleIds)
      .returns<Array<{ id: string }>>();

    if (recurrenceError) {
      throw new InternalServerErrorException(recurrenceError.message);
    }

    const recurrenceIds = (recurrenceRows ?? []).map((r) => r.id);

    if (recurrenceIds.length) {
      const { error: e1 } = await supabase
        .from('class_schedule_recurrence_exceptions')
        .delete()
        .eq('org_id', orgId)
        .in('recurrence_id', recurrenceIds);
      if (e1) throw new InternalServerErrorException(e1.message);

      const { error: e2 } = await supabase
        .from('class_schedule_recurrence_overrides')
        .delete()
        .eq('org_id', orgId)
        .in('recurrence_id', recurrenceIds);
      if (e2) throw new InternalServerErrorException(e2.message);

      const { error: e3 } = await supabase
        .from('class_schedule_recurrence')
        .delete()
        .eq('org_id', orgId)
        .in('schedule_id', scheduleIds);
      if (e3) throw new InternalServerErrorException(e3.message);
    }

    const { error: e4 } = await supabase
      .from('class_schedule_participants')
      .delete()
      .eq('org_id', orgId)
      .in('schedule_id', scheduleIds);
    if (e4) throw new InternalServerErrorException(e4.message);

    if (hardDeleteScheduleIds.length) {
      const { error: e5 } = await supabase
        .from('class_schedules')
        .delete()
        .eq('org_id', orgId)
        .in('id', hardDeleteScheduleIds);
      if (e5) throw new InternalServerErrorException(e5.message);
    }

    if (softDeleteScheduleIds.length) {
      const { error: e6 } = await supabase
        .from('class_schedules')
        .update({
          status: 'cancelled',
          deleted_at: now,
          deleted_by: actorProfileId,
          updated_at: now,
          updated_by: actorProfileId,
        })
        .eq('org_id', orgId)
        .in('id', softDeleteScheduleIds);
      if (e6) throw new InternalServerErrorException(e6.message);
    }
  }

  private async schedulesWithAttendance(
    supabase: SupabaseServiceClient,
    orgId: string,
    scheduleIds: string[],
  ): Promise<Set<string>> {
    if (!scheduleIds.length) return new Set();
    const { data, error } = await supabase
      .from('class_session_completions')
      .select('schedule_id')
      .eq('org_id', orgId)
      .in('schedule_id', scheduleIds)
      .is('deleted_at', null)
      .returns<Array<{ schedule_id: string }>>();
    if (error) throw new InternalServerErrorException(error.message);
    return new Set((data ?? []).map((row) => row.schedule_id));
  }

  /** The classroom's schedules as they are saved, to compare the edited ones with. */
  private async loadExistingSchedulesForSync(
    supabase: SupabaseServiceClient,
    orgId: string,
    learningSpaceId: string,
  ): Promise<SavedSchedule[]> {
    const { data: scheduleRows, error: scheduleError } = await supabase
      .from('class_schedules')
      .select('id, start_at, end_at, timezone')
      .eq('org_id', orgId)
      .eq('source_learning_space_id', learningSpaceId)
      .eq('source_kind', 'class_session')
      .is('deleted_at', null)
      .returns<
        Array<{ id: string; start_at: string; end_at: string; timezone: string | null }>
      >();
    if (scheduleError) throw new InternalServerErrorException(scheduleError.message);
    if (!scheduleRows?.length) return [];

    const { data: recurrenceRows, error: recurrenceError } = await supabase
      .from('class_schedule_recurrence')
      .select('id, schedule_id, frequency, interval, count, until, timezone, byday')
      .eq('org_id', orgId)
      .in(
        'schedule_id',
        scheduleRows.map((row) => row.id),
      )
      .is('deleted_at', null)
      .returns<
        Array<{
          id: string;
          schedule_id: string;
          frequency: string;
          interval: number | null;
          count: number | null;
          until: string | null;
          timezone: string | null;
          byday: string[] | null;
        }>
      >();
    if (recurrenceError) throw new InternalServerErrorException(recurrenceError.message);

    const oneOffs = await this.loadOneOffChanges(
      supabase,
      orgId,
      (recurrenceRows ?? []).map((row) => row.id),
    );
    const recurrences = new Map(
      (recurrenceRows ?? []).map((row) => [row.schedule_id, row]),
    );
    return scheduleRows.map((row) => {
      const recurrence = recurrences.get(row.id);
      return {
        id: row.id,
        startAt: row.start_at,
        endAt: row.end_at,
        // As the calendar reads it.
        timezone: row.timezone ?? recurrence?.timezone ?? 'UTC',
        recurrenceId: recurrence?.id ?? null,
        recurrence: recurrence
          ? {
              frequency: recurrence.frequency,
              interval: recurrence.interval,
              count: recurrence.count,
              until: recurrence.until,
              byday: recurrence.byday,
              exceptions: oneOffs.exceptions.filter(
                ({ recurrence_id }) => recurrence_id === recurrence.id,
              ),
              overrides: oneOffs.overrides.filter(
                ({ recurrence_id }) => recurrence_id === recurrence.id,
              ),
            }
          : null,
      };
    });
  }

  private async loadOneOffChanges(
    supabase: SupabaseServiceClient,
    orgId: string,
    recurrenceIds: string[],
  ) {
    type Row = { id: string; recurrence_id: string };
    if (!recurrenceIds.length)
      return {
        exceptions: [] as Array<Row & SeriesException>,
        overrides: [] as Array<Row & SeriesOverride>,
      };
    const [exceptions, overrides] = await Promise.all([
      supabase
        .from('class_schedule_recurrence_exceptions')
        .select('id, recurrence_id, occurrence_key, reason, suppress_notifications')
        .eq('org_id', orgId)
        .in('recurrence_id', recurrenceIds)
        .is('deleted_at', null)
        .returns<Array<Row & SeriesException>>(),
      supabase
        .from('class_schedule_recurrence_overrides')
        .select('id, recurrence_id, occurrence_key, patch, suppress_notifications')
        .eq('org_id', orgId)
        .in('recurrence_id', recurrenceIds)
        .is('deleted_at', null)
        .returns<Array<Row & SeriesOverride>>(),
    ]);
    const error = exceptions.error ?? overrides.error;
    if (error) throw new InternalServerErrorException(error.message);
    return { exceptions: exceptions.data ?? [], overrides: overrides.data ?? [] };
  }

  private async publishScheduleActivity(
    supabase: SupabaseServiceClient,
    dto: ReplaceSchedulesDto,
    inserted: InsertedScheduleActivityInput & { until?: string },
    kind: 'created' | 'ended',
  ) {
    const recurrenceUntil = inserted.until ?? inserted.schedule.recurrence?.until ?? null;

    await publishActivityEvent({
      supabase,
      orgId: dto.orgId,
      eventType: kind === 'created' ? 'class.schedule.created' : 'class.schedule.ended',
      sourceKind: 'profile',
      actorProfileId: dto.createdBy,
      scope: { kind: 'learning_space', learningSpaceId: dto.learningSpaceId },
      objectRef: { kind: 'schedule', id: inserted.scheduleId },
      targetRef: { kind: 'learning_space', id: dto.learningSpaceId },
      audienceRules: [{ kind: 'all_in_scope' }],
      payload: {
        learningSpaceId: dto.learningSpaceId,
        channelId: dto.channelId,
        scheduleId: inserted.scheduleId,
        title: dto.title,
        learningSpaceTitle: dto.title,
        channelRouteKind: 'space',
        startAt: inserted.schedule.startAt,
        endAt: inserted.schedule.endAt,
        timezone: inserted.schedule.timezone,
        recurrenceUntil,
        until: recurrenceUntil,
        members: dto.participants.map((participant) => ({
          profileId: participant.profileId,
          displayName: participant.displayName,
          avatarUrl: participant.avatarUrl,
          themeKey: participant.themeKey,
          role: participant.kind,
          kind: participant.kind,
        })),
      },
      // A series can be given another end later, which is news again.
      dedupeKey:
        `class.schedule.${kind}:${dto.orgId}:${inserted.scheduleId}` +
        (inserted.until ? `:${inserted.until}` : ''),
      createdBy: dto.createdBy,
    });
  }

  private async insertSchedule(
    supabase: SupabaseServiceClient,
    dto: ReplaceSchedulesDto,
    schedule: ScheduleRowInput,
    now: string,
  ): Promise<string> {
    const scheduleId = randomUUID();
    const { error } = await supabase.from('class_schedules').insert({
      id: scheduleId,
      org_id: dto.orgId,
      title: dto.title,
      description: dto.description,
      location: null,
      meeting_link: null,
      start_at: schedule.startAt,
      end_at: schedule.endAt,
      timezone: schedule.timezone,
      status: 'scheduled',
      visibility: 'class-members',
      theme_key: dto.themeKey ?? null,
      source_kind: 'class_session',
      source_learning_space_id: dto.learningSpaceId,
      source_channel_id: dto.channelId,
      created_at: now,
      created_by: dto.createdBy,
      updated_at: now,
      updated_by: dto.createdBy,
    });
    if (error) throw new InternalServerErrorException(error.message);

    await this.insertScheduleParticipants(
      supabase,
      dto.orgId,
      scheduleId,
      dto.participants,
      dto.createdBy,
      now,
    );
    if (schedule.recurrence)
      await this.insertScheduleRecurrence(
        supabase,
        dto.orgId,
        scheduleId,
        schedule,
        dto.createdBy,
        now,
      );
    return scheduleId;
  }

  /**
   * Ends the saved schedule before its next session and writes the edited one from
   * there. Returns the new schedule's id, or null when it has no coming session.
   */
  private async cutSchedule(
    supabase: SupabaseServiceClient,
    dto: ReplaceSchedulesDto,
    saved: SavedSchedule,
    plan: Extract<ScheduleUpdatePlan, { kind: 'cut' }>,
    actorProfileId: string,
    now: string,
  ): Promise<string | null> {
    const { end, schedule } = plan;
    if (!end || !schedule?.recurrence) {
      if (end) await this.endSeries(supabase, dto.orgId, saved.id, end, actorProfileId);
      return schedule ? this.insertSchedule(supabase, dto, schedule, now) : null;
    }

    // One transaction, and it doesn't announce the carried changes again.
    const { data: newId, error } = await supabase.rpc('split_class_schedule_series', {
      p_org_id: dto.orgId,
      p_schedule_id: saved.id,
      p_old_until: end.until,
      p_kept_exceptions: toRpcExceptions(end.keptExceptions),
      p_kept_overrides: toRpcOverrides(end.keptOverrides),
      p_new_start_at: schedule.startAt,
      p_new_end_at: schedule.endAt,
      p_new_timezone: schedule.timezone,
      p_new_byday: schedule.recurrence.byday,
      p_new_count: schedule.recurrence.count,
      p_new_exceptions: toRpcExceptions(plan.carriedExceptions),
      p_new_overrides: toRpcOverrides(plan.carriedOverrides),
      p_actor_profile_id: actorProfileId,
      p_now: now,
    });
    if (error) throw new InternalServerErrorException(error.message);

    // The split copies the old rule and people; the editor may have changed both.
    const { data: recurrence, error: recurrenceError } = await supabase
      .from('class_schedule_recurrence')
      .select('id')
      .eq('org_id', dto.orgId)
      .eq('schedule_id', newId as string)
      .single<{ id: string }>();
    if (recurrenceError) throw new InternalServerErrorException(recurrenceError.message);
    await this.updateScheduleInPlace(
      supabase,
      dto,
      { id: newId as string, recurrenceId: recurrence.id },
      { ...plan, schedule, rekey: false },
      actorProfileId,
      now,
    );
    return newId as string;
  }

  private async insertScheduleParticipants(
    supabase: SupabaseServiceClient,
    orgId: string,
    scheduleId: string,
    participants: ReplaceSchedulesDto['participants'],
    createdBy: string,
    now: string,
  ) {
    const filtered = participants;
    if (!filtered.length) return;

    const rows = filtered.map((p) => ({
      id: randomUUID(),
      org_id: orgId,
      schedule_id: scheduleId,
      profile_id: p.profileId,
      role: p.kind,
      status: 'accepted',
      display_name: p.displayName,
      avatar_url: p.avatarUrl ?? null,
      theme_key: p.themeKey ?? null,
      created_at: now,
      created_by: createdBy,
      updated_at: now,
      updated_by: createdBy,
    }));

    const { error } = await supabase.from('class_schedule_participants').insert(rows);
    if (error) throw new InternalServerErrorException(error.message);
  }

  private async insertScheduleRecurrence(
    supabase: SupabaseServiceClient,
    orgId: string,
    scheduleId: string,
    schedule: ScheduleRowInput,
    createdBy: string,
    now: string,
  ) {
    const recurrence = schedule.recurrence!;
    const recurrenceId = randomUUID();

    const { error: recurrenceError } = await supabase
      .from('class_schedule_recurrence')
      .insert({
        id: recurrenceId,
        org_id: orgId,
        schedule_id: scheduleId,
        frequency: recurrence.frequency,
        interval: recurrence.interval ?? null,
        count: recurrence.count ?? null,
        until: recurrence.until ?? null,
        timezone: recurrence.timezone ?? null,
        raw_rrule: recurrence.rawRrule ?? null,
        bysecond: recurrence.bysecond ?? null,
        byminute: recurrence.byminute ?? null,
        byhour: recurrence.byhour ?? null,
        byday: recurrence.byday ?? null,
        bymonthday: recurrence.bymonthday ?? null,
        byyearday: recurrence.byyearday ?? null,
        byweekno: recurrence.byweekno ?? null,
        bymonth: recurrence.bymonth ?? null,
        bysetpos: recurrence.bysetpos ?? null,
        wkst: recurrence.wkst ?? null,
        created_at: now,
        created_by: createdBy,
        updated_at: now,
        updated_by: createdBy,
      });

    if (recurrenceError) {
      throw new InternalServerErrorException(recurrenceError.message);
    }

    await this.insertOneOffChanges(
      supabase,
      orgId,
      recurrenceId,
      recurrence.exceptions,
      recurrence.overrides,
      createdBy,
      now,
    );
  }

  /**
   * Updates an existing `class_schedule_recurrence` row in place (preserving its
   * id) instead of the insert-only path used for brand-new schedules — this is
   * what lets a recurring schedule that already has confirmations/reminder-job
   * history keep that history when its recurrence rule changes.
   */
  private async updateScheduleRecurrence(
    supabase: SupabaseServiceClient,
    orgId: string,
    recurrenceId: string,
    schedule: ScheduleRowInput,
    updatedBy: string,
    now: string,
  ) {
    const recurrence = schedule.recurrence!;

    const { error: recurrenceError } = await supabase
      .from('class_schedule_recurrence')
      .update({
        frequency: recurrence.frequency,
        interval: recurrence.interval ?? null,
        count: recurrence.count ?? null,
        until: recurrence.until ?? null,
        timezone: recurrence.timezone ?? null,
        raw_rrule: recurrence.rawRrule ?? null,
        bysecond: recurrence.bysecond ?? null,
        byminute: recurrence.byminute ?? null,
        byhour: recurrence.byhour ?? null,
        byday: recurrence.byday ?? null,
        bymonthday: recurrence.bymonthday ?? null,
        byyearday: recurrence.byyearday ?? null,
        byweekno: recurrence.byweekno ?? null,
        bymonth: recurrence.bymonth ?? null,
        bysetpos: recurrence.bysetpos ?? null,
        wkst: recurrence.wkst ?? null,
        updated_at: now,
        updated_by: updatedBy,
      })
      .eq('id', recurrenceId)
      .eq('org_id', orgId);

    if (recurrenceError) {
      throw new InternalServerErrorException(recurrenceError.message);
    }

    await this.syncOneOffChanges(
      supabase,
      orgId,
      recurrenceId,
      recurrence.exceptions,
      recurrence.overrides,
      updatedBy,
      now,
    );
  }

  /**
   * Makes a recurrence's cancelled and moved sessions match the edited ones, writing
   * only what differs: the family is told about every row that is written, and a row
   * remembers whether they were to be told at all.
   */
  private async syncOneOffChanges(
    supabase: SupabaseServiceClient,
    orgId: string,
    recurrenceId: string,
    exceptions: RecurrenceExceptionInput[],
    overrides: RecurrenceOverrideInput[],
    actorProfileId: string,
    now: string,
  ) {
    const saved = await this.loadOneOffChanges(supabase, orgId, [recurrenceId]);
    const diff = <
      Row extends { id: string; occurrence_key: string },
      Next extends { occurrenceKey: string },
    >(
      rows: Row[],
      wanted: Next[],
      same: (row: Row, next: Next) => boolean,
    ) => {
      const stale = new Map(rows.map((row) => [Date.parse(row.occurrence_key), row]));
      const added = wanted.filter((next) => {
        const key = Date.parse(next.occurrenceKey);
        const row = stale.get(key);
        if (!row || !same(row, next)) return true;
        stale.delete(key);
        return false;
      });
      return { added, staleIds: [...stale.values()].map((row) => row.id) };
    };
    const reasonOf = (value: unknown) =>
      (typeof value === 'string' && value.trim()) || null;
    const cancelled = diff(
      saved.exceptions,
      exceptions,
      (row, next) => reasonOf(row.reason) === reasonOf(next.reason),
    );
    const moved = diff(
      saved.overrides,
      overrides,
      (row, next) =>
        sameMove(row.patch, next.patch) &&
        reasonOf(row.patch?.reason ?? row.patch?.description) ===
          reasonOf(next.patch.reason),
    );

    for (const [table, staleIds] of [
      ['class_schedule_recurrence_exceptions', cancelled.staleIds],
      ['class_schedule_recurrence_overrides', moved.staleIds],
    ] as const) {
      if (!staleIds.length) continue;
      const { error } = await supabase
        .from(table)
        .delete()
        .eq('org_id', orgId)
        .in('id', staleIds);
      if (error) throw new InternalServerErrorException(error.message);
    }
    await this.insertOneOffChanges(
      supabase,
      orgId,
      recurrenceId,
      cancelled.added,
      moved.added,
      actorProfileId,
      now,
    );
  }

  private async insertOneOffChanges(
    supabase: SupabaseServiceClient,
    orgId: string,
    recurrenceId: string,
    exceptions: RecurrenceExceptionInput[],
    overrides: RecurrenceOverrideInput[],
    actorProfileId: string,
    now: string,
  ) {
    if (exceptions.length) {
      const exceptionRows = exceptions.map((e) => ({
        id: randomUUID(),
        org_id: orgId,
        recurrence_id: recurrenceId,
        occurrence_key: e.occurrenceKey,
        reason: e.reason ?? null,
        created_at: now,
        created_by: actorProfileId,
        updated_at: now,
        updated_by: actorProfileId,
      }));

      const { error } = await supabase
        .from('class_schedule_recurrence_exceptions')
        .insert(exceptionRows);
      if (error) throw new InternalServerErrorException(error.message);
    }

    if (overrides.length) {
      const overrideRows = overrides.map((o) => ({
        id: randomUUID(),
        org_id: orgId,
        recurrence_id: recurrenceId,
        occurrence_key: o.occurrenceKey,
        patch: o.patch,
        created_at: now,
        created_by: actorProfileId,
        updated_at: now,
        updated_by: actorProfileId,
      }));

      const { error } = await supabase
        .from('class_schedule_recurrence_overrides')
        .insert(overrideRows);
      if (error) throw new InternalServerErrorException(error.message);
    }
  }

  /**
   * Updates a matched schedule in place instead of deleting and recreating it —
   * the core of the fix: `class_schedules.id` (and therefore anything keyed off
   * it, like `class_session_completions`) survives edits, including converting a
   * one-off session into a recurring one.
   */
  private async updateScheduleInPlace(
    supabase: SupabaseServiceClient,
    dto: ReplaceSchedulesDto,
    saved: Pick<SavedSchedule, 'id' | 'recurrenceId'>,
    plan: Omit<Extract<ScheduleUpdatePlan, { kind: 'inPlace' }>, 'kind'>,
    actorProfileId: string,
    now: string,
  ) {
    const { id: existingScheduleId, recurrenceId: existingRecurrenceId } = saved;
    const { schedule } = plan;
    if (plan.rekey && schedule.recurrence && existingRecurrenceId) {
      // Moves the carried changes to the new time without announcing them again.
      const { error } = await supabase.rpc('update_class_schedule_series', {
        p_org_id: dto.orgId,
        p_schedule_id: existingScheduleId,
        p_recurrence_id: existingRecurrenceId,
        p_new_start_at: schedule.startAt,
        p_new_end_at: schedule.endAt,
        p_new_timezone: schedule.timezone,
        p_new_byday: schedule.recurrence.byday,
        p_kept_exceptions: toRpcExceptions(plan.carriedExceptions),
        p_kept_overrides: toRpcOverrides(plan.carriedOverrides),
        p_actor_profile_id: actorProfileId,
        p_now: now,
      });
      if (error) throw new InternalServerErrorException(error.message);
    }

    const { error: updateError } = await supabase
      .from('class_schedules')
      .update({
        title: dto.title,
        description: dto.description,
        theme_key: dto.themeKey ?? null,
        start_at: schedule.startAt,
        end_at: schedule.endAt,
        timezone: schedule.timezone,
        updated_at: now,
        updated_by: actorProfileId,
      })
      .eq('id', existingScheduleId)
      .eq('org_id', dto.orgId);

    if (updateError) {
      throw new InternalServerErrorException(updateError.message);
    }

    // Participants: nothing outside this table references a participant row's
    // own id, so delete+reinsert scoped to just this schedule is safe and simple.
    const { error: deleteParticipantsError } = await supabase
      .from('class_schedule_participants')
      .delete()
      .eq('org_id', dto.orgId)
      .eq('schedule_id', existingScheduleId);
    if (deleteParticipantsError) {
      throw new InternalServerErrorException(deleteParticipantsError.message);
    }
    await this.insertScheduleParticipants(
      supabase,
      dto.orgId,
      existingScheduleId,
      dto.participants,
      actorProfileId,
      now,
    );

    if (schedule.recurrence) {
      if (existingRecurrenceId) {
        await this.updateScheduleRecurrence(
          supabase,
          dto.orgId,
          existingRecurrenceId,
          schedule,
          actorProfileId,
          now,
        );
      } else {
        await this.insertScheduleRecurrence(
          supabase,
          dto.orgId,
          existingScheduleId,
          schedule,
          actorProfileId,
          now,
        );
      }
    } else if (existingRecurrenceId) {
      // Recurrence just got turned off — exceptions/overrides cascade-delete
      // with it (ON DELETE CASCADE from class_schedule_recurrence).
      const { error: deleteRecurrenceError } = await supabase
        .from('class_schedule_recurrence')
        .delete()
        .eq('org_id', dto.orgId)
        .eq('id', existingRecurrenceId);
      if (deleteRecurrenceError) {
        throw new InternalServerErrorException(deleteRecurrenceError.message);
      }
    }
  }

  /** Archived classrooms are read-only (docs/operations/class-archive-lifecycle.md).
   * Enforced on every session mutation (cancel / reschedule / split) so no caller
   * can bypass it — apps/web used to be the only place this was checked. */
  private async assertLearningSpaceEditable(
    supabase: SupabaseServiceClient,
    orgId: string,
    learningSpaceId: string | null,
  ): Promise<void> {
    if (!learningSpaceId) return;

    const { data, error } = await supabase
      .from('learning_spaces')
      .select('status, archived_at')
      .eq('id', learningSpaceId)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .maybeSingle<{ status: string | null; archived_at: string | null }>();

    if (error) {
      throw new InternalServerErrorException(error.message);
    }
    if (data?.archived_at || data?.status === 'archived') {
      throw new BadRequestException('Archived classrooms cannot be changed.');
    }
  }

  /** Cancel does not otherwise load the schedule row, so resolve its learning
   * space here. A missing schedule is left to the existing cancel logic. */
  private async assertScheduleEditable(
    supabase: SupabaseServiceClient,
    orgId: string,
    scheduleId: string,
  ): Promise<void> {
    const { data, error } = await supabase
      .from('class_schedules')
      .select('source_learning_space_id')
      .eq('id', scheduleId)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .maybeSingle<{ source_learning_space_id: string | null }>();

    if (error) {
      throw new InternalServerErrorException(error.message);
    }
    await this.assertLearningSpaceEditable(
      supabase,
      orgId,
      data?.source_learning_space_id ?? null,
    );
  }

  private async attachLearningSpaceArchiveMetadata(
    orgId: string,
    rows: Array<Record<string, unknown>>,
  ) {
    const learningSpaceIds = Array.from(
      new Set(
        rows
          .map((row) => row.source_learning_space_id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );

    if (!learningSpaceIds.length) {
      return rows;
    }

    const { data, error } = await createSupabaseServiceClient()
      .from('learning_spaces')
      .select('id,status,archived_at')
      .eq('org_id', orgId)
      .in('id', learningSpaceIds);

    if (error) {
      return rows;
    }

    const byId = new Map((data ?? []).map((row) => [row.id, row]));
    return rows.map((row) => ({
      ...row,
      source_learning_space:
        typeof row.source_learning_space_id === 'string'
          ? (byId.get(row.source_learning_space_id) ?? null)
          : null,
    }));
  }
}
