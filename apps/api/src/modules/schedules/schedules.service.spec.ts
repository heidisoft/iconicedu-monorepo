import {
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
} from '@nestjs/common';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: jest.fn(async () => null),
}));

// Stands in for the org permission check with a roles-only one that reads the next
// mocked service client, so each test's `user_roles` mock is consumed where the old
// inline role check read it. org-access.spec.ts covers the real resolution.
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  requireOrgPermission: jest.fn(async () => {
    const { createSupabaseServiceClient: client } = jest.requireMock(
      '@iconicedu/api/lib/supabase/service',
    );
    const { data } = await client().from('user_roles').select('role_key').returns();
    const roles = (data ?? []) as Array<{ role_key: string }>;
    if (!roles.some(({ role_key }) => ['owner', 'admin', 'staff'].includes(role_key))) {
      const { ForbiddenException: Forbidden } = jest.requireActual('@nestjs/common');
      throw new Forbidden('Change schedules permission required');
    }
    return { accountId: 'account-1' };
  }),
}));

describe('SchedulesService authorization', () => {
  const createSupabaseServiceClientMock = jest.mocked(createSupabaseServiceClient);
  const createSupabaseSessionClientMock = jest.mocked(createSupabaseSessionClient);
  const publishActivityEventMock = jest.mocked(publishActivityEvent);

  function makeSingleResult<T>(result: T) {
    const chain = {
      from: jest.fn(() => chain),
      select: jest.fn(() => chain),
      eq: jest.fn(() => chain),
      is: jest.fn(() => chain),
      order: jest.fn(() => chain),
      limit: jest.fn(() => chain),
      maybeSingle: jest.fn(async () => ({ data: result, error: null })),
      returns: jest.fn(async () => ({ data: result, error: null })),
    };
    return chain;
  }

  async function requireOrgActorWithRoles(roleKeys: string[]) {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(
        makeSingleResult(roleKeys.map((role_key) => ({ role_key }))) as never,
      );

    const service = new SchedulesService();
    return (
      service as unknown as {
        requireOrgActor(
          accessToken: string,
          orgId: string,
        ): Promise<{ accountId: string; profileId: string | null }>;
      }
    ).requireOrgActor('token-1', 'org-1');
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('getLearningSpaceEditContext', () => {
    function makeEditContextClient(input: {
      participants: Array<{ profile_id: string }>;
      schedules: Array<Record<string, unknown>>;
      recurrences?: Array<Record<string, unknown>>;
      exceptions?: Array<Record<string, unknown>>;
      overrides?: Array<Record<string, unknown>>;
      channel: Record<string, unknown> | null;
      errors?: Record<string, string>;
    }) {
      const resultFor = (table: string) => {
        const errorMessage = input.errors?.[table];
        if (errorMessage) {
          return { data: null, error: { message: errorMessage } };
        }
        switch (table) {
          case 'learning_space_participants':
            return { data: input.participants, error: null };
          case 'class_schedules':
            return { data: input.schedules, error: null };
          case 'channels':
            return { data: input.channel, error: null };
          case 'class_schedule_recurrence':
            return { data: input.recurrences ?? [], error: null };
          case 'class_schedule_recurrence_exceptions':
            return { data: input.exceptions ?? [], error: null };
          case 'class_schedule_recurrence_overrides':
            return { data: input.overrides ?? [], error: null };
          default:
            return { data: null, error: null };
        }
      };

      return {
        from: jest.fn((table: string) => {
          const chain: Record<string, unknown> = {
            select: jest.fn(() => chain),
            eq: jest.fn(() => chain),
            in: jest.fn(() => chain),
            is: jest.fn(() => chain),
            returns: jest.fn(async () => resultFor(table)),
            maybeSingle: jest.fn(async () => resultFor(table)),
            then: (resolve: (value: unknown) => void) => resolve(resultFor(table)),
          };
          return chain;
        }),
      };
    }

    function mockActor(roleKey = 'staff') {
      createSupabaseSessionClientMock.mockReturnValue({
        auth: {
          getUser: jest.fn(async () => ({
            data: { user: { id: 'auth-user-1' } },
            error: null,
          })),
        },
      } as never);
      createSupabaseServiceClientMock
        .mockReturnValueOnce(
          makeSingleResult({
            id: 'account-1',
            active_profile_id: 'profile-staff',
          }) as never,
        )
        .mockReturnValueOnce(makeSingleResult([{ role_key: roleKey }]) as never);
    }

    const editContextInput = {
      orgId: 'org-1',
      learningSpaceId: 'space-1',
      channelId: 'channel-1',
    };

    it('returns a mapped context with correctly scoped recurrence/exception/override reads', async () => {
      mockActor();
      const client = makeEditContextClient({
        participants: [{ profile_id: 'profile-1' }, { profile_id: 'profile-2' }],
        schedules: [
          {
            id: 'schedule-1',
            title: 'Algebra I',
            start_at: '2026-03-14T14:00:00.000Z',
            end_at: '2026-03-14T15:00:00.000Z',
            timezone: 'America/New_York',
          },
        ],
        recurrences: [
          {
            id: 'recurrence-1',
            schedule_id: 'schedule-1',
            frequency: 'weekly',
            interval: 1,
            count: null,
            until: null,
            timezone: 'America/New_York',
            bysecond: null,
            byminute: [0],
            byhour: [14],
            byday: ['SA'],
            bymonthday: null,
            byyearday: null,
            byweekno: null,
            bymonth: null,
            bysetpos: null,
            wkst: 'MO',
          },
        ],
        exceptions: [
          {
            recurrence_id: 'recurrence-1',
            occurrence_key: '2026-03-21T14:00:00.000Z',
            reason: 'Holiday',
          },
        ],
        overrides: [
          {
            recurrence_id: 'recurrence-1',
            occurrence_key: '2026-03-28T14:00:00.000Z',
            patch: { startAt: '2026-03-28T15:00:00.000Z' },
          },
        ],
        channel: {
          topic: 'Algebra I',
          description: 'Weekly algebra',
          icon_key: 'book-open',
          ui_theme_key: 'teal',
          ui_defaults: { messageUiThemeKey: 'feed' },
          live_session_config: { enabled: true },
        },
      });
      createSupabaseServiceClientMock.mockReturnValueOnce(client as never);

      const service = new SchedulesService();
      const result = await service.getLearningSpaceEditContext('token-1', {
        orgId: 'org-1',
        learningSpaceId: 'space-1',
        channelId: 'channel-1',
      });

      expect(result).toEqual({
        participantProfileIds: ['profile-1', 'profile-2'],
        schedules: [
          {
            id: 'schedule-1',
            title: 'Algebra I',
            startAt: '2026-03-14T14:00:00.000Z',
            endAt: '2026-03-14T15:00:00.000Z',
            timezone: 'America/New_York',
          },
        ],
        recurrences: [
          {
            id: 'recurrence-1',
            scheduleId: 'schedule-1',
            frequency: 'weekly',
            interval: 1,
            count: null,
            until: null,
            timezone: 'America/New_York',
            bySecond: null,
            byMinute: [0],
            byHour: [14],
            byDay: ['SA'],
            byMonthDay: null,
            byYearDay: null,
            byWeekNo: null,
            byMonth: null,
            bySetPos: null,
            wkst: 'MO',
          },
        ],
        exceptions: [
          {
            recurrenceId: 'recurrence-1',
            occurrenceKey: '2026-03-21T14:00:00.000Z',
            reason: 'Holiday',
          },
        ],
        overrides: [
          {
            recurrenceId: 'recurrence-1',
            occurrenceKey: '2026-03-28T14:00:00.000Z',
            patch: { startAt: '2026-03-28T15:00:00.000Z' },
          },
        ],
        channel: {
          topic: 'Algebra I',
          description: 'Weekly algebra',
          iconKey: 'book-open',
          themeKey: 'teal',
          uiDefaults: { messageUiThemeKey: 'feed' },
          liveSessionConfig: { enabled: true },
        },
      });

      // Recurrence/exception/override reads must be scoped to this learning
      // space's own schedules — not every schedule in the org.
      const recurrenceCall = client.from.mock.results.find(
        (_, index) => client.from.mock.calls[index][0] === 'class_schedule_recurrence',
      );
      expect(recurrenceCall).toBeDefined();
      const recurrenceChain = recurrenceCall!.value as { in: jest.Mock };
      expect(recurrenceChain.in).toHaveBeenCalledWith('schedule_id', ['schedule-1']);

      const exceptionsCallIndex = client.from.mock.calls.findIndex(
        (call) => call[0] === 'class_schedule_recurrence_exceptions',
      );
      const exceptionsChain = client.from.mock.results[exceptionsCallIndex].value as {
        in: jest.Mock;
      };
      expect(exceptionsChain.in).toHaveBeenCalledWith('recurrence_id', ['recurrence-1']);
    });

    it('short-circuits recurrence/exception/override reads when the space has no schedules', async () => {
      mockActor();
      const client = makeEditContextClient({
        participants: [],
        schedules: [],
        channel: null,
      });
      createSupabaseServiceClientMock.mockReturnValueOnce(client as never);

      const service = new SchedulesService();
      const result = await service.getLearningSpaceEditContext('token-1', {
        orgId: 'org-1',
        learningSpaceId: 'space-1',
        channelId: 'channel-1',
      });

      expect(result.schedules).toEqual([]);
      expect(result.recurrences).toEqual([]);
      expect(result.exceptions).toEqual([]);
      expect(result.overrides).toEqual([]);
      expect(result.channel).toBeNull();
      expect(
        client.from.mock.calls.some((call) => call[0] === 'class_schedule_recurrence'),
      ).toBe(false);
    });

    it.each(['tutor', 'guardian', 'student'])(
      'rejects %s before reading any learning-space data',
      async (roleKey) => {
        mockActor(roleKey);

        const service = new SchedulesService();
        await expect(
          service.getLearningSpaceEditContext('token-1', editContextInput),
        ).rejects.toThrow(ForbiddenException);
        // Only the two auth lookups (accounts, user_roles) ran — no data
        // client was ever created for the learning-space reads.
        expect(createSupabaseServiceClientMock).toHaveBeenCalledTimes(2);
      },
    );

    it('scopes participant, schedule, and channel reads to the org, space, and channel', async () => {
      mockActor();
      const client = makeEditContextClient({
        participants: [],
        schedules: [],
        channel: null,
      });
      createSupabaseServiceClientMock.mockReturnValueOnce(client as never);

      await new SchedulesService().getLearningSpaceEditContext(
        'token-1',
        editContextInput,
      );

      const chainFor = (table: string) => {
        const index = client.from.mock.calls.findIndex((call) => call[0] === table);
        return client.from.mock.results[index].value as { eq: jest.Mock; is: jest.Mock };
      };
      const participants = chainFor('learning_space_participants');
      expect(participants.eq).toHaveBeenCalledWith('org_id', 'org-1');
      expect(participants.eq).toHaveBeenCalledWith('learning_space_id', 'space-1');
      expect(participants.is).toHaveBeenCalledWith('deleted_at', null);

      const schedules = chainFor('class_schedules');
      expect(schedules.eq).toHaveBeenCalledWith('org_id', 'org-1');
      expect(schedules.eq).toHaveBeenCalledWith('source_learning_space_id', 'space-1');
      expect(schedules.is).toHaveBeenCalledWith('deleted_at', null);

      const channel = chainFor('channels');
      expect(channel.eq).toHaveBeenCalledWith('org_id', 'org-1');
      expect(channel.eq).toHaveBeenCalledWith('id', 'channel-1');
    });

    it('skips exception/override reads when schedules have no recurrence rows', async () => {
      mockActor();
      const client = makeEditContextClient({
        participants: [],
        schedules: [
          {
            id: 'schedule-1',
            title: 'One-off',
            start_at: '2026-03-14T14:00:00.000Z',
            end_at: '2026-03-14T15:00:00.000Z',
            timezone: null,
          },
        ],
        recurrences: [],
        channel: null,
      });
      createSupabaseServiceClientMock.mockReturnValueOnce(client as never);

      const result = await new SchedulesService().getLearningSpaceEditContext(
        'token-1',
        editContextInput,
      );

      expect(result.schedules).toHaveLength(1);
      expect(result.recurrences).toEqual([]);
      const tables = client.from.mock.calls.map((call) => call[0]);
      expect(tables).toContain('class_schedule_recurrence');
      expect(tables).not.toContain('class_schedule_recurrence_exceptions');
      expect(tables).not.toContain('class_schedule_recurrence_overrides');
    });

    it.each([
      'learning_space_participants',
      'class_schedules',
      'channels',
      'class_schedule_recurrence',
      'class_schedule_recurrence_exceptions',
      'class_schedule_recurrence_overrides',
    ])(
      'surfaces a %s read failure instead of returning a partial snapshot',
      async (table) => {
        mockActor();
        const client = makeEditContextClient({
          participants: [],
          schedules: [
            {
              id: 'schedule-1',
              title: 'Weekly',
              start_at: '2026-03-14T14:00:00.000Z',
              end_at: '2026-03-14T15:00:00.000Z',
              timezone: null,
            },
          ],
          recurrences: [
            { id: 'recurrence-1', schedule_id: 'schedule-1', frequency: 'weekly' },
          ],
          channel: null,
          errors: { [table]: `${table} unavailable` },
        });
        createSupabaseServiceClientMock.mockReturnValueOnce(client as never);

        const promise = new SchedulesService().getLearningSpaceEditContext(
          'token-1',
          editContextInput,
        );
        await expect(promise).rejects.toThrow(InternalServerErrorException);
        await expect(promise).rejects.toThrow(`${table} unavailable`);
      },
    );
  });

  it.each(['owner', 'admin', 'staff'])(
    'allows %s to manage learning-space schedules',
    async (roleKey) => {
      await expect(requireOrgActorWithRoles([roleKey])).resolves.toEqual({
        accountId: 'account-1',
        profileId: 'profile-staff',
      });
    },
  );

  it('rejects non-manager org members', async () => {
    await expect(requireOrgActorWithRoles(['guardian'])).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('asks for the change-schedules permission, not just an admin role', async () => {
    await requireOrgActorWithRoles(['staff']);
    expect(requireOrgPermission).toHaveBeenCalledWith(
      'auth-user-1',
      'org-1',
      'classrooms.schedule',
    );
  });

  it('lets the classroom edit form load with view permission alone', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({ id: 'account-1', active_profile_id: 'profile-1' }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never);
    const service = new SchedulesService();
    await (
      service as unknown as {
        requireOrgActor(
          token: string,
          orgId: string,
          permission: string,
        ): Promise<unknown>;
      }
    ).requireOrgActor('token-1', 'org-1', 'classrooms.view');
    expect(requireOrgPermission).toHaveBeenLastCalledWith(
      'auth-user-1',
      'org-1',
      'classrooms.view',
    );
  });

  it('refuses staff whose role does not include changing schedules', async () => {
    jest
      .mocked(requireOrgPermission)
      .mockRejectedValueOnce(
        new ForbiddenException('Change schedules permission required'),
      );
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);
    createSupabaseServiceClientMock.mockReturnValueOnce(
      makeSingleResult({ id: 'account-1', active_profile_id: 'profile-staff' }) as never,
    );
    const service = new SchedulesService();
    await expect(
      service.getSessionEditContext('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
      }),
    ).rejects.toThrow('Change schedules permission required');
  });

  it('falls back to the account profile when active_profile_id is missing', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({ id: 'account-1', active_profile_id: null }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(makeSingleResult({ id: 'profile-fallback' }) as never);

    const service = new SchedulesService();
    const actor = await (
      service as unknown as {
        requireOrgActor(
          accessToken: string,
          orgId: string,
        ): Promise<{ accountId: string; profileId: string | null }>;
      }
    ).requireOrgActor('token-1', 'org-1');

    expect(actor).toEqual({
      accountId: 'account-1',
      profileId: 'profile-fallback',
    });
  });

  it('reschedules recurring sessions by deleting cancellations and upserting overrides', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const operations: Array<{ table: string; action: string; payload?: unknown }> = [];
    const mainClient = {
      from: jest.fn((table: string) => {
        const query = {
          select: jest.fn(() => query),
          eq: jest.fn(() => query),
          is: jest.fn(() => query),
          order: jest.fn(() => query),
          in: jest.fn(() => query),
          delete: jest.fn(() => {
            operations.push({ table, action: 'delete' });
            return query;
          }),
          insert: jest.fn((payload: unknown) => {
            operations.push({ table, action: 'insert', payload });
            return Promise.resolve({ data: null, error: null });
          }),
          update: jest.fn((payload: unknown) => {
            operations.push({ table, action: 'update', payload });
            return query;
          }),
          maybeSingle: jest.fn(async () => {
            if (table === 'class_schedules') {
              return {
                data: {
                  id: 'schedule-1',
                  title: 'Algebra I',
                  start_at: '2026-03-21T14:00:00.000Z',
                  end_at: '2026-03-21T15:00:00.000Z',
                  timezone: 'America/New_York',
                  source_learning_space_id: 'space-1',
                  source_channel_id: 'channel-1',
                  participants: [],
                },
                error: null,
              };
            }
            if (table === 'class_schedule_recurrence') {
              return { data: { id: 'recurrence-1' }, error: null };
            }
            return { data: null, error: null };
          }),
          returns: jest.fn(async () => {
            if (table === 'class_schedule_recurrence_overrides') {
              return { data: [], error: null };
            }
            return { data: [], error: null };
          }),
        };
        return query;
      }),
    };
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService();
    await expect(
      service.rescheduleScheduleSession('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: '2026-03-21T14:00:00.000Z',
        startAt: '2026-03-22T15:30:00.000Z',
        endAt: '2026-03-22T16:45:00.000Z',
        timezone: 'America/New_York',
        reason: 'Family requested a change',
        suppressNotifications: true,
      }),
    ).resolves.toEqual({ success: true, mode: 'recurring' });

    expect(operations).toEqual([
      { table: 'class_schedule_recurrence_exceptions', action: 'delete' },
      {
        table: 'class_schedule_recurrence_overrides',
        action: 'insert',
        payload: expect.objectContaining({
          org_id: 'org-1',
          recurrence_id: 'recurrence-1',
          occurrence_key: '2026-03-21T14:00:00.000Z',
          patch: {
            startAt: '2026-03-22T15:30:00.000Z',
            endAt: '2026-03-22T16:45:00.000Z',
            reason: 'Family requested a change',
          },
          suppress_notifications: true,
          created_by: 'profile-staff',
          updated_by: 'profile-staff',
        }),
      },
    ]);
  });

  it('publishes a reschedule activity and reconciles reminders for one-off sessions', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const reconcileNextReminderJobForSchedule = jest.fn(async () => ({
      action: 'inserted',
    }));
    const mainClient = {
      from: jest.fn((table: string) => {
        const query = {
          select: jest.fn(() => query),
          eq: jest.fn(() => query),
          is: jest.fn(() => query),
          update: jest.fn(() => query),
          maybeSingle: jest.fn(async () => {
            if (table === 'class_schedules') {
              return {
                data: {
                  id: 'schedule-1',
                  title: 'Algebra I',
                  start_at: '2030-03-06T10:00:00.000Z',
                  end_at: '2030-03-06T11:00:00.000Z',
                  timezone: 'America/New_York',
                  source_learning_space_id: 'space-1',
                  source_channel_id: 'channel-1',
                  participants: [
                    {
                      profile_id: 'student-1',
                      role: 'child',
                      display_name: 'Priya',
                      avatar_url: null,
                      theme_key: null,
                    },
                  ],
                },
                error: null,
              };
            }
            if (table === 'class_schedule_recurrence') {
              return { data: null, error: null };
            }
            return { data: null, error: null };
          }),
        };
        return query;
      }),
    };
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService({
      reconcileNextReminderJobForSchedule,
    } as never);

    await expect(
      service.rescheduleScheduleSession('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: null,
        startAt: '2030-03-06T10:05:00.000Z',
        endAt: '2030-03-06T11:05:00.000Z',
        timezone: 'America/New_York',
        reason: 'Traffic delay',
        suppressNotifications: true,
      }),
    ).resolves.toEqual({ success: true, mode: 'single' });

    expect(publishActivityEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'class.session.rescheduled',
        actorProfileId: 'profile-staff',
        scope: { kind: 'learning_space', learningSpaceId: 'space-1' },
        audienceRules: [{ kind: 'all_in_scope' }],
        dedupeKey: 'class.session.rescheduled:org-1:schedule-1:2030-03-06T10:00:00.000Z',
        refreshOnDedupe: true,
        payload: expect.objectContaining({
          title: 'Algebra I',
          channelId: 'channel-1',
          learningSpaceId: 'space-1',
          rescheduledFromStartAt: '2030-03-06T10:00:00.000Z',
          rescheduledFromEndAt: '2030-03-06T11:00:00.000Z',
          rescheduledToStartAt: '2030-03-06T10:05:00.000Z',
          rescheduledToEndAt: '2030-03-06T11:05:00.000Z',
          rescheduledReason: 'Traffic delay',
          timezone: 'America/New_York',
          suppressNotifications: true,
          members: [
            {
              profileId: 'student-1',
              role: 'child',
              displayName: 'Priya',
              avatarUrl: null,
              themeKey: null,
            },
          ],
        }),
      }),
    );
    expect(reconcileNextReminderJobForSchedule).toHaveBeenCalledWith({
      orgId: 'org-1',
      scheduleId: 'schedule-1',
    });
  });

  it('uses the recurring override dedupe key for immediate reschedule activity', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const reconcileNextReminderJobForSchedule = jest.fn(async () => ({
      action: 'inserted',
    }));
    const mainClient = {
      from: jest.fn((table: string) => {
        const query = {
          select: jest.fn(() => query),
          eq: jest.fn(() => query),
          is: jest.fn(() => query),
          delete: jest.fn(() => query),
          order: jest.fn(() => query),
          insert: jest.fn(() => Promise.resolve({ data: null, error: null })),
          update: jest.fn(() => query),
          maybeSingle: jest.fn(async () => {
            if (table === 'class_schedules') {
              return {
                data: {
                  id: 'schedule-1',
                  title: 'Algebra I',
                  start_at: '2030-03-06T10:00:00.000Z',
                  end_at: '2030-03-06T11:00:00.000Z',
                  timezone: 'America/New_York',
                  source_learning_space_id: 'space-1',
                  source_channel_id: 'channel-1',
                  participants: [],
                },
                error: null,
              };
            }
            if (table === 'class_schedule_recurrence') {
              return { data: { id: 'recurrence-1' }, error: null };
            }
            return { data: null, error: null };
          }),
          returns: jest.fn(async () => {
            if (table === 'class_schedule_recurrence_overrides') {
              return {
                data: [
                  {
                    id: 'override-1',
                    patch: {
                      startAt: '2030-03-13T10:30:00.000Z',
                      endAt: '2030-03-13T11:30:00.000Z',
                    },
                    updated_at: '2030-03-01T00:00:00.000Z',
                    created_at: '2030-03-01T00:00:00.000Z',
                  },
                ],
                error: null,
              };
            }
            return { data: [], error: null };
          }),
        };
        return query;
      }),
    };
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService({
      reconcileNextReminderJobForSchedule,
    } as never);

    await expect(
      service.rescheduleScheduleSession('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: '2030-03-13T10:00:00.000Z',
        startAt: '2030-03-13T11:00:00.000Z',
        endAt: '2030-03-13T12:00:00.000Z',
        timezone: 'America/New_York',
        reason: null,
        suppressNotifications: false,
      }),
    ).resolves.toEqual({ success: true, mode: 'recurring' });

    expect(publishActivityEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'class.session.rescheduled',
        dedupeKey: 'class.session.rescheduled:org-1:override-1',
        refreshOnDedupe: true,
        payload: expect.objectContaining({
          rescheduledFromStartAt: '2030-03-13T10:30:00.000Z',
          rescheduledFromEndAt: '2030-03-13T11:30:00.000Z',
          rescheduledToStartAt: '2030-03-13T11:00:00.000Z',
          rescheduledToEndAt: '2030-03-13T12:00:00.000Z',
          suppressNotifications: false,
        }),
      }),
    );
    expect(reconcileNextReminderJobForSchedule).toHaveBeenCalledWith({
      orgId: 'org-1',
      scheduleId: 'schedule-1',
    });
  });

  it('updates one recurring override and deletes duplicate overrides for the same occurrence', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const operations: Array<{ table: string; action: string; payload?: unknown }> = [];
    const mainClient = {
      from: jest.fn((table: string) => {
        const query = {
          select: jest.fn(() => query),
          eq: jest.fn(() => query),
          is: jest.fn(() => query),
          in: jest.fn(() => query),
          order: jest.fn(() => query),
          delete: jest.fn(() => {
            operations.push({ table, action: 'delete' });
            return query;
          }),
          insert: jest.fn((payload: unknown) => {
            operations.push({ table, action: 'insert', payload });
            return Promise.resolve({ data: null, error: null });
          }),
          update: jest.fn((payload: unknown) => {
            operations.push({ table, action: 'update', payload });
            return query;
          }),
          maybeSingle: jest.fn(async () => {
            if (table === 'class_schedules') {
              return {
                data: {
                  id: 'schedule-1',
                  title: 'Algebra I',
                  start_at: '2030-03-06T10:00:00.000Z',
                  end_at: '2030-03-06T11:00:00.000Z',
                  timezone: 'America/New_York',
                  source_learning_space_id: 'space-1',
                  source_channel_id: 'channel-1',
                  participants: [],
                },
                error: null,
              };
            }
            if (table === 'class_schedule_recurrence') {
              return { data: { id: 'recurrence-1' }, error: null };
            }
            return { data: null, error: null };
          }),
          returns: jest.fn(async () => {
            if (table === 'class_schedule_recurrence_overrides') {
              return {
                data: [
                  {
                    id: 'override-keep',
                    patch: {
                      startAt: '2030-03-13T10:30:00.000Z',
                      endAt: '2030-03-13T11:30:00.000Z',
                    },
                    updated_at: '2030-03-02T00:00:00.000Z',
                    created_at: '2030-03-02T00:00:00.000Z',
                  },
                  {
                    id: 'override-delete-a',
                    patch: {
                      startAt: '2030-03-13T10:15:00.000Z',
                      endAt: '2030-03-13T11:15:00.000Z',
                    },
                    updated_at: '2030-03-01T00:00:00.000Z',
                    created_at: '2030-03-01T00:00:00.000Z',
                  },
                  {
                    id: 'override-delete-b',
                    patch: null,
                    updated_at: '2030-02-28T00:00:00.000Z',
                    created_at: '2030-02-28T00:00:00.000Z',
                  },
                ],
                error: null,
              };
            }
            return { data: [], error: null };
          }),
        };
        return query;
      }),
    };
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService({
      reconcileNextReminderJobForSchedule: jest.fn(async () => ({ action: 'inserted' })),
    } as never);

    await expect(
      service.rescheduleScheduleSession('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: '2030-03-13T10:00:00.000Z',
        startAt: '2030-03-13T11:00:00.000Z',
        endAt: '2030-03-13T12:00:00.000Z',
        timezone: 'America/New_York',
        reason: 'Teacher conflict',
        suppressNotifications: false,
      }),
    ).resolves.toEqual({ success: true, mode: 'recurring' });

    expect(operations).toEqual([
      { table: 'class_schedule_recurrence_exceptions', action: 'delete' },
      {
        table: 'class_schedule_recurrence_overrides',
        action: 'update',
        payload: expect.objectContaining({
          patch: {
            startAt: '2030-03-13T11:00:00.000Z',
            endAt: '2030-03-13T12:00:00.000Z',
            reason: 'Teacher conflict',
          },
          suppress_notifications: false,
          updated_by: 'profile-staff',
        }),
      },
      { table: 'class_schedule_recurrence_overrides', action: 'delete' },
    ]);
  });

  it('stores notification suppression on recurring cancellations', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const operations: Array<{ table: string; action: string; payload?: unknown }> = [];
    const mainClient = {
      from: jest.fn((table: string) => {
        const query = {
          select: jest.fn(() => query),
          eq: jest.fn(() => query),
          is: jest.fn(() => query),
          delete: jest.fn(() => query),
          insert: jest.fn((payload: unknown) => {
            operations.push({ table, action: 'insert', payload });
            return Promise.resolve({ data: null, error: null });
          }),
          update: jest.fn((payload: unknown) => {
            operations.push({ table, action: 'update', payload });
            return query;
          }),
          maybeSingle: jest.fn(async () => {
            if (table === 'class_schedule_recurrence') {
              return { data: { id: 'recurrence-1' }, error: null };
            }
            if (table === 'class_schedule_recurrence_exceptions') {
              return { data: null, error: null };
            }
            return { data: null, error: null };
          }),
        };
        return query;
      }),
    };
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService();
    await expect(
      service.cancelScheduleSession('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: '2026-03-21T14:00:00.000Z',
        reason: 'Weather',
        suppressNotifications: true,
      }),
    ).resolves.toEqual({ success: true, mode: 'recurring' });

    expect(operations).toEqual([
      {
        table: 'class_schedule_recurrence_exceptions',
        action: 'insert',
        payload: expect.objectContaining({
          org_id: 'org-1',
          recurrence_id: 'recurrence-1',
          occurrence_key: '2026-03-21T14:00:00.000Z',
          reason: 'Weather',
          suppress_notifications: true,
          created_by: 'profile-staff',
          updated_by: 'profile-staff',
        }),
      },
    ]);
  });

  it('publishes a schedule-created activity when a new learning-space schedule is added', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const mainClient = makeReplaceSchedulesClient({
      previousSchedules: [],
      cascadeSchedules: [],
    });
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService();
    await service.replaceSchedulesForLearningSpace('token-1', {
      orgId: 'org-1',
      learningSpaceId: 'space-1',
      channelId: 'channel-1',
      createdBy: 'profile-staff',
      title: 'Algebra I',
      description: null,
      themeKey: null,
      participants: [
        {
          profileId: 'student-1',
          kind: 'child',
          displayName: 'Priya',
          avatarUrl: null,
          themeKey: null,
        },
      ],
      schedules: [
        {
          id: null,
          startAt: '2030-03-06T10:00:00.000Z',
          endAt: '2030-03-06T11:00:00.000Z',
          timezone: 'America/New_York',
          recurrence: null,
        },
      ],
      removedScheduleIds: [],
    });

    expect(publishActivityEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: 'org-1',
        eventType: 'class.schedule.created',
        actorProfileId: 'profile-staff',
        scope: { kind: 'learning_space', learningSpaceId: 'space-1' },
        audienceRules: [{ kind: 'all_in_scope' }],
        payload: expect.objectContaining({
          learningSpaceId: 'space-1',
          channelId: 'channel-1',
          title: 'Algebra I',
          startAt: '2030-03-06T10:00:00.000Z',
        }),
      }),
    );
  });

  it('publishes a schedule-ended activity when an end date is added to an existing recurrence', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const mainClient = makeReplaceSchedulesClient({
      previousSchedules: [
        {
          id: 'schedule-old',
          start_at: '2030-03-06T10:00:00.000Z',
          end_at: '2030-03-06T11:00:00.000Z',
          timezone: 'America/New_York',
          recurrence: [
            {
              frequency: 'weekly',
              interval: 1,
              count: null,
              until: null,
              timezone: 'America/New_York',
              byday: ['WE'],
            },
          ],
        },
      ],
      cascadeSchedules: [{ id: 'schedule-old' }],
      cascadeRecurrences: [
        { id: 'recurrence-old', schedule_id: 'schedule-old', until: null },
      ],
    });
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService();
    await service.replaceSchedulesForLearningSpace('token-1', {
      orgId: 'org-1',
      learningSpaceId: 'space-1',
      channelId: 'channel-1',
      createdBy: 'profile-staff',
      title: 'Algebra I',
      description: null,
      themeKey: null,
      participants: [],
      schedules: [
        {
          id: 'schedule-old',
          startAt: '2030-03-06T10:00:00.000Z',
          endAt: '2030-03-06T11:00:00.000Z',
          timezone: 'America/New_York',
          recurrence: {
            frequency: 'weekly',
            interval: 1,
            count: null,
            until: '2030-05-01T00:00:00.000Z',
            timezone: 'America/New_York',
            rawRrule: null,
            bysecond: null,
            byminute: null,
            byhour: null,
            byday: ['WE'],
            bymonthday: null,
            byyearday: null,
            byweekno: null,
            bymonth: null,
            bysetpos: null,
            wkst: null,
            exceptions: [],
            overrides: [],
          },
        },
      ],
      removedScheduleIds: [],
    });

    expect(publishActivityEventMock).toHaveBeenCalledTimes(1);
    expect(publishActivityEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'class.schedule.ended',
        payload: expect.objectContaining({
          recurrenceUntil: '2030-05-01T00:00:00.000Z',
          until: '2030-05-01T00:00:00.000Z',
        }),
      }),
    );
  });

  it('cancels active reminder jobs before deleting learning-space schedules', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const operations: Array<{ table: string; action: string; payload?: unknown }> = [];
    const mainClient = makeReplaceSchedulesClient({
      previousSchedules: [{ id: 'schedule-old' }],
      cascadeSchedules: [],
      operations,
    });
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService();
    await service.deleteSchedulesForLearningSpace('token-1', {
      orgId: 'org-1',
      learningSpaceId: 'space-1',
    });

    expect(operations).toEqual([
      {
        table: 'reminder_jobs',
        action: 'update',
        payload: expect.objectContaining({
          status: 'canceled',
          lease_owner: null,
          lease_until: null,
        }),
      },
      { table: 'class_schedule_participants', action: 'delete' },
      { table: 'class_schedules', action: 'delete' },
    ]);
  });

  it('soft-deletes learning-space schedules that have session completions', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const operations: Array<{ table: string; action: string; payload?: unknown }> = [];
    const mainClient = makeReplaceSchedulesClient({
      previousSchedules: [{ id: 'schedule-with-votes' }, { id: 'schedule-free' }],
      cascadeSchedules: [],
      sessionCompletionRows: [{ schedule_id: 'schedule-with-votes' }],
      operations,
    });
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService();
    await service.deleteSchedulesForLearningSpace('token-1', {
      orgId: 'org-1',
      learningSpaceId: 'space-1',
    });

    expect(operations).toEqual([
      {
        table: 'reminder_jobs',
        action: 'update',
        payload: expect.objectContaining({
          status: 'canceled',
          lease_owner: null,
          lease_until: null,
        }),
      },
      { table: 'class_schedule_participants', action: 'delete' },
      { table: 'class_schedules', action: 'delete' },
      {
        table: 'class_schedules',
        action: 'update',
        payload: expect.objectContaining({
          status: 'cancelled',
          deleted_by: 'profile-staff',
          updated_by: 'profile-staff',
        }),
      },
    ]);
  });

  it('updates a matched schedule in place instead of deleting and recreating it', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const operations: Array<{ table: string; action: string; payload?: unknown }> = [];
    const mainClient = makeReplaceSchedulesClient({
      previousSchedules: [{ id: 'schedule-old' }],
      cascadeSchedules: [],
      operations,
    });
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService();
    const result = await service.replaceSchedulesForLearningSpace('token-1', {
      orgId: 'org-1',
      learningSpaceId: 'space-1',
      channelId: 'channel-1',
      createdBy: 'profile-staff',
      title: 'Algebra I',
      description: null,
      themeKey: null,
      participants: [],
      schedules: [
        {
          id: 'schedule-old',
          startAt: '2030-03-06T10:00:00.000Z',
          endAt: '2030-03-06T12:00:00.000Z',
          timezone: 'America/New_York',
          recurrence: null,
        },
      ],
      removedScheduleIds: [],
    });

    expect(result.scheduleIds).toEqual(['schedule-old']);
    expect(
      operations.some((op) => op.table === 'class_schedules' && op.action === 'delete'),
    ).toBe(false);
    expect(operations).toContainEqual(
      expect.objectContaining({
        table: 'class_schedules',
        action: 'update',
        payload: expect.objectContaining({
          start_at: '2030-03-06T10:00:00.000Z',
          end_at: '2030-03-06T12:00:00.000Z',
        }),
      }),
    );
  });

  it('converts a one-off schedule to recurring in place, preserving the schedule id', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const operations: Array<{ table: string; action: string; payload?: unknown }> = [];
    const mainClient = makeReplaceSchedulesClient({
      previousSchedules: [{ id: 'schedule-oneoff' }],
      cascadeSchedules: [],
      cascadeRecurrences: [],
      operations,
    });
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService();
    const result = await service.replaceSchedulesForLearningSpace('token-1', {
      orgId: 'org-1',
      learningSpaceId: 'space-1',
      channelId: 'channel-1',
      createdBy: 'profile-staff',
      title: 'Math with Ms.Shenaly',
      description: null,
      themeKey: null,
      participants: [],
      schedules: [
        {
          id: 'schedule-oneoff',
          startAt: '2030-03-06T10:00:00.000Z',
          endAt: '2030-03-06T11:00:00.000Z',
          timezone: 'America/New_York',
          recurrence: {
            frequency: 'weekly',
            interval: 1,
            count: null,
            until: null,
            timezone: 'America/New_York',
            rawRrule: null,
            bysecond: null,
            byminute: null,
            byhour: null,
            byday: ['WE'],
            bymonthday: null,
            byyearday: null,
            byweekno: null,
            bymonth: null,
            bysetpos: null,
            wkst: null,
            exceptions: [],
            overrides: [],
          },
        },
      ],
      removedScheduleIds: [],
    });

    // The core regression: the recurring series attaches to the SAME schedule
    // id instead of minting a new one and orphaning the old one as "cancelled".
    expect(result.scheduleIds).toEqual(['schedule-oneoff']);
    expect(
      operations.some((op) => op.table === 'class_schedules' && op.action === 'delete'),
    ).toBe(false);
    expect(operations).toContainEqual(
      expect.objectContaining({
        table: 'class_schedule_recurrence',
        action: 'insert',
        payload: expect.objectContaining({ schedule_id: 'schedule-oneoff' }),
      }),
    );
  });

  it('removes only schedules no longer referenced, leaving matched ones untouched', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const operations: Array<{ table: string; action: string; payload?: unknown }> = [];
    const inCalls: Array<{ table: string; column: string; values: unknown[] }> = [];
    const mainClient = makeReplaceSchedulesClient({
      previousSchedules: [{ id: 'schedule-keep' }, { id: 'schedule-drop' }],
      cascadeSchedules: [],
      sessionCompletionRows: [],
      operations,
      inCalls,
    });
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService();
    await service.replaceSchedulesForLearningSpace('token-1', {
      orgId: 'org-1',
      learningSpaceId: 'space-1',
      channelId: 'channel-1',
      createdBy: 'profile-staff',
      title: 'Algebra I',
      description: null,
      themeKey: null,
      participants: [],
      schedules: [
        {
          id: 'schedule-keep',
          startAt: '2030-03-06T10:00:00.000Z',
          endAt: '2030-03-06T11:00:00.000Z',
          timezone: 'America/New_York',
          recurrence: null,
        },
      ],
      removedScheduleIds: [],
    });

    const hardDeleteCall = inCalls.find(
      (call) => call.table === 'class_schedules' && call.column === 'id',
    );
    expect(hardDeleteCall?.values).toEqual(['schedule-drop']);

    const reminderCancelCall = inCalls.find(
      (call) => call.table === 'reminder_jobs' && call.column === 'source_schedule_id',
    );
    expect(reminderCancelCall?.values).toEqual(['schedule-drop']);

    // schedule-keep gets a legitimate in-place update, but never a soft-delete.
    expect(
      operations.some(
        (op) =>
          op.table === 'class_schedules' &&
          op.action === 'update' &&
          (op.payload as { status?: string })?.status === 'cancelled',
      ),
    ).toBe(false);
  });

  it('reconciles reminders for the whole learning space once after all writes commit', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const mainClient = makeReplaceSchedulesClient({
      previousSchedules: [],
      cascadeSchedules: [],
    });
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const reconcileAllSchedulesForLearningSpace = jest.fn(async () => ({
      reconciledCount: 0,
      canceledCount: 0,
    }));
    const service = new SchedulesService({
      reconcileAllSchedulesForLearningSpace,
    } as never);

    await service.replaceSchedulesForLearningSpace('token-1', {
      orgId: 'org-1',
      learningSpaceId: 'space-1',
      channelId: 'channel-1',
      createdBy: 'profile-staff',
      title: 'Algebra I',
      description: null,
      themeKey: null,
      participants: [],
      schedules: [],
      removedScheduleIds: [],
    });

    expect(reconcileAllSchedulesForLearningSpace).toHaveBeenCalledTimes(1);
    expect(reconcileAllSchedulesForLearningSpace).toHaveBeenCalledWith(
      'org-1',
      'space-1',
    );
  });

  it('rejects rescheduling a session in an archived classroom', async () => {
    createSupabaseSessionClientMock.mockReturnValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: 'auth-user-1' } },
          error: null,
        })),
      },
    } as never);

    const mainClient = {
      from: jest.fn((table: string) => {
        const query = {
          select: jest.fn(() => query),
          eq: jest.fn(() => query),
          is: jest.fn(() => query),
          maybeSingle: jest.fn(async () => {
            if (table === 'class_schedules') {
              return {
                data: {
                  id: 'schedule-1',
                  title: 'Algebra I',
                  start_at: '2026-03-21T14:00:00.000Z',
                  end_at: '2026-03-21T15:00:00.000Z',
                  timezone: 'America/New_York',
                  source_learning_space_id: 'space-1',
                  source_channel_id: 'channel-1',
                  participants: [],
                },
                error: null,
              };
            }
            if (table === 'learning_spaces') {
              return { data: { status: 'archived', archived_at: null }, error: null };
            }
            return { data: null, error: null };
          }),
        };
        return query;
      }),
    };
    createSupabaseServiceClientMock
      .mockReturnValueOnce(
        makeSingleResult({
          id: 'account-1',
          active_profile_id: 'profile-staff',
        }) as never,
      )
      .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
      .mockReturnValueOnce(mainClient as never);

    const service = new SchedulesService();

    await expect(
      service.rescheduleScheduleSession('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: null,
        startAt: '2026-03-22T15:30:00.000Z',
        endAt: '2026-03-22T16:45:00.000Z',
        timezone: 'America/New_York',
        reason: null,
        suppressNotifications: false,
      }),
    ).rejects.toThrow('Archived classrooms cannot be changed.');
  });

  describe('getSessionEditContext', () => {
    const scheduleRow = {
      id: 'schedule-1',
      title: 'Algebra I',
      start_at: '2026-03-21T14:00:00.000Z',
      end_at: '2026-03-21T15:00:00.000Z',
      timezone: 'America/New_York',
      source_learning_space_id: 'space-1',
      source_channel_id: 'channel-1',
      participants: [],
    };

    function mockActorAndContextClient(learningSpaceRow: Record<string, unknown> | null) {
      createSupabaseSessionClientMock.mockReturnValue({
        auth: {
          getUser: jest.fn(async () => ({
            data: { user: { id: 'auth-user-1' } },
            error: null,
          })),
        },
      } as never);

      const mainClient = {
        from: jest.fn((table: string) => {
          const query = {
            select: jest.fn(() => query),
            eq: jest.fn(() => query),
            is: jest.fn(() => query),
            maybeSingle: jest.fn(async () => {
              if (table === 'class_schedules') {
                return { data: scheduleRow, error: null };
              }
              if (table === 'learning_spaces') {
                return { data: learningSpaceRow, error: null };
              }
              return { data: null, error: null };
            }),
          };
          return query;
        }),
      };
      createSupabaseServiceClientMock
        .mockReturnValueOnce(
          makeSingleResult({
            id: 'account-1',
            active_profile_id: 'profile-staff',
          }) as never,
        )
        .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
        .mockReturnValueOnce(mainClient as never);
    }

    it('returns the schedule bootstrap context for an active classroom', async () => {
      mockActorAndContextClient({ status: 'active', archived_at: null });

      const service = new SchedulesService();
      await expect(
        service.getSessionEditContext('token-1', {
          orgId: 'org-1',
          scheduleId: 'schedule-1',
        }),
      ).resolves.toEqual({
        scheduleId: 'schedule-1',
        title: 'Algebra I',
        startAt: '2026-03-21T14:00:00.000Z',
        endAt: '2026-03-21T15:00:00.000Z',
        timezone: 'America/New_York',
        sourceLearningSpaceId: 'space-1',
        sourceChannelId: 'channel-1',
      });
    });

    it('rejects when the schedule does not exist', async () => {
      createSupabaseSessionClientMock.mockReturnValue({
        auth: {
          getUser: jest.fn(async () => ({
            data: { user: { id: 'auth-user-1' } },
            error: null,
          })),
        },
      } as never);
      const mainClient = {
        from: jest.fn(() => {
          const query = {
            select: jest.fn(() => query),
            eq: jest.fn(() => query),
            is: jest.fn(() => query),
            maybeSingle: jest.fn(async () => ({ data: null, error: null })),
          };
          return query;
        }),
      };
      createSupabaseServiceClientMock
        .mockReturnValueOnce(
          makeSingleResult({
            id: 'account-1',
            active_profile_id: 'profile-staff',
          }) as never,
        )
        .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never)
        .mockReturnValueOnce(mainClient as never);

      const service = new SchedulesService();
      await expect(
        service.getSessionEditContext('token-1', {
          orgId: 'org-1',
          scheduleId: 'missing-schedule',
        }),
      ).rejects.toThrow('Schedule not found');
    });

    it('rejects when the source learning space is archived', async () => {
      mockActorAndContextClient({ status: 'archived', archived_at: null });

      const service = new SchedulesService();
      await expect(
        service.getSessionEditContext('token-1', {
          orgId: 'org-1',
          scheduleId: 'schedule-1',
        }),
      ).rejects.toThrow('Archived classrooms cannot be changed.');
    });

    it('rejects non-staff/owner/admin roles', async () => {
      createSupabaseSessionClientMock.mockReturnValue({
        auth: {
          getUser: jest.fn(async () => ({
            data: { user: { id: 'auth-user-1' } },
            error: null,
          })),
        },
      } as never);
      createSupabaseServiceClientMock
        .mockReturnValueOnce(
          makeSingleResult({
            id: 'account-1',
            active_profile_id: 'profile-guardian',
          }) as never,
        )
        .mockReturnValueOnce(makeSingleResult([{ role_key: 'guardian' }]) as never);

      const service = new SchedulesService();
      await expect(
        service.getSessionEditContext('token-1', {
          orgId: 'org-1',
          scheduleId: 'schedule-1',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('splitRecurringSeries ("This and following events")', () => {
    function mockActor() {
      createSupabaseSessionClientMock.mockReturnValue({
        auth: {
          getUser: jest.fn(async () => ({
            data: { user: { id: 'auth-user-1' } },
            error: null,
          })),
        },
      } as never);
      createSupabaseServiceClientMock
        .mockReturnValueOnce(
          makeSingleResult({
            id: 'account-1',
            active_profile_id: 'profile-staff',
          }) as never,
        )
        .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never);
    }

    function makeSplitClient(input: {
      scheduleRow: Record<string, unknown> | null;
      recurrenceRow: Record<string, unknown> | null;
      rpcMock: jest.Mock;
    }) {
      return {
        from: jest.fn((table: string) => {
          const query = {
            select: jest.fn(() => query),
            eq: jest.fn(() => query),
            is: jest.fn(() => query),
            maybeSingle: jest.fn(async () => {
              if (table === 'class_schedules') {
                return { data: input.scheduleRow, error: null };
              }
              if (table === 'class_schedule_recurrence') {
                return { data: input.recurrenceRow, error: null };
              }
              return { data: null, error: null };
            }),
          };
          return query;
        }),
        rpc: input.rpcMock,
      };
    }

    const scheduleRow = {
      id: 'schedule-1',
      title: 'Algebra I',
      start_at: '2026-09-02T09:10:00.000Z',
      end_at: '2026-09-02T10:10:00.000Z',
      timezone: 'UTC',
      source_learning_space_id: 'space-1',
      source_channel_id: 'channel-1',
      participants: [],
    };

    it('splits the series: truncates the old rule and creates a new one from the split point', async () => {
      mockActor();
      const recurrenceRow = {
        id: 'recurrence-1',
        frequency: 'weekly',
        timezone: 'UTC',
        until: null,
        byday: ['WE'],
        exceptions: [
          { occurrence_key: '2026-09-02T09:10:00.000Z', reason: null },
          { occurrence_key: '2026-09-30T09:10:00.000Z', reason: null },
        ],
        overrides: [
          {
            occurrence_key: '2026-09-16T09:10:00.000Z',
            patch: {
              startAt: '2026-09-16T10:00:00.000Z',
              endAt: '2026-09-16T11:00:00.000Z',
            },
          },
        ],
      };
      const rpcMock = jest.fn(async () => ({ data: 'new-schedule-1', error: null }));
      const mainClient = makeSplitClient({ scheduleRow, recurrenceRow, rpcMock });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const reconcileNextReminderJobForSchedule = jest.fn(async () => ({
        action: 'inserted',
      }));
      const service = new SchedulesService({
        reconcileNextReminderJobForSchedule,
      } as never);

      const result = await service.splitRecurringSeries('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: '2026-09-23T09:10:00.000Z',
        newStartAt: '2026-09-29T14:00:00.000Z',
        newEndAt: '2026-09-29T15:00:00.000Z',
        timezone: null,
        byWeekday: ['TU'],
        reason: 'Parent requested a permanent change',
        suppressNotifications: false,
        confirmDropFutureOverrides: true,
      });

      expect(result).toEqual({
        success: true,
        oldScheduleId: 'schedule-1',
        newScheduleId: 'new-schedule-1',
      });

      expect(rpcMock).toHaveBeenCalledWith(
        'split_class_schedule_recurrence',
        expect.objectContaining({
          p_org_id: 'org-1',
          p_schedule_id: 'schedule-1',
          p_old_until: '2026-09-22T23:59:00.000Z',
          p_kept_exceptions: [
            {
              occurrenceKey: '2026-09-02T09:10:00.000Z',
              reason: null,
              suppressNotifications: false,
            },
          ],
          p_kept_overrides: [
            {
              occurrenceKey: '2026-09-16T09:10:00.000Z',
              patch: {
                startAt: '2026-09-16T10:00:00.000Z',
                endAt: '2026-09-16T11:00:00.000Z',
              },
              suppressNotifications: false,
            },
          ],
          p_new_start_at: '2026-09-29T14:00:00.000Z',
          p_new_end_at: '2026-09-29T15:00:00.000Z',
          p_new_timezone: 'UTC',
          p_new_byday: ['TU'],
          p_actor_profile_id: 'profile-staff',
        }),
      );

      // Reconciling is per-scheduleId — both the truncated old series and the
      // brand-new one need their own call, or the other silently goes stale.
      expect(reconcileNextReminderJobForSchedule).toHaveBeenCalledTimes(2);
      expect(reconcileNextReminderJobForSchedule).toHaveBeenCalledWith({
        orgId: 'org-1',
        scheduleId: 'schedule-1',
      });
      expect(reconcileNextReminderJobForSchedule).toHaveBeenCalledWith({
        orgId: 'org-1',
        scheduleId: 'new-schedule-1',
      });

      expect(publishActivityEventMock).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'class.schedule.ended' }),
      );
      expect(publishActivityEventMock).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'class.schedule.created',
          objectRef: { kind: 'schedule', id: 'new-schedule-1' },
        }),
      );
    });

    it('rejects splitting on an occurrence that is already cancelled', async () => {
      mockActor();
      const recurrenceRow = {
        id: 'recurrence-1',
        frequency: 'weekly',
        timezone: 'UTC',
        until: null,
        byday: ['WE'],
        exceptions: [{ occurrence_key: '2026-09-23T09:10:00.000Z', reason: 'Cancelled' }],
        overrides: [],
      };
      const rpcMock = jest.fn();
      const mainClient = makeSplitClient({ scheduleRow, recurrenceRow, rpcMock });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const service = new SchedulesService();

      await expect(
        service.splitRecurringSeries('token-1', {
          orgId: 'org-1',
          scheduleId: 'schedule-1',
          occurrenceKey: '2026-09-23T09:10:00.000Z',
          newStartAt: '2026-09-29T14:00:00.000Z',
          newEndAt: '2026-09-29T15:00:00.000Z',
          timezone: null,
          byWeekday: ['TU'],
          reason: null,
          suppressNotifications: false,
          confirmDropFutureOverrides: false,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it('requires confirmation before dropping future exceptions/overrides on split', async () => {
      mockActor();
      const recurrenceRow = {
        id: 'recurrence-1',
        frequency: 'weekly',
        timezone: 'UTC',
        until: null,
        byday: ['WE'],
        exceptions: [{ occurrence_key: '2026-09-30T09:10:00.000Z', reason: null }],
        overrides: [],
      };
      const rpcMock = jest.fn();
      const mainClient = makeSplitClient({ scheduleRow, recurrenceRow, rpcMock });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const service = new SchedulesService();

      const result = await service.splitRecurringSeries('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: '2026-09-23T09:10:00.000Z',
        newStartAt: '2026-09-29T14:00:00.000Z',
        newEndAt: '2026-09-29T15:00:00.000Z',
        timezone: null,
        byWeekday: ['TU'],
        reason: null,
        suppressNotifications: false,
        confirmDropFutureOverrides: false,
      });

      expect(result).toEqual({
        requiresConfirmation: true,
        futureOverrideCount: 0,
        futureExceptionCount: 1,
      });
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it('rejects splitting an occurrence past the series end date', async () => {
      mockActor();
      const recurrenceRow = {
        id: 'recurrence-1',
        frequency: 'weekly',
        timezone: 'UTC',
        until: '2026-09-16T09:10:00.000Z',
        byday: ['WE'],
        exceptions: [],
        overrides: [],
      };
      const rpcMock = jest.fn();
      const mainClient = makeSplitClient({ scheduleRow, recurrenceRow, rpcMock });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const service = new SchedulesService();

      await expect(
        service.splitRecurringSeries('token-1', {
          orgId: 'org-1',
          scheduleId: 'schedule-1',
          occurrenceKey: '2026-09-23T09:10:00.000Z',
          newStartAt: '2026-09-29T14:00:00.000Z',
          newEndAt: '2026-09-29T15:00:00.000Z',
          timezone: null,
          byWeekday: ['TU'],
          reason: null,
          suppressNotifications: false,
          confirmDropFutureOverrides: false,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it('rejects splitting a recurrence that is not simple weekly/single-weekday', async () => {
      mockActor();
      const recurrenceRow = {
        id: 'recurrence-1',
        frequency: 'weekly',
        timezone: 'UTC',
        until: null,
        byday: ['MO', 'WE'],
        exceptions: [],
        overrides: [],
      };
      const rpcMock = jest.fn();
      const mainClient = makeSplitClient({ scheduleRow, recurrenceRow, rpcMock });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const service = new SchedulesService();

      await expect(
        service.splitRecurringSeries('token-1', {
          orgId: 'org-1',
          scheduleId: 'schedule-1',
          occurrenceKey: '2026-09-23T09:10:00.000Z',
          newStartAt: '2026-09-29T14:00:00.000Z',
          newEndAt: '2026-09-29T15:00:00.000Z',
          timezone: null,
          byWeekday: ['TU'],
          reason: null,
          suppressNotifications: false,
          confirmDropFutureOverrides: false,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it('rejects splitting a recurrence limited by an occurrence count', async () => {
      mockActor();
      const recurrenceRow = {
        id: 'recurrence-1',
        frequency: 'weekly',
        timezone: 'UTC',
        until: null,
        count: 10,
        byday: ['WE'],
        exceptions: [],
        overrides: [],
      };
      const rpcMock = jest.fn();
      const mainClient = makeSplitClient({ scheduleRow, recurrenceRow, rpcMock });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const service = new SchedulesService();

      await expect(
        service.splitRecurringSeries('token-1', {
          orgId: 'org-1',
          scheduleId: 'schedule-1',
          occurrenceKey: '2026-09-23T09:10:00.000Z',
          newStartAt: '2026-09-29T14:00:00.000Z',
          newEndAt: '2026-09-29T15:00:00.000Z',
          timezone: null,
          byWeekday: ['TU'],
          reason: null,
          suppressNotifications: false,
          confirmDropFutureOverrides: false,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it('rejects a new anchor date that falls before the occurrence being split', async () => {
      mockActor();
      const recurrenceRow = {
        id: 'recurrence-1',
        frequency: 'weekly',
        timezone: 'UTC',
        until: null,
        byday: ['WE'],
        exceptions: [],
        overrides: [],
      };
      const rpcMock = jest.fn();
      const mainClient = makeSplitClient({ scheduleRow, recurrenceRow, rpcMock });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const service = new SchedulesService();

      // Splitting at the 2026-09-23 (Wed) occurrence, but picking a Tuesday
      // that falls a day earlier (2026-09-22) would let the new series start
      // generating occurrences before the old series' retained prefix ends —
      // exactly the overlap the split is supposed to avoid.
      await expect(
        service.splitRecurringSeries('token-1', {
          orgId: 'org-1',
          scheduleId: 'schedule-1',
          occurrenceKey: '2026-09-23T09:10:00.000Z',
          newStartAt: '2026-09-22T14:00:00.000Z',
          newEndAt: '2026-09-22T15:00:00.000Z',
          timezone: null,
          byWeekday: ['TU'],
          reason: null,
          suppressNotifications: false,
          confirmDropFutureOverrides: false,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it('forwards suppressNotifications to the split activity payloads', async () => {
      mockActor();
      const recurrenceRow = {
        id: 'recurrence-1',
        frequency: 'weekly',
        timezone: 'UTC',
        until: null,
        byday: ['WE'],
        exceptions: [],
        overrides: [],
      };
      const rpcMock = jest.fn(async () => ({ data: 'new-schedule-1', error: null }));
      const mainClient = makeSplitClient({ scheduleRow, recurrenceRow, rpcMock });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const service = new SchedulesService();
      await service.splitRecurringSeries('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: '2026-09-23T09:10:00.000Z',
        newStartAt: '2026-09-29T14:00:00.000Z',
        newEndAt: '2026-09-29T15:00:00.000Z',
        timezone: null,
        byWeekday: ['TU'],
        reason: null,
        suppressNotifications: true,
        confirmDropFutureOverrides: false,
      });

      expect(publishActivityEventMock).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'class.schedule.ended',
          payload: expect.objectContaining({ suppressNotifications: true }),
        }),
      );
      expect(publishActivityEventMock).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'class.schedule.created',
          payload: expect.objectContaining({ suppressNotifications: true }),
        }),
      );
    });

    it('does not fail the request when the post-commit reconcile call throws', async () => {
      mockActor();
      const recurrenceRow = {
        id: 'recurrence-1',
        frequency: 'weekly',
        timezone: 'UTC',
        until: null,
        byday: ['WE'],
        exceptions: [],
        overrides: [],
      };
      const rpcMock = jest.fn(async () => ({ data: 'new-schedule-1', error: null }));
      const mainClient = makeSplitClient({ scheduleRow, recurrenceRow, rpcMock });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const reconcileNextReminderJobForSchedule = jest.fn(async () => {
        throw new Error('transient reconcile failure');
      });
      const service = new SchedulesService({
        reconcileNextReminderJobForSchedule,
      } as never);

      await expect(
        service.splitRecurringSeries('token-1', {
          orgId: 'org-1',
          scheduleId: 'schedule-1',
          occurrenceKey: '2026-09-23T09:10:00.000Z',
          newStartAt: '2026-09-29T14:00:00.000Z',
          newEndAt: '2026-09-29T15:00:00.000Z',
          timezone: null,
          byWeekday: ['TU'],
          reason: null,
          suppressNotifications: false,
          confirmDropFutureOverrides: false,
        }),
      ).resolves.toEqual({
        success: true,
        oldScheduleId: 'schedule-1',
        newScheduleId: 'new-schedule-1',
      });
    });

    it('rejects splitting a session in an archived classroom', async () => {
      mockActor();
      const recurrenceRow = {
        id: 'recurrence-1',
        frequency: 'weekly',
        timezone: 'UTC',
        until: null,
        byday: ['WE'],
        exceptions: [],
        overrides: [],
      };
      const rpcMock = jest.fn();
      const mainClient = {
        from: jest.fn((table: string) => {
          const query = {
            select: jest.fn(() => query),
            eq: jest.fn(() => query),
            is: jest.fn(() => query),
            maybeSingle: jest.fn(async () => {
              if (table === 'class_schedules') {
                return { data: scheduleRow, error: null };
              }
              if (table === 'class_schedule_recurrence') {
                return { data: recurrenceRow, error: null };
              }
              if (table === 'learning_spaces') {
                return {
                  data: { status: 'archived', archived_at: '2026-01-01T00:00:00.000Z' },
                  error: null,
                };
              }
              return { data: null, error: null };
            }),
          };
          return query;
        }),
        rpc: rpcMock,
      };
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const service = new SchedulesService();

      await expect(
        service.splitRecurringSeries('token-1', {
          orgId: 'org-1',
          scheduleId: 'schedule-1',
          occurrenceKey: '2026-09-23T09:10:00.000Z',
          newStartAt: '2026-09-29T14:00:00.000Z',
          newEndAt: '2026-09-29T15:00:00.000Z',
          timezone: null,
          byWeekday: ['TU'],
          reason: null,
          suppressNotifications: false,
          confirmDropFutureOverrides: false,
        }),
      ).rejects.toThrow('Archived classrooms cannot be changed.');
      expect(rpcMock).not.toHaveBeenCalled();
    });
  });

  describe("rescheduleScheduleSession scope: 'all'", () => {
    const scheduleRow = {
      id: 'schedule-1',
      title: 'Algebra I',
      start_at: '2026-09-02T09:10:00.000Z',
      end_at: '2026-09-02T10:10:00.000Z',
      timezone: 'UTC',
      source_learning_space_id: 'space-1',
      source_channel_id: 'channel-1',
      participants: [],
    };

    function mockActor() {
      createSupabaseSessionClientMock.mockReturnValue({
        auth: {
          getUser: jest.fn(async () => ({
            data: { user: { id: 'auth-user-1' } },
            error: null,
          })),
        },
      } as never);
      createSupabaseServiceClientMock
        .mockReturnValueOnce(
          makeSingleResult({
            id: 'account-1',
            active_profile_id: 'profile-staff',
          }) as never,
        )
        .mockReturnValueOnce(makeSingleResult([{ role_key: 'staff' }]) as never);
    }

    function makeAllScopeClient(input: {
      recurrenceRow: Record<string, unknown>;
      operations: Array<{ table: string; action: string; payload?: unknown }>;
      rpcMock?: jest.Mock;
    }) {
      return {
        from: jest.fn((table: string) => {
          const query = {
            select: jest.fn(() => query),
            eq: jest.fn(() => query),
            is: jest.fn(() => query),
            delete: jest.fn(() => {
              input.operations.push({ table, action: 'delete' });
              return query;
            }),
            insert: jest.fn((payload: unknown) => {
              input.operations.push({ table, action: 'insert', payload });
              return Promise.resolve({ data: null, error: null });
            }),
            update: jest.fn((payload: unknown) => {
              input.operations.push({ table, action: 'update', payload });
              return query;
            }),
            maybeSingle: jest.fn(async () => {
              if (table === 'class_schedules') return { data: scheduleRow, error: null };
              if (table === 'class_schedule_recurrence') {
                return { data: input.recurrenceRow, error: null };
              }
              return { data: null, error: null };
            }),
          };
          return query;
        }),
        rpc: input.rpcMock ?? jest.fn(async () => ({ data: null, error: null })),
      };
    }

    it('requires confirmation before dropping future overrides when the weekday changes', async () => {
      mockActor();
      const operations: Array<{ table: string; action: string; payload?: unknown }> = [];
      const mainClient = makeAllScopeClient({
        recurrenceRow: {
          id: 'recurrence-1',
          frequency: 'weekly',
          timezone: 'UTC',
          until: null,
          byday: ['WE'],
          exceptions: [],
          overrides: [{ occurrence_key: '2030-04-01T09:10:00.000Z', patch: {} }],
        },
        operations,
      });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const service = new SchedulesService();
      const result = await service.rescheduleScheduleSession('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: null,
        startAt: '2030-04-02T14:00:00.000Z',
        endAt: '2030-04-02T15:00:00.000Z',
        timezone: 'UTC',
        reason: null,
        suppressNotifications: false,
        scope: 'all',
        byWeekday: ['TU'],
        confirmDropFutureOverrides: false,
      });

      expect(result).toEqual({
        requiresConfirmation: true,
        futureOverrideCount: 1,
        futureExceptionCount: 0,
      });
      expect(
        operations.some((op) => op.table === 'class_schedules' && op.action === 'update'),
      ).toBe(false);
    });

    it('applies the whole-series rule change once confirmed, dropping only future overrides, via the atomic RPC', async () => {
      mockActor();
      const operations: Array<{ table: string; action: string; payload?: unknown }> = [];
      const rpcMock = jest.fn(async () => ({ data: null, error: null }));
      const mainClient = makeAllScopeClient({
        recurrenceRow: {
          id: 'recurrence-1',
          frequency: 'weekly',
          timezone: 'UTC',
          until: null,
          byday: ['WE'],
          exceptions: [],
          overrides: [
            {
              occurrence_key: '2020-01-01T09:10:00.000Z',
              patch: { reason: 'past, kept' },
            },
            {
              occurrence_key: '2030-04-01T09:10:00.000Z',
              patch: { reason: 'future, dropped' },
            },
          ],
        },
        operations,
        rpcMock,
      });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const reconcileNextReminderJobForSchedule = jest.fn(async () => ({
        action: 'inserted',
      }));
      const service = new SchedulesService({
        reconcileNextReminderJobForSchedule,
      } as never);

      const result = await service.rescheduleScheduleSession('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: null,
        startAt: '2030-04-02T14:00:00.000Z',
        endAt: '2030-04-02T15:00:00.000Z',
        timezone: 'UTC',
        reason: null,
        suppressNotifications: false,
        scope: 'all',
        byWeekday: ['TU'],
        confirmDropFutureOverrides: true,
      });

      expect(result).toEqual({ success: true, mode: 'recurring' });
      // All four table writes happen inside one RPC call, not as separate
      // unwrapped statements — the schedule/recurrence/exceptions/overrides
      // fix (see rescheduleEntireRecurringSeries) must never drift back to
      // one-write-per-table.
      expect(
        operations.some(
          (op) =>
            (op.table === 'class_schedules' ||
              op.table === 'class_schedule_recurrence' ||
              op.table === 'class_schedule_recurrence_overrides') &&
            op.action !== 'select',
        ),
      ).toBe(false);
      expect(rpcMock).toHaveBeenCalledWith(
        'update_class_schedule_recurrence_rule',
        expect.objectContaining({
          p_org_id: 'org-1',
          p_schedule_id: 'schedule-1',
          p_recurrence_id: 'recurrence-1',
          // The schedule's own calendar DATE (2026-09-02) is preserved —
          // only the time-of-day changes — so expandRecurringEvents's
          // start_at-as-floor logic never hides prior occurrences.
          p_new_start_at: '2026-09-02T14:00:00.000Z',
          p_new_end_at: '2026-09-02T15:00:00.000Z',
          p_new_byday: ['TU'],
          p_kept_exceptions: [],
          p_kept_overrides: [
            {
              occurrenceKey: '2020-01-01T09:10:00.000Z',
              patch: { reason: 'past, kept' },
              suppressNotifications: false,
            },
          ],
          p_actor_profile_id: 'profile-staff',
        }),
      );
      expect(reconcileNextReminderJobForSchedule).toHaveBeenCalledWith({
        orgId: 'org-1',
        scheduleId: 'schedule-1',
      });
    });

    it("interprets the schedule's existing start_at in the OLD timezone, not a simultaneously-changed new one", async () => {
      mockActor();
      const operations: Array<{ table: string; action: string; payload?: unknown }> = [];
      // scheduleRow.start_at is 09:10 UTC — shifting by Honolulu's fixed -10:00
      // offset crosses into the previous local day, so getting this wrong
      // (using the new timezone to read an old, UTC-anchored timestamp) is
      // observable as an off-by-one-day p_new_start_at/p_new_end_at below.
      const rpcMock = jest.fn(async () => ({ data: null, error: null }));
      const mainClient = makeAllScopeClient({
        recurrenceRow: {
          id: 'recurrence-1',
          frequency: 'weekly',
          timezone: 'UTC',
          until: null,
          byday: ['WE'],
          exceptions: [],
          overrides: [],
        },
        operations,
        rpcMock,
      });
      createSupabaseServiceClientMock.mockReturnValueOnce(mainClient as never);

      const service = new SchedulesService();
      const result = await service.rescheduleScheduleSession('token-1', {
        orgId: 'org-1',
        scheduleId: 'schedule-1',
        occurrenceKey: null,
        startAt: '2026-09-02T22:00:00.000Z',
        endAt: '2026-09-02T23:00:00.000Z',
        timezone: 'Pacific/Honolulu',
        reason: null,
        suppressNotifications: false,
        scope: 'all',
        byWeekday: ['WE'],
        confirmDropFutureOverrides: false,
      });

      expect(result).toEqual({ success: true, mode: 'recurring' });
      expect(rpcMock).toHaveBeenCalledWith(
        'update_class_schedule_recurrence_rule',
        expect.objectContaining({
          // Correct: calendar date stays 2026-09-02 (from the old UTC
          // schedule), only the time-of-day and timezone change. A version
          // that reinterpreted start_at using Honolulu (new tz) first would
          // compute 2026-09-01 instead — one day off.
          p_new_start_at: '2026-09-02T22:00:00.000Z',
          p_new_end_at: '2026-09-02T23:00:00.000Z',
          p_new_timezone: 'Pacific/Honolulu',
        }),
      );
    });
  });
});

function makeReplaceSchedulesClient(input: {
  previousSchedules: unknown[];
  cascadeSchedules: unknown[];
  cascadeRecurrences?: unknown[];
  sessionCompletionRows?: unknown[];
  operations?: Array<{ table: string; action: string; payload?: unknown }>;
  inCalls?: Array<{ table: string; column: string; values: unknown[] }>;
}) {
  let classSchedulesSelectCount = 0;
  return {
    from: jest.fn((table: string) => {
      const query = {
        select: jest.fn(() => {
          classSchedulesSelectCount += table === 'class_schedules' ? 1 : 0;
          return query;
        }),
        eq: jest.fn(() => query),
        is: jest.fn(() => query),
        in: jest.fn((column: string, values: unknown[]) => {
          input.inCalls?.push({ table, column, values });
          return query;
        }),
        not: jest.fn(() => query),
        delete: jest.fn(() => {
          input.operations?.push({ table, action: 'delete' });
          return query;
        }),
        insert: jest.fn((payload: unknown) => {
          input.operations?.push({ table, action: 'insert', payload });
          return Promise.resolve({ data: null, error: null });
        }),
        update: jest.fn((payload: unknown) => {
          input.operations?.push({ table, action: 'update', payload });
          return query;
        }),
        returns: jest.fn(async () => {
          if (table === 'class_schedules') {
            return {
              data:
                classSchedulesSelectCount === 1
                  ? input.previousSchedules
                  : input.cascadeSchedules,
              error: null,
            };
          }
          if (table === 'class_schedule_recurrence') {
            return { data: input.cascadeRecurrences ?? [], error: null };
          }
          if (table === 'class_session_completions') {
            return { data: input.sessionCompletionRows ?? [], error: null };
          }
          return { data: [], error: null };
        }),
      };
      return query;
    }),
  };
}
