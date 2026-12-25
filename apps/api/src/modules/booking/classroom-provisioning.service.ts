import { classroomWelcomeText } from './classroom-welcome';
import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type {
  BookingClassroomVM,
  BookingIntervalVM,
  ChannelLiveSessionConfigVM,
} from '@iconicedu/shared-types';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { requireAdminAccount } from '@iconicedu/api/lib/auth/require-admin-account';
import { addClassroomToHomeTeams } from '@iconicedu/api/lib/staff-assignments/home-teams';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import type {
  ParticipantRowInput,
  ScheduleRowInput,
} from '@iconicedu/api/modules/schedules/dto';
import { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import { BOOKING_FUNNEL_EVENTS, BookingFunnel } from './booking-funnel';
import { readClassroomPeople } from './classroom-people';
import {
  CLASSROOM_READY_EVENT_KIND,
  classroomReadyDedupeKey,
  type ClassroomReadyEventV1,
} from './classroom-ready-event';
import {
  classroomAppearanceOf,
  classroomLiveSessionConfig,
  PROVISIONING_LEASE_SECONDS,
  provisioningRetryDelayMs,
} from './classroom-provisioning-policy';

const CLASSROOM_CHANNEL_CAPABILITIES = [
  'has_schedule',
  'has_homework',
  'has_summaries',
] as const;

/** Same defaults the staff classroom editor gives a new learning-space channel. */
const CLASSROOM_CHANNEL_UI_DEFAULTS = {
  messageUiThemeKey: 'feed',
  defaultRightPanelOpen: false,
  defaultRightPanelKey: 'channel_info',
  infoPanel: {
    showHeader: false,
    showDetails: false,
    showMedia: false,
    showMembers: false,
    showQuickActions: false,
    showHiddenQuickActions: false,
  },
};

/**
 * A UUID derived from the enrollment, so every retry writes the same rows and a
 * partly provisioned classroom is completed rather than duplicated.
 */
export function stableUuid(...parts: string[]) {
  const hex = createHash('sha256').update(parts.join(':')).digest('hex');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

interface ProvisioningContext {
  orgId: string;
  enrollmentId: string;
  holdId: string;
  title: string;
  subject: string;
  tutor: ParticipantRowInput;
  learner: ParticipantRowInput;
  guardians: ParticipantRowInput[];
  liveSession: ChannelLiveSessionConfigVM;
  /** Colour and icon from Settings → Classrooms. */
  appearance: ReturnType<typeof classroomAppearanceOf>;
  firstLesson: BookingIntervalVM;
  skippedForClosure: BookingIntervalVM[];
  weekday: string;
  tutorLocalTime: string;
  tutorTimezone: string;
  recurrenceWeekday?: string | null;
  recurrenceLocalTime?: string | null;
  recurrenceTimezone?: string | null;
}

/** The weekly schedule a booking becomes. */
export function classroomScheduleOf(
  context: Pick<
    ProvisioningContext,
    | 'firstLesson'
    | 'skippedForClosure'
    | 'weekday'
    | 'tutorLocalTime'
    | 'tutorTimezone'
    | 'recurrenceWeekday'
    | 'recurrenceLocalTime'
    | 'recurrenceTimezone'
  >,
  existingScheduleId: string | null,
): ScheduleRowInput {
  const recurrenceTimezone = context.recurrenceTimezone ?? context.tutorTimezone;
  const recurrenceLocalTime = context.recurrenceLocalTime ?? context.tutorLocalTime;
  const recurrenceWeekday = context.recurrenceWeekday ?? context.weekday;
  const [hour, minute] = recurrenceLocalTime.split(':').map(Number) as [number, number];
  return {
    id: existingScheduleId,
    startAt: context.firstLesson.startAt,
    endAt: context.firstLesson.endAt,
    timezone: recurrenceTimezone,
    recurrence: {
      frequency: 'weekly',
      interval: 1,
      count: null,
      until: null,
      timezone: recurrenceTimezone,
      rawRrule: `FREQ=WEEKLY;BYMINUTE=${minute};BYHOUR=${hour};BYDAY=${recurrenceWeekday};WKST=MO`,
      bysecond: null,
      byminute: [minute],
      byhour: [hour],
      byday: [recurrenceWeekday],
      bymonthday: null,
      byyearday: null,
      byweekno: null,
      bymonth: null,
      bysetpos: null,
      wkst: 'MO',
      // Lessons skipped for a closure were never booked, so the classroom skips them too.
      exceptions: context.skippedForClosure.map((lesson) => ({
        occurrenceKey: lesson.startAt,
        reason: 'Academy closed',
      })),
      overrides: [],
    },
  };
}

interface ProvisioningClaim {
  orgId: string;
  enrollmentId: string;
  attempts: number;
}

export interface ProvisioningDispatchResult {
  claimed: number;
  succeeded: number;
  failed: number;
}

type EnrollmentRow = NonNullable<
  Awaited<ReturnType<PrismaService['tutoringEnrollment']['findFirst']>>
>;

/** The classroom state of an enrollment, read without side effects. */
export function classroomOf(enrollment: {
  id?: string;
  provisioningStatus: string;
  classroomId: string | null;
}): BookingClassroomVM {
  if (enrollment.provisioningStatus !== 'provisioned' || !enrollment.classroomId)
    return { status: 'setting_up', classroomId: null };
  const generated =
    enrollment.id &&
    stableUuid(enrollment.id, 'learning-space') === enrollment.classroomId;
  return {
    status: 'ready',
    classroomId: enrollment.classroomId,
    ...(generated && enrollment.id
      ? { channelId: stableUuid(enrollment.id, 'channel') }
      : {}),
  };
}

/**
 * Turns a confirmed tutoring enrollment into a real classroom: a one-to-one
 * learning space with its channel, members, meeting and schedule (REQ-022: a
 * classroom is created only when a booking is confirmed).
 *
 * Provisioning is a leased work queue in `tutoring_enrollments`, like the other
 * dispatch workers. Every attempt first claims the enrollment through
 * `claim_classroom_provisioning`, so confirmation, the cron worker and a staff
 * retry never build one classroom at the same time. A failure keeps the
 * enrollment queued with exponential backoff. The build itself is an
 * idempotent command: every row's id derives from the enrollment, so a retry
 * finishes a partial classroom instead of duplicating it. The booking claims
 * stay active until the schedule exists, so the time is never free in between.
 */
@Injectable()
export class ClassroomProvisioningService {
  private readonly logger = new Logger(ClassroomProvisioningService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly schedules: SchedulesService,
    @Optional() private readonly funnel?: BookingFunnel,
  ) {}

  /**
   * One attempt for one enrollment, right now, unless another worker holds it.
   * Never throws for a provisioning failure; the queue retries it.
   */
  async provisionNow(
    orgId: string,
    enrollmentId: string,
    leaseOwner: string,
  ): Promise<BookingClassroomVM> {
    const [claim] = await this.claim({ leaseOwner, orgId, enrollmentId, limit: 1 });
    if (claim) {
      const classroom = await this.attempt(claim, leaseOwner);
      if (classroom) return classroom;
    }
    const enrollment = await this.prisma.tutoringEnrollment.findFirst({
      where: { orgId, id: enrollmentId },
      select: { id: true, provisioningStatus: true, classroomId: true },
    });
    if (!enrollment) throw new NotFoundException('Enrollment not found');
    return classroomOf(enrollment);
  }

  /** The cron worker: provisions every due enrollment it can claim. */
  async dispatchDue(input: {
    limit?: number;
    leaseSeconds?: number;
    leaseOwner?: string;
  }): Promise<ProvisioningDispatchResult> {
    const leaseOwner = input.leaseOwner ?? 'classroom-provisioning-dispatch';
    const claims = await this.claim({
      leaseOwner,
      limit: input.limit ?? 20,
      leaseSeconds: input.leaseSeconds,
    });
    let succeeded = 0;
    for (const claim of claims) {
      if (await this.attempt(claim, leaseOwner)) succeeded += 1;
    }
    return { claimed: claims.length, succeeded, failed: claims.length - succeeded };
  }

  /** Staff retry: runs now and clears the backoff, reporting the error if it fails again. */
  async retryAsStaff(authUserId: string, orgId: string, enrollmentId: string) {
    await requireAdminAccount(authUserId, orgId, 'classrooms.create');
    await this.prisma.tutoringEnrollment.updateMany({
      where: { orgId, id: enrollmentId, provisioningStatus: 'pending' },
      data: { provisioningNextAttemptAt: new Date() },
    });
    const classroom = await this.provisionNow(orgId, enrollmentId, 'staff-retry');
    const enrollment = await this.prisma.tutoringEnrollment.findFirstOrThrow({
      where: { orgId, id: enrollmentId },
      select: { provisioningAttempts: true, lastProvisioningError: true },
    });
    return {
      classroom,
      attempts: enrollment.provisioningAttempts,
      lastError: classroom.status === 'ready' ? null : enrollment.lastProvisioningError,
    };
  }

  /** Confirmed bookings still waiting for their classroom, for staff follow-up. */
  async listPendingForStaff(authUserId: string, orgId: string) {
    await requireAdminAccount(authUserId, orgId, 'classrooms.view');
    const rows = await this.prisma.tutoringEnrollment.findMany({
      where: { orgId, provisioningStatus: 'pending' },
      orderBy: { createdAt: 'asc' },
      take: 200,
      select: {
        id: true,
        holdId: true,
        learnerProfileId: true,
        tutorProfileId: true,
        createdAt: true,
        provisioningAttempts: true,
        provisioningNextAttemptAt: true,
        lastProvisioningError: true,
      },
    });
    return rows.map((row) => ({
      enrollmentId: row.id,
      holdId: row.holdId,
      learnerProfileId: row.learnerProfileId,
      tutorProfileId: row.tutorProfileId,
      confirmedAt: row.createdAt.toISOString(),
      attempts: row.provisioningAttempts,
      nextAttemptAt: row.provisioningNextAttemptAt.toISOString(),
      lastError: row.lastProvisioningError,
    }));
  }

  private async claim(input: {
    leaseOwner: string;
    limit: number;
    leaseSeconds?: number;
    orgId?: string;
    enrollmentId?: string;
  }): Promise<ProvisioningClaim[]> {
    return this.prisma.$queryRaw<ProvisioningClaim[]>`
      select org_id as "orgId", enrollment_id as "enrollmentId", attempts
        from public.claim_classroom_provisioning(
          ${input.limit}::integer,
          ${input.leaseOwner},
          ${input.leaseSeconds ?? PROVISIONING_LEASE_SECONDS}::integer,
          ${input.orgId ?? null}::uuid,
          ${input.enrollmentId ?? null}::uuid
        )
    `;
  }

  /** Builds one claimed classroom; on failure records it and schedules the next attempt. */
  private async attempt(
    claim: ProvisioningClaim,
    leaseOwner: string,
  ): Promise<BookingClassroomVM | null> {
    try {
      const classroom = await this.build(claim.orgId, claim.enrollmentId, leaseOwner);
      this.funnel?.forOrg(claim.orgId, BOOKING_FUNNEL_EVENTS.classroomProvisioned, {
        enrollmentId: claim.enrollmentId,
        attempts: claim.attempts + 1,
        leaseOwner,
      });
      return classroom;
    } catch (error) {
      this.funnel?.forOrg(
        claim.orgId,
        BOOKING_FUNNEL_EVENTS.classroomProvisioningFailed,
        {
          enrollmentId: claim.enrollmentId,
          attempts: claim.attempts + 1,
          leaseOwner,
        },
      );
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Classroom provisioning failed for enrollment ${claim.enrollmentId}: ${message}`,
      );
      const attempts = claim.attempts + 1;
      await this.prisma.tutoringEnrollment
        .updateMany({
          where: {
            orgId: claim.orgId,
            id: claim.enrollmentId,
            provisioningStatus: 'pending',
            provisioningLeaseOwner: leaseOwner,
          },
          data: {
            provisioningAttempts: attempts,
            lastProvisioningError: message.slice(0, 500),
            provisioningNextAttemptAt: new Date(
              Date.now() + provisioningRetryDelayMs(attempts),
            ),
            provisioningLeaseOwner: null,
            provisioningLeaseExpiresAt: null,
          },
        })
        .catch(() => undefined);
      return null;
    }
  }

  private async build(
    orgId: string,
    enrollmentId: string,
    leaseOwner: string,
  ): Promise<BookingClassroomVM> {
    const enrollment = await this.prisma.tutoringEnrollment.findFirst({
      where: { orgId, id: enrollmentId },
    });
    if (!enrollment) throw new NotFoundException('Enrollment not found');
    if (enrollment.provisioningStatus === 'provisioned') return classroomOf(enrollment);

    const context = await this.readContext(enrollment);
    const supabase = createSupabaseServiceClient();
    const learningSpaceId = stableUuid(enrollmentId, 'learning-space');
    const channelId = stableUuid(enrollmentId, 'channel');
    const members = [context.tutor, context.learner, ...context.guardians];
    const actorProfileId = context.guardians[0]?.profileId ?? context.tutor.profileId;
    const now = new Date().toISOString();
    const audit = {
      created_at: now,
      created_by: actorProfileId,
      updated_at: now,
      updated_by: actorProfileId,
    };

    await upsertRows(supabase, 'learning_spaces', [
      {
        id: learningSpaceId,
        org_id: orgId,
        kind: 'one_on_one',
        status: 'active',
        title: context.title,
        icon_key: context.appearance.iconKey,
        subject: context.subject,
        description: null,
        ...audit,
      },
    ]);
    await upsertRows(supabase, 'channels', [
      {
        id: channelId,
        org_id: orgId,
        kind: 'channel',
        topic: context.title,
        icon_key: context.appearance.iconKey,
        description: null,
        visibility: 'private',
        purpose: 'learning-space',
        status: 'active',
        posting_policy_kind: 'members-only',
        allow_threads: true,
        allow_reactions: true,
        ui_theme_key: context.appearance.themeKey,
        ui_defaults: {
          ...CLASSROOM_CHANNEL_UI_DEFAULTS,
          themeKey: context.appearance.themeKey,
        },
        live_session_config: context.liveSession,
        primary_entity_kind: 'learning_space',
        primary_entity_id: learningSpaceId,
        created_by_profile_id: actorProfileId,
        ...audit,
      },
    ]);
    await upsertRows(supabase, 'learning_space_channels', [
      {
        id: stableUuid(enrollmentId, 'learning-space-channel'),
        org_id: orgId,
        learning_space_id: learningSpaceId,
        channel_id: channelId,
        is_primary: true,
        ...audit,
      },
    ]);
    await upsertRows(
      supabase,
      'learning_space_participants',
      members.map((member) => ({
        id: stableUuid(enrollmentId, 'participant', member.profileId),
        org_id: orgId,
        learning_space_id: learningSpaceId,
        profile_id: member.profileId,
        ...audit,
      })),
    );
    await upsertRows(
      supabase,
      'channel_members',
      members.map((member) => ({
        id: stableUuid(enrollmentId, 'channel-member', member.profileId),
        org_id: orgId,
        channel_id: channelId,
        profile_id: member.profileId,
        joined_at: now,
        role_in_channel: null,
        ...audit,
      })),
    );
    await upsertRows(
      supabase,
      'channel_capabilities',
      CLASSROOM_CHANNEL_CAPABILITIES.map((capability) => ({
        id: stableUuid(enrollmentId, 'capability', capability),
        org_id: orgId,
        channel_id: channelId,
        capability,
        ...audit,
      })),
    );

    // The family lands in a classroom that explains itself (posted once: stable id).
    const welcomeId = stableUuid(enrollmentId, 'welcome-message');
    await upsertRows(supabase, 'messages', [
      {
        id: welcomeId,
        org_id: orgId,
        channel_id: channelId,
        sender_profile_id: context.tutor.profileId,
        type: 'text',
        visibility_type: 'all',
        created_by: context.tutor.profileId,
        updated_by: context.tutor.profileId,
      },
    ]);
    const { error: welcomeError } = await supabase.from('message_text').upsert(
      [
        {
          message_id: welcomeId,
          org_id: orgId,
          payload: {
            text: classroomWelcomeText({
              subject: context.subject,
              tutorName: context.tutor.displayName,
              learnerName: context.learner.displayName,
            }),
          },
        },
      ],
      { onConflict: 'message_id', ignoreDuplicates: true },
    );
    if (welcomeError)
      throw new Error(`message_text could not be written: ${welcomeError.message}`);

    const existingScheduleId = await readClassroomScheduleId(
      supabase,
      orgId,
      learningSpaceId,
    );
    const { scheduleIds } = await this.schedules.replaceSchedulesForLearningSpaceAs(
      {
        orgId,
        learningSpaceId,
        channelId,
        createdBy: actorProfileId,
        title: context.title,
        description: null,
        themeKey: context.appearance.themeKey,
        participants: members,
        schedules: [classroomScheduleOf(context, existingScheduleId)],
        removedScheduleIds: [],
      },
      actorProfileId,
      {
        // The schedule takes over the time this booking's claims were holding.
        ignoreHoldIds: [context.holdId],
        // Announced below through the outbox, once the classroom is complete.
        publishActivity: false,
      },
    );
    const scheduleId = scheduleIds[0];
    if (!scheduleId) throw new Error('The classroom schedule was not created');
    const ready: ClassroomReadyEventV1 = {
      version: 1,
      enrollmentId,
      learningSpaceId,
      channelId,
      scheduleId,
      title: context.title,
      startAt: context.firstLesson.startAt,
      endAt: context.firstLesson.endAt,
      timezone: context.tutorTimezone,
      actorProfileId,
      members,
    };

    // ADR-036 §8: the staff who know the family and the tutor look after the class.
    await addClassroomToHomeTeams(supabase, {
      orgId,
      learningSpaceId,
      familyId: enrollment.billingFamilyId,
      tutorProfileId: enrollment.tutorProfileId,
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        update public.booking_occurrence_claims set active = false
         where org_id = ${orgId}::uuid and hold_id = ${context.holdId}::uuid and active
      `;
      const marked = await tx.tutoringEnrollment.updateMany({
        where: { orgId, id: enrollmentId, provisioningLeaseOwner: leaseOwner },
        data: {
          classroomId: learningSpaceId,
          provisioningStatus: 'provisioned',
          provisionedAt: new Date(),
          lastProvisioningError: null,
          provisioningLeaseOwner: null,
          provisioningLeaseExpiresAt: null,
        },
      });
      // TASK-039: the classroom-ready event commits with the provisioned state, so
      // subscribers (the family and tutor notification first) hear about every
      // ready classroom exactly once, and never about one that is not ready.
      if (marked.count === 1) {
        await tx.$queryRaw`
          select public.enqueue_event_outbox(
            ${orgId}::uuid,
            ${CLASSROOM_READY_EVENT_KIND},
            ${classroomReadyDedupeKey(enrollmentId)},
            ${JSON.stringify(ready)}::jsonb,
            'tutoring_enrollments',
            ${enrollmentId}::uuid,
            ${CLASSROOM_READY_EVENT_KIND}
          )
        `;
      }
    });
    return { status: 'ready', classroomId: learningSpaceId, channelId };
  }

  private async readContext(enrollment: EnrollmentRow): Promise<ProvisioningContext> {
    const hold = await this.prisma.bookingHold.findUniqueOrThrow({
      where: { id: enrollment.holdId },
    });
    const quote = hold.quote as unknown as {
      lessons: BookingIntervalVM[];
      skippedForClosure?: BookingIntervalVM[];
    };
    const firstLesson = quote.lessons[0];
    if (!firstLesson) throw new Error('The booking has no lessons to schedule');

    // The meeting chosen when the family booked. Snapshots from before booking kept it
    // fall back to the offering's retired column, then to today's classroom defaults.
    const policy = enrollment.policySnapshot as {
      meetingProvider?: string | null;
      meetingMode?: string | null;
    } | null;
    const [legacyOffering, classroomDefaults] = await Promise.all([
      policy?.meetingProvider
        ? null
        : this.prisma.tutoringClassOffering.findFirst({
            where: { orgId: enrollment.orgId, id: enrollment.offeringId },
            select: { meetingProvider: true, meetingMode: true },
          }),
      this.prisma.orgClassroomDefaults.findUnique({ where: { orgId: enrollment.orgId } }),
    ]);
    const meeting = policy?.meetingProvider
      ? policy
      : legacyOffering?.meetingProvider
        ? legacyOffering
        : classroomDefaults;
    const liveSession = classroomLiveSessionConfig(meeting ?? {});
    // How a new classroom looks (Settings → Classrooms).
    const appearance = classroomAppearanceOf(classroomDefaults);

    const [{ tutor, learner, guardians }, subjects] = await Promise.all([
      readClassroomPeople(this.prisma, enrollment),
      this.prisma.$queryRaw<Array<{ subject: string }>>`
        select subject from public.org_subject_catalog
         where org_id = ${enrollment.orgId}::uuid and id = ${enrollment.subjectId}::uuid
      `,
    ]);
    const subject = subjects[0]?.subject ?? 'Tutoring';
    return {
      orgId: enrollment.orgId,
      enrollmentId: enrollment.id,
      holdId: enrollment.holdId,
      title: `${subject} with ${tutor.displayName ?? 'your tutor'}`,
      subject,
      tutor,
      learner,
      guardians,
      liveSession,
      appearance,
      firstLesson,
      skippedForClosure: quote.skippedForClosure ?? [],
      weekday: hold.weekday,
      tutorLocalTime: hold.tutorLocalTime ?? '00:00',
      tutorTimezone: hold.tutorTimezone ?? 'UTC',
      recurrenceWeekday: hold.recurrenceWeekday,
      recurrenceLocalTime: hold.recurrenceLocalTime,
      recurrenceTimezone: hold.recurrenceTimezone,
    };
  }
}

async function upsertRows(
  supabase: SupabaseServiceClient,
  table: string,
  rows: Array<Record<string, unknown>>,
) {
  if (!rows.length) return;
  const { error } = await supabase
    .from(table)
    .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw new Error(`${table} could not be written: ${error.message}`);
}

async function readClassroomScheduleId(
  supabase: SupabaseServiceClient,
  orgId: string,
  learningSpaceId: string,
) {
  const { data, error } = await supabase
    .from('class_schedules')
    .select('id')
    .eq('org_id', orgId)
    .eq('source_learning_space_id', learningSpaceId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
    .limit(1)
    .returns<Array<{ id: string }>>();
  if (error) throw new Error(`Classroom schedule could not be read: ${error.message}`);
  return data?.[0]?.id ?? null;
}
