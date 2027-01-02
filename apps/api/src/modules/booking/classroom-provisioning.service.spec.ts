import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import type { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import {
  ClassroomProvisioningService,
  classroomOf,
  classroomScheduleOf,
  stableUuid,
} from './classroom-provisioning.service';

const mockUpserts: Array<{ table: string; rows: Array<Record<string, unknown>> }> = [];
let mockFailTable: string | null = null;

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({
    from(table: string) {
      const chain: Record<string, unknown> = {};
      chain.upsert = (rows: Array<Record<string, unknown>>) => {
        mockUpserts.push({ table, rows });
        return Promise.resolve({
          error: table === mockFailTable ? { message: 'write refused' } : null,
        });
      };
      for (const method of ['select', 'eq', 'is', 'order', 'limit'])
        chain[method] = () => chain;
      chain.returns = () => Promise.resolve({ data: [], error: null });
      return chain;
    },
  }),
}));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('stableUuid', () => {
  it('derives the same valid UUID for the same parts', () => {
    expect(stableUuid('enrollment-a', 'channel')).toMatch(UUID);
    expect(stableUuid('enrollment-a', 'channel')).toBe(
      stableUuid('enrollment-a', 'channel'),
    );
    expect(stableUuid('enrollment-a', 'channel')).not.toBe(
      stableUuid('enrollment-b', 'channel'),
    );
  });
});

describe('classroomScheduleOf', () => {
  const booking = {
    firstLesson: {
      startAt: '2027-01-05T22:30:00.000Z',
      endAt: '2027-01-05T23:30:00.000Z',
    },
    skippedForClosure: [
      { startAt: '2027-01-19T22:30:00.000Z', endAt: '2027-01-19T23:30:00.000Z' },
    ],
    weekday: 'TU',
    tutorLocalTime: '17:30',
    tutorTimezone: 'America/New_York',
  };

  it('preserves the legacy tutor-local recurrence when family fields are absent', () => {
    expect(classroomScheduleOf(booking, null)).toMatchObject({
      id: null,
      startAt: booking.firstLesson.startAt,
      endAt: booking.firstLesson.endAt,
      timezone: 'America/New_York',
      recurrence: {
        frequency: 'weekly',
        rawRrule: 'FREQ=WEEKLY;BYMINUTE=30;BYHOUR=17;BYDAY=TU;WKST=MO',
        byday: ['TU'],
        byhour: [17],
        byminute: [30],
        until: null,
        exceptions: [
          { occurrenceKey: '2027-01-19T22:30:00.000Z', reason: 'Academy closed' },
        ],
      },
    });
  });

  it('creates new classrooms from the family-owned recurrence', () => {
    expect(
      classroomScheduleOf(
        {
          ...booking,
          tutorLocalTime: '22:30',
          tutorTimezone: 'Europe/London',
          recurrenceWeekday: 'TU',
          recurrenceLocalTime: '17:30',
          recurrenceTimezone: 'America/New_York',
        },
        null,
      ),
    ).toMatchObject({
      timezone: 'America/New_York',
      recurrence: {
        timezone: 'America/New_York',
        rawRrule: 'FREQ=WEEKLY;BYMINUTE=30;BYHOUR=17;BYDAY=TU;WKST=MO',
        byday: ['TU'],
        byhour: [17],
        byminute: [30],
      },
    });
  });

  it('uses the family weekday when the tutor and family see different calendar days', () => {
    expect(
      classroomScheduleOf(
        {
          ...booking,
          firstLesson: {
            startAt: '2027-01-05T07:30:00.000Z',
            endAt: '2027-01-05T08:30:00.000Z',
          },
          weekday: 'MO',
          tutorLocalTime: '23:30',
          tutorTimezone: 'America/Los_Angeles',
          recurrenceWeekday: 'TU',
          recurrenceLocalTime: '02:30',
          recurrenceTimezone: 'America/New_York',
        },
        null,
      ),
    ).toMatchObject({
      timezone: 'America/New_York',
      recurrence: {
        rawRrule: 'FREQ=WEEKLY;BYMINUTE=30;BYHOUR=2;BYDAY=TU;WKST=MO',
        byday: ['TU'],
        byhour: [2],
        byminute: [30],
      },
    });
  });

  it('reuses an existing schedule id so a retry updates instead of duplicating', () => {
    expect(classroomScheduleOf(booking, 'schedule-a').id).toBe('schedule-a');
  });
});

describe('ClassroomProvisioningService', () => {
  const enrollment = {
    id: 'enrollment-a',
    orgId: 'org-a',
    holdId: 'hold-a',
    tutorProfileId: 'tutor-a',
    learnerProfileId: 'learner-a',
    subjectId: 'subject-a',
    offeringId: 'offering-a',
    billingFamilyId: 'family-a',
    payingGuardianAccountId: 'guardian-account-a',
    policySnapshot: { meetingProvider: 'zoom', meetingMode: 'video' },
    classroomId: null as string | null,
    provisioningStatus: 'pending',
  };
  // The second guardian sorts first by id, but the paying guardian must lead.
  const people = [
    {
      profileId: 'tutor-a',
      accountId: 'tutor-account',
      role: 'educator',
      displayName: 'Ms Tutor',
    },
    {
      profileId: 'learner-a',
      accountId: 'child-account',
      role: 'child',
      displayName: 'Sam',
    },
    {
      profileId: 'guardian-b',
      accountId: 'guardian-account-b',
      role: 'guardian',
      displayName: 'Alex',
    },
    {
      profileId: 'guardian-z',
      accountId: 'guardian-account-a',
      role: 'guardian',
      displayName: 'Pat',
    },
  ];

  function setup(
    overrides: Partial<typeof enrollment> = {},
    claims = [{ orgId: 'org-a', enrollmentId: 'enrollment-a', attempts: 0 }],
  ) {
    mockUpserts.length = 0;
    mockFailTable = null;
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([{ enqueue_event_outbox: 'outbox-a' }]),
      tutoringEnrollment: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const current = { ...enrollment, ...overrides };
    const prisma = {
      tutoringEnrollment: {
        findFirst: jest.fn().mockResolvedValue(current),
        findFirstOrThrow: jest
          .fn()
          .mockResolvedValue({ provisioningAttempts: 1, lastProvisioningError: null }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      tutoringClassOffering: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ meetingProvider: 'daily', meetingMode: 'audio' }),
      },
      orgClassroomDefaults: {
        findUnique: jest.fn().mockResolvedValue({
          meetingProvider: 'daily',
          meetingMode: 'video',
          themeKey: 'violet',
          iconKey: 'calculator',
        }),
      },
      bookingHold: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          weekday: 'TU',
          tutorLocalTime: '17:00',
          tutorTimezone: 'UTC',
          quote: {
            lessons: [
              { startAt: '2027-01-05T17:00:00.000Z', endAt: '2027-01-05T18:00:00.000Z' },
            ],
            skippedForClosure: [],
          },
        }),
      },
      $queryRaw: jest.fn((query: TemplateStringsArray) => {
        const sql = query.join('');
        if (sql.includes('claim_classroom_provisioning')) return Promise.resolve(claims);
        if (sql.includes('from public.profiles')) return Promise.resolve(people);
        return Promise.resolve([{ subject: 'Algebra' }]);
      }),
      $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
    };
    const schedules = {
      replaceSchedulesForLearningSpaceAs: jest
        .fn()
        .mockResolvedValue({ scheduleIds: ['s'] }),
    };
    const service = new ClassroomProvisioningService(
      prisma as unknown as PrismaService,
      schedules as unknown as SchedulesService,
    );
    return { service, prisma, schedules, tx };
  }

  it('claims the enrollment, builds the classroom with its meeting and every linked guardian, then hands over the time', async () => {
    const { service, schedules, tx, prisma } = setup();
    const learningSpaceId = stableUuid('enrollment-a', 'learning-space');

    await expect(
      service.provisionNow('org-a', 'enrollment-a', 'family-confirmation'),
    ).resolves.toEqual({
      status: 'ready',
      classroomId: learningSpaceId,
      channelId: stableUuid('enrollment-a', 'channel'),
    });

    const claimCall = prisma.$queryRaw.mock.calls[0]!;
    expect(claimCall[0].join('')).toContain('claim_classroom_provisioning');
    expect(claimCall.slice(1)).toEqual([
      1,
      'family-confirmation',
      300,
      'org-a',
      'enrollment-a',
    ]);

    expect(mockUpserts.map(({ table }) => table)).toEqual([
      'learning_spaces',
      'channels',
      'learning_space_channels',
      'learning_space_participants',
      'channel_members',
      'channel_capabilities',
      'messages',
      'message_text',
    ]);
    // The classroom opens with one welcome message from the tutor, under a stable id.
    expect(mockUpserts[6]!.rows[0]).toMatchObject({
      channel_id: stableUuid('enrollment-a', 'channel'),
      sender_profile_id: 'tutor-a',
      type: 'text',
    });
    expect(mockUpserts[7]!.rows[0]).toMatchObject({
      message_id: mockUpserts[6]!.rows[0]!.id,
      payload: { text: expect.stringContaining('Welcome to') },
    });
    expect(mockUpserts[0]!.rows[0]).toMatchObject({
      id: learningSpaceId,
      kind: 'one_on_one',
      title: 'Algebra with Ms Tutor',
      // Colour and icon come from Settings → Classrooms.
      icon_key: 'calculator',
    });
    expect(mockUpserts[1]!.rows[0]).toMatchObject({
      icon_key: 'calculator',
      ui_theme_key: 'violet',
      ui_defaults: expect.objectContaining({ themeKey: 'violet' }),
    });
    expect(mockUpserts[1]!.rows[0]!.live_session_config).toEqual({
      enabled: true,
      provider: 'zoom',
      mode: 'video',
      joinUrl: null,
    });
    expect(mockUpserts[3]!.rows.map((row) => row.profile_id)).toEqual([
      'tutor-a',
      'learner-a',
      'guardian-z',
      'guardian-b',
    ]);
    const [dto, actor, options] =
      schedules.replaceSchedulesForLearningSpaceAs.mock.calls[0]!;
    expect(dto.participants.map((p: { kind: string }) => p.kind)).toEqual([
      'educator',
      'child',
      'guardian',
      'guardian',
    ]);
    expect(actor).toBe('guardian-z');
    expect(dto.themeKey).toBe('violet');
    // The schedule takes over the hold's time and is announced through the outbox.
    expect(options).toEqual({ ignoreHoldIds: ['hold-a'], publishActivity: false });
    expect(tx.$executeRaw.mock.calls[0]![0].join('')).toContain('set active = false');
    expect(tx.tutoringEnrollment.updateMany).toHaveBeenCalledWith({
      where: {
        orgId: 'org-a',
        id: 'enrollment-a',
        provisioningLeaseOwner: 'family-confirmation',
      },
      data: expect.objectContaining({
        classroomId: learningSpaceId,
        provisioningStatus: 'provisioned',
        provisioningLeaseOwner: null,
      }),
    });

    // TASK-039: the classroom-ready event commits in the same transaction.
    const [outboxSql, ...outboxArgs] = tx.$queryRaw.mock.calls[0]!;
    expect(outboxSql.join('')).toContain('public.enqueue_event_outbox');
    expect(outboxArgs[0]).toBe('org-a');
    expect(outboxArgs[1]).toBe('classroom_ready');
    expect(outboxArgs[2]).toBe('classroom_ready:enrollment-a');
    expect(JSON.parse(outboxArgs[3])).toMatchObject({
      version: 1,
      enrollmentId: 'enrollment-a',
      learningSpaceId,
      scheduleId: 's',
      startAt: '2027-01-05T17:00:00.000Z',
      timezone: 'UTC',
      actorProfileId: 'guardian-z',
    });
    expect(
      JSON.parse(outboxArgs[3]).members.map(
        (member: { profileId: string }) => member.profileId,
      ),
    ).toEqual(['tutor-a', 'learner-a', 'guardian-z', 'guardian-b']);
  });

  it('announces nothing when its lease was lost before the classroom was marked ready', async () => {
    const { service, tx } = setup();
    tx.tutoringEnrollment.updateMany.mockResolvedValue({ count: 0 });
    await service.provisionNow('org-a', 'enrollment-a', 'family-confirmation');
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('falls back to the offering for the meeting when the snapshot predates it', async () => {
    const { service } = setup({ policySnapshot: {} as never });
    await service.provisionNow('org-a', 'enrollment-a', 'worker');
    expect(mockUpserts[1]!.rows[0]!.live_session_config).toMatchObject({
      provider: 'daily',
      mode: 'audio',
    });
  });

  it('uses the academy default when neither the snapshot nor the offering names a provider', async () => {
    const { service, prisma } = setup({ policySnapshot: {} as never });
    prisma.tutoringClassOffering.findFirst.mockResolvedValue({
      meetingProvider: null,
      meetingMode: 'video',
    });
    await service.provisionNow('org-a', 'enrollment-a', 'worker');
    expect(mockUpserts[1]!.rows[0]!.live_session_config).toMatchObject({
      provider: 'daily',
      mode: 'video',
    });
  });

  it('reports the current state without building when another worker holds the lease', async () => {
    const { service, schedules } = setup({}, []);
    await expect(
      service.provisionNow('org-a', 'enrollment-a', 'family-confirmation'),
    ).resolves.toEqual({ status: 'setting_up', classroomId: null });
    expect(schedules.replaceSchedulesForLearningSpaceAs).not.toHaveBeenCalled();
    expect(mockUpserts).toEqual([]);
  });

  it('records a failure, keeps the claims, releases the lease and backs off', async () => {
    const { service, prisma, schedules, tx } = setup({}, [
      { orgId: 'org-a', enrollmentId: 'enrollment-a', attempts: 2 },
    ]);
    mockFailTable = 'channels';
    const before = Date.now();
    await expect(
      service.provisionNow('org-a', 'enrollment-a', 'family-confirmation'),
    ).resolves.toEqual({ status: 'setting_up', classroomId: null });
    expect(schedules.replaceSchedulesForLearningSpaceAs).not.toHaveBeenCalled();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    const [{ where, data }] = prisma.tutoringEnrollment.updateMany.mock.calls[0]!;
    expect(where).toEqual({
      orgId: 'org-a',
      id: 'enrollment-a',
      provisioningStatus: 'pending',
      provisioningLeaseOwner: 'family-confirmation',
    });
    expect(data).toMatchObject({
      provisioningAttempts: 3,
      lastProvisioningError: 'channels could not be written: write refused',
      provisioningLeaseOwner: null,
      provisioningLeaseExpiresAt: null,
    });
    // Third failure waits four minutes.
    expect(data.provisioningNextAttemptAt.getTime() - before).toBeGreaterThanOrEqual(
      4 * 60_000 - 50,
    );
  });

  it('dispatches every claimed enrollment and counts the outcomes', async () => {
    const { service } = setup({}, [
      { orgId: 'org-a', enrollmentId: 'enrollment-a', attempts: 0 },
      { orgId: 'org-a', enrollmentId: 'enrollment-a', attempts: 0 },
    ]);
    await expect(service.dispatchDue({ limit: 5 })).resolves.toEqual({
      claimed: 2,
      succeeded: 2,
      failed: 0,
    });
  });
});

describe('classroomOf', () => {
  it('reads the classroom state without side effects', () => {
    expect(
      classroomOf({ provisioningStatus: 'provisioned', classroomId: 'space-a' }),
    ).toEqual({
      status: 'ready',
      classroomId: 'space-a',
    });
    expect(classroomOf({ provisioningStatus: 'pending', classroomId: null })).toEqual({
      status: 'setting_up',
      classroomId: null,
    });
  });
});
