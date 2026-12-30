import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { SessionCompletionsService } from '@iconicedu/api/modules/session-completions/session-completions.service';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { requireOrgPermissionOn } from '@iconicedu/api/lib/auth/team-access';

jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: jest.fn(async () => ({ id: 'activity-event-1' })),
}));

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

jest.mock('@iconicedu/api/lib/auth/team-access', () => ({
  requireOrgPermissionOn: jest.fn(async () => ({})),
  requireOrgPermissionScope: jest.fn(async () => ({ access: {}, scope: { all: true } })),
}));

const ORG_ID = '00000000-0000-4000-8000-000000000001';
const AUTH_USER_ID = 'auth-user-1';
const ACCOUNT_ID = '00000000-0000-4000-8000-000000000002';
const PROFILE_ID = '00000000-0000-4000-8000-000000000003';
const COMPLETION_ID = '00000000-0000-4000-8000-000000000004';
const OTHER_PROFILE_ID = '00000000-0000-4000-8000-000000000005';
const OTHER_ACCOUNT_ID = '00000000-0000-4000-8000-000000000006';
const SCHEDULE_ID = '00000000-0000-4000-8000-000000000007';
const CHANNEL_ID = '00000000-0000-4000-8000-000000000009';

describe('SessionCompletionsService', () => {
  const createSupabaseServiceClientMock = jest.mocked(createSupabaseServiceClient);
  const publishActivityEventMock = jest.mocked(publishActivityEvent);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function makeChain<T>(result: { data: T; error?: null }) {
    const chain: Record<string, jest.Mock> = {
      select: jest.fn(() => chain),
      eq: jest.fn(() => chain),
      in: jest.fn(() => chain),
      is: jest.fn(() => chain),
      gte: jest.fn(() => chain),
      range: jest.fn(() => chain),
      lt: jest.fn(() => chain),
      limit: jest.fn(() => chain),
      order: jest.fn(() => chain),
      maybeSingle: jest.fn(async () => result),
      returns: jest.fn(async () => result),
    };
    return chain;
  }

  function makeUpdateChain(updated: { id: string } | null = { id: COMPLETION_ID }) {
    const chain: Record<string, jest.Mock> = {
      update: jest.fn(() => chain),
      eq: jest.fn(() => chain),
      in: jest.fn(() => chain),
      is: jest.fn(() => chain),
      select: jest.fn(() => chain),
      maybeSingle: jest.fn(async () => ({ data: updated, error: null })),
    };
    return chain;
  }

  // No `.select()/.maybeSingle()` on this one — markRelatedActivityFeedItemsRead
  // awaits the update chain directly (matching the real Supabase query shape).
  function makeMarkReadUpdateChain() {
    const chain: Record<string, jest.Mock> = {
      update: jest.fn(() => chain),
      eq: jest.fn(() => chain),
      in: jest.fn(() => chain),
    };
    return chain;
  }

  function makeSupabase(input: {
    completionRow: Record<string, unknown> | null;
    accountRow?: Record<string, unknown> | null;
    profileRow?: Record<string, unknown> | null;
    familyLinkRow?: Record<string, unknown> | null;
    updatedRow?: { id: string } | null;
    // When set, the SECOND `class_session_completions` select (confirm's
    // post-lost-race re-read) resolves to this instead of `completionRow`.
    rereadRow?: Record<string, unknown> | null;
    rpcRows?: Array<Record<string, unknown>>;
    activityFeedItems?: Array<{ id: string; metadata: unknown }>;
  }) {
    const accountChain = makeChain({
      data: input.accountRow ?? { id: ACCOUNT_ID, org_id: ORG_ID },
    });
    const completionChain = makeChain({ data: input.completionRow });
    const completionRereadChain = makeChain({
      data: input.rereadRow === undefined ? input.completionRow : input.rereadRow,
    });
    const profileChain = makeChain({
      data: input.profileRow ?? {
        id: PROFILE_ID,
        account_id: ACCOUNT_ID,
        org_id: ORG_ID,
        kind: 'child',
      },
    });
    const familyLinkChain = makeChain({ data: input.familyLinkRow ?? null });
    const updateChain = makeUpdateChain(
      input.updatedRow === undefined ? { id: COMPLETION_ID } : input.updatedRow,
    );
    const activityFeedItemsSelectChain = makeChain({
      data: input.activityFeedItems ?? [],
    });
    const activityFeedItemsUpdateChain = makeMarkReadUpdateChain();

    let completionSelectCalls = 0;
    const from = jest.fn((table: string) => {
      if (table === 'accounts') return accountChain;
      if (table === 'class_session_completions') {
        return {
          select: jest.fn(() => {
            completionSelectCalls += 1;
            // 1st select: loadOwnedRow. 2nd: confirm's lost-race re-read.
            return completionSelectCalls === 1 ? completionChain : completionRereadChain;
          }),
          update: updateChain.update,
        };
      }
      if (table === 'profiles') return profileChain;
      if (table === 'family_links') return familyLinkChain;
      if (table === 'activity_feed_items') {
        return {
          select: jest.fn(() => activityFeedItemsSelectChain),
          update: activityFeedItemsUpdateChain.update,
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const rpc = jest.fn(async () => ({ data: input.rpcRows ?? [], error: null }));
    createSupabaseServiceClientMock.mockReturnValue({ from, rpc } as never);
    return { from, updateChain, activityFeedItemsUpdateChain, rpc };
  }

  function baseCompletionRow(overrides: Record<string, unknown> = {}) {
    return {
      id: COMPLETION_ID,
      org_id: ORG_ID,
      schedule_id: SCHEDULE_ID,
      occurrence_key: '2030-03-06T10:00:00.000Z',
      profile_id: PROFILE_ID,
      role: 'child',
      status: 'pending',
      dispute_category: null,
      dispute_reason: null,
      reschedule_requested: false,
      rating: null,
      rating_comment: null,
      channel_id: 'channel-1',
      learning_space_id: 'space-1',
      session_title: 'Math',
      session_end_at: '2030-03-06T11:00:00.000Z',
      resolved_at: null,
      expires_at: '2030-03-09T11:00:00.000Z',
      ...overrides,
    };
  }

  describe('listForAdmin', () => {
    beforeEach(() =>
      jest.useFakeTimers().setSystemTime(new Date('2026-09-07T12:00:00.000Z')),
    );
    afterEach(() => jest.useRealTimers());
    it('groups participant confirmations into one completed occurrence', async () => {
      const accountChain = makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
      const roleChain = makeChain({ data: { role_key: 'admin' } });
      const completionChain = makeChain({
        data: [
          baseCompletionRow({
            profile_id: PROFILE_ID,
            role: 'educator',
            status: 'confirmed',
            rating: 5,
            student_name: 'Jamie Lee',
            resolved_at: '2030-03-06T11:05:00.000Z',
            updated_at: '2030-03-06T11:05:00.000Z',
          }),
          baseCompletionRow({
            id: '00000000-0000-4000-8000-000000000008',
            profile_id: OTHER_PROFILE_ID,
            role: 'guardian',
            status: 'auto_confirmed',
            student_name: 'Jamie Lee',
            resolved_at: '2030-03-06T11:03:00.000Z',
            updated_at: '2030-03-06T11:03:00.000Z',
          }),
        ],
      });
      const profilesChain = makeChain({
        data: [
          {
            id: PROFILE_ID,
            display_name: 'Taylor Reed',
            first_name: null,
            last_name: null,
          },
          {
            id: OTHER_PROFILE_ID,
            display_name: 'Morgan Lee',
            first_name: null,
            last_name: null,
          },
        ],
      });
      const participantsChain = makeChain({
        data: [
          {
            schedule_id: SCHEDULE_ID,
            profile_id: PROFILE_ID,
            role: 'child',
            display_name: 'Jamie Lee',
          },
          {
            schedule_id: SCHEDULE_ID,
            profile_id: OTHER_PROFILE_ID,
            role: 'guardian',
            display_name: 'Morgan Lee',
          },
        ],
      });
      const learningSpacesChain = makeChain({
        data: [{ id: 'space-1', title: 'Room A' }],
      });
      const from = jest.fn((table: string) => {
        if (table === 'accounts') return accountChain;
        if (table === 'user_roles') return roleChain;
        if (table === 'class_session_completions') return completionChain;
        if (table === 'profiles') return profilesChain;
        if (table === 'class_schedule_participants') return participantsChain;
        if (table === 'learning_spaces') return learningSpacesChain;
        throw new Error(`Unexpected table: ${table}`);
      });
      createSupabaseServiceClientMock.mockReturnValue({ from } as never);

      const result = await new SessionCompletionsService().listForAdmin(AUTH_USER_ID, {
        orgId: ORG_ID,
      });

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        completionMethod: 'mixed',
        studentNames: ['Jamie Lee'],
        learningSpaceTitle: 'Room A',
        averageRating: 5,
        confirmedBy: [
          { displayName: 'Taylor Reed', role: 'educator' },
          { displayName: 'Morgan Lee', role: 'guardian' },
        ],
        guardians: [{ profileId: OTHER_PROFILE_ID, displayName: 'Morgan Lee' }],
      });
    });

    it('lists reports from every role and keeps staff attribution after a rating', async () => {
      const STAFF_PROFILE_ID = '00000000-0000-4000-8000-0000000000f1';
      const accountChain = makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
      const roleChain = makeChain({ data: { role_key: 'admin' } });
      const completionChain = makeChain({
        data: [
          // Staff confirmed, then the tutor rated it (updated_by is now their own).
          baseCompletionRow({
            profile_id: PROFILE_ID,
            role: 'educator',
            status: 'confirmed',
            confirmed_by: STAFF_PROFILE_ID,
            updated_by: PROFILE_ID,
            rating: 4,
            resolved_at: '2030-03-06T11:05:00.000Z',
            updated_at: '2030-03-06T12:00:00.000Z',
          }),
          // A student's auto-confirmed row, reported as wrongly marked complete.
          baseCompletionRow({
            id: '00000000-0000-4000-8000-000000000008',
            profile_id: OTHER_PROFILE_ID,
            role: 'child',
            status: 'auto_confirmed',
            reported_at: '2030-03-07T09:00:00.000Z',
            report_category: 'did_not_happen',
            report_reason: 'Nobody joined',
            resolved_at: '2030-03-06T11:03:00.000Z',
            updated_at: '2030-03-07T09:00:00.000Z',
          }),
        ],
      });
      const profilesChain = makeChain({
        data: [
          {
            id: PROFILE_ID,
            display_name: 'Taylor Reed',
            first_name: null,
            last_name: null,
          },
          {
            id: OTHER_PROFILE_ID,
            display_name: 'Jamie Lee',
            first_name: null,
            last_name: null,
          },
          {
            id: STAFF_PROFILE_ID,
            display_name: 'Sam Staff',
            first_name: null,
            last_name: null,
          },
        ],
      });
      const participantsChain = makeChain({ data: [] });
      const learningSpacesChain = makeChain({ data: [] });
      const from = jest.fn((table: string) => {
        if (table === 'accounts') return accountChain;
        if (table === 'user_roles') return roleChain;
        if (table === 'class_session_completions') return completionChain;
        if (table === 'profiles') return profilesChain;
        if (table === 'class_schedule_participants') return participantsChain;
        if (table === 'learning_spaces') return learningSpacesChain;
        throw new Error(`Unexpected table: ${table}`);
      });
      createSupabaseServiceClientMock.mockReturnValue({ from } as never);

      const [occurrence] = await new SessionCompletionsService().listForAdmin(
        AUTH_USER_ID,
        { orgId: ORG_ID },
      );

      expect(occurrence.reports).toEqual([
        {
          profileId: OTHER_PROFILE_ID,
          displayName: 'Jamie Lee',
          role: 'child',
          category: 'did_not_happen',
          reason: 'Nobody joined',
          reportedAt: '2030-03-07T09:00:00.000Z',
        },
      ]);
      expect(
        occurrence.participants?.find((person) => person.profileId === PROFILE_ID)
          ?.confirmedByStaff,
      ).toMatchObject({ profileId: STAFF_PROFILE_ID, displayName: 'Sam Staff' });
    });

    it('resolves guardians through family_links when they are not schedule participants', async () => {
      const GUARDIAN_PROFILE_ID = '00000000-0000-4000-8000-0000000000a1';
      const GUARDIAN_ACCOUNT_ID = '00000000-0000-4000-8000-0000000000a2';
      const CHILD_ACCOUNT_ID = '00000000-0000-4000-8000-0000000000a3';

      const completionChain = makeChain({
        data: [
          baseCompletionRow({
            profile_id: PROFILE_ID,
            role: 'educator',
            status: 'confirmed',
            student_name: 'Jamie Lee',
            resolved_at: '2030-03-06T11:05:00.000Z',
            updated_at: '2030-03-06T11:05:00.000Z',
          }),
        ],
      });
      // Only a child on the roster — no guardian participant row.
      const participantsChain = makeChain({
        data: [
          {
            schedule_id: SCHEDULE_ID,
            profile_id: PROFILE_ID,
            role: 'child',
            display_name: 'Jamie Lee',
          },
        ],
      });
      // `profiles` is queried three times (confirmers, child, guardians); branch
      // on the requested column list.
      const profilesFrom = () => {
        const chain: Record<string, jest.Mock> = {
          eq: jest.fn(() => chain),
          in: jest.fn(() => chain),
          is: jest.fn(() => chain),
          select: jest.fn((columns: string) => {
            if (columns.includes('kind') && !columns.includes('display_name')) {
              chain.returns = jest.fn(async () => ({
                data: [{ id: PROFILE_ID, account_id: CHILD_ACCOUNT_ID, kind: 'child' }],
              }));
            } else if (columns.includes('account_id')) {
              chain.returns = jest.fn(async () => ({
                data: [
                  {
                    id: GUARDIAN_PROFILE_ID,
                    account_id: GUARDIAN_ACCOUNT_ID,
                    display_name: 'Robin Ash',
                    first_name: null,
                    last_name: null,
                  },
                ],
              }));
            } else {
              chain.returns = jest.fn(async () => ({
                data: [
                  {
                    id: PROFILE_ID,
                    display_name: 'Taylor Reed',
                    first_name: null,
                    last_name: null,
                  },
                ],
              }));
            }
            return chain;
          }),
          returns: jest.fn(async () => ({ data: [] })),
        };
        return chain;
      };
      const from = jest.fn((table: string) => {
        if (table === 'accounts')
          return makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
        if (table === 'user_roles') return makeChain({ data: { role_key: 'admin' } });
        if (table === 'class_session_completions') return completionChain;
        if (table === 'class_schedule_participants') return participantsChain;
        if (table === 'learning_spaces')
          return makeChain({ data: [{ id: 'space-1', title: 'Room A' }] });
        if (table === 'profiles') return profilesFrom();
        if (table === 'family_links')
          return makeChain({
            data: [
              {
                guardian_account_id: GUARDIAN_ACCOUNT_ID,
                child_account_id: CHILD_ACCOUNT_ID,
              },
            ],
          });
        throw new Error(`Unexpected table: ${table}`);
      });
      createSupabaseServiceClientMock.mockReturnValue({ from } as never);

      const result = await new SessionCompletionsService().listForAdmin(AUTH_USER_ID, {
        orgId: ORG_ID,
      });

      expect(result).toHaveLength(1);
      expect(result[0]?.guardians).toEqual([
        { profileId: GUARDIAN_PROFILE_ID, displayName: 'Robin Ash' },
      ]);
    });

    it('bounds the read to the requested session_end_at window', async () => {
      const completionChain = makeChain({ data: [] });
      const from = jest.fn((table: string) => {
        if (table === 'accounts')
          return makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
        if (table === 'user_roles') return makeChain({ data: { role_key: 'admin' } });
        if (table === 'class_session_completions') return completionChain;
        throw new Error(`Unexpected table: ${table}`);
      });
      createSupabaseServiceClientMock.mockReturnValue({ from } as never);

      await new SessionCompletionsService().listForAdmin(AUTH_USER_ID, {
        orgId: ORG_ID,
        completedSince: '2026-09-01T00:00:00.000Z',
        completedUntil: '2026-10-01T00:00:00.000Z',
      });

      expect(completionChain.gte).toHaveBeenCalledWith(
        'session_end_at',
        '2026-09-01T00:00:00.000Z',
      );
      expect(completionChain.lt).toHaveBeenCalledWith(
        'session_end_at',
        '2026-09-07T12:00:00.000Z',
      );
    });

    it('defaults to the rolling three-month window when no range is given', async () => {
      const completionChain = makeChain({ data: [] });
      const from = jest.fn((table: string) => {
        if (table === 'accounts')
          return makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
        if (table === 'user_roles') return makeChain({ data: { role_key: 'admin' } });
        if (table === 'class_session_completions') return completionChain;
        throw new Error(`Unexpected table: ${table}`);
      });
      createSupabaseServiceClientMock.mockReturnValue({ from } as never);

      await new SessionCompletionsService().listForAdmin(AUTH_USER_ID, { orgId: ORG_ID });

      expect(completionChain.gte).toHaveBeenCalledWith(
        'session_end_at',
        '2026-06-07T12:00:00.000Z',
      );
      expect(completionChain.lt).toHaveBeenCalledWith(
        'session_end_at',
        '2026-09-07T12:00:00.000Z',
      );
    });
  });

  describe('admin confirmation reporting', () => {
    beforeEach(() =>
      jest.useFakeTimers().setSystemTime(new Date('2026-05-31T12:00:00.000Z')),
    );
    afterEach(() => jest.useRealTimers());

    function setup(rows: ReturnType<typeof baseCompletionRow>[]) {
      const completions = makeChain({ data: rows });
      const from = jest.fn((table: string) => {
        if (table === 'accounts')
          return makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
        if (table === 'user_roles') return makeChain({ data: { role_key: 'admin' } });
        if (table === 'class_session_completions') return completions;
        if (table === 'profiles') return makeChain({ data: [] });
        if (table === 'learning_spaces') return makeChain({ data: [] });
        if (table === 'class_schedule_participants')
          return makeChain({
            data: [
              {
                schedule_id: SCHEDULE_ID,
                profile_id: PROFILE_ID,
                role: 'educator',
                display_name: 'Tutor One',
              },
              {
                schedule_id: SCHEDULE_ID,
                profile_id: OTHER_PROFILE_ID,
                role: 'guardian',
                display_name: 'Parent One',
              },
              {
                schedule_id: SCHEDULE_ID,
                profile_id: 'other-tutor',
                role: 'educator',
                display_name: 'Tutor Two',
              },
            ],
          });
        throw new Error(`Unexpected table: ${table}`);
      });
      createSupabaseServiceClientMock.mockReturnValue({ from } as never);
      return { completions, from };
    }

    it('flags a confirmed participant whose updated_by differs from their own profile as staff-confirmed', async () => {
      const { completions, from } = setup([
        baseCompletionRow({
          role: 'educator',
          status: 'confirmed',
          updated_by: 'staff-override-1',
          resolved_at: '2026-05-30T12:05:00Z',
          updated_at: '2026-05-30T12:05:00Z',
        }),
        baseCompletionRow({
          profile_id: OTHER_PROFILE_ID,
          role: 'guardian',
          status: 'confirmed',
          updated_by: OTHER_PROFILE_ID,
          resolved_at: '2026-05-30T12:00:00Z',
          updated_at: '2026-05-30T12:00:00Z',
        }),
      ]);
      from.mockImplementation((table: string) => {
        if (table === 'profiles') {
          return makeChain({
            data: [
              {
                id: PROFILE_ID,
                display_name: 'Tutor One',
                first_name: null,
                last_name: null,
              },
              {
                id: OTHER_PROFILE_ID,
                display_name: 'Parent One',
                first_name: null,
                last_name: null,
              },
              {
                id: 'staff-override-1',
                display_name: 'Admin Ada',
                first_name: null,
                last_name: null,
              },
            ],
          });
        }
        if (table === 'accounts')
          return makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
        if (table === 'user_roles') return makeChain({ data: { role_key: 'admin' } });
        if (table === 'class_session_completions') return completions;
        if (table === 'learning_spaces') return makeChain({ data: [] });
        if (table === 'class_schedule_participants') return makeChain({ data: [] });
        throw new Error(`Unexpected table: ${table}`);
      });

      const rows = await new SessionCompletionsService().listForAdmin(AUTH_USER_ID, {
        orgId: ORG_ID,
      });

      expect(rows).toHaveLength(1);
      expect(rows[0]?.participants).toContainEqual(
        expect.objectContaining({
          profileId: PROFILE_ID,
          role: 'educator',
          status: 'confirmed',
          confirmedByStaff: {
            profileId: 'staff-override-1',
            displayName: 'Admin Ada',
            confirmedAt: '2026-05-30T12:05:00Z',
          },
        }),
      );
      expect(rows[0]?.participants).toContainEqual(
        expect.objectContaining({
          profileId: OTHER_PROFILE_ID,
          role: 'guardian',
          status: 'confirmed',
          confirmedByStaff: null,
        }),
      );
    });

    it('retains pending recipients and roster tutors but excludes staff and child confirmations from participants', async () => {
      setup([
        baseCompletionRow({
          role: 'educator',
          status: 'confirmed',
          rating: 5,
          updated_at: '2026-05-30T12:00:00Z',
        }),
        baseCompletionRow({
          profile_id: OTHER_PROFILE_ID,
          role: 'guardian',
          status: 'pending',
        }),
        baseCompletionRow({
          profile_id: 'staff',
          role: 'staff',
          status: 'confirmed',
          updated_at: '2026-05-30T12:00:00Z',
        }),
        baseCompletionRow({
          profile_id: 'child',
          role: 'child',
          status: 'confirmed',
          updated_at: '2026-05-30T12:00:00Z',
        }),
        baseCompletionRow({
          schedule_id: 'unconfirmed-session',
          role: 'educator',
          status: 'pending',
        }),
      ]);
      const rows = await new SessionCompletionsService().listForAdmin(AUTH_USER_ID, {
        orgId: ORG_ID,
      });
      // Both occurrences are returned — the still-pending one is shown too, not
      // just the one with a confirmed recipient.
      expect(rows).toHaveLength(2);
      const confirmedOccurrence = rows.find((row) => row.scheduleId === SCHEDULE_ID)!;
      const pendingOccurrence = rows.find(
        (row) => row.scheduleId === 'unconfirmed-session',
      )!;
      expect(confirmedOccurrence.participants).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            profileId: PROFILE_ID,
            status: 'confirmed',
            rating: 5,
          }),
          expect.objectContaining({
            profileId: OTHER_PROFILE_ID,
            status: 'pending',
            rating: null,
          }),
          expect.objectContaining({ profileId: 'other-tutor', status: 'pending' }),
        ]),
      );
      expect(confirmedOccurrence.participants).toHaveLength(3);
      expect(confirmedOccurrence.confirmedBy).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ status: 'pending' })]),
      );
      expect(pendingOccurrence.completionMethod).toBe('pending');
      expect(pendingOccurrence.confirmedBy).toHaveLength(0);
    });

    it('clamps month-end subtraction and caller-supplied dates', async () => {
      const { completions } = setup([]);
      await new SessionCompletionsService().listForAdmin(AUTH_USER_ID, {
        orgId: ORG_ID,
        completedSince: '2020-01-01',
        completedUntil: '2030-01-01',
      });
      expect(completions.gte).toHaveBeenCalledWith(
        'session_end_at',
        '2026-02-28T12:00:00.000Z',
      );
      expect(completions.lt).toHaveBeenCalledWith(
        'session_end_at',
        '2026-05-31T12:00:00.000Z',
      );
    });

    it('goes back further for one class, a month at a time', async () => {
      const older = {
        orgId: ORG_ID,
        learningSpaceId: '99999999-9999-4999-8999-999999999999',
        completedSince: '2020-01-01T00:00:00.000Z',
      };
      const { completions } = setup([]);
      await new SessionCompletionsService().listForAdmin(AUTH_USER_ID, {
        ...older,
        completedUntil: '2020-02-01T00:00:00.000Z',
      });
      expect(completions.eq).toHaveBeenCalledWith(
        'learning_space_id',
        older.learningSpaceId,
      );
      expect(completions.gte).toHaveBeenLastCalledWith(
        'session_end_at',
        older.completedSince,
      );
      await new SessionCompletionsService().listForAdmin(AUTH_USER_ID, {
        ...older,
        completedUntil: '2026-05-01T00:00:00.000Z',
      });
      expect(completions.gte).toHaveBeenLastCalledWith(
        'session_end_at',
        '2026-02-28T12:00:00.000Z',
      );
    });

    it('returns no rows for a month entirely outside the allowed window', async () => {
      const { completions } = setup([]);
      expect(
        await new SessionCompletionsService().listForAdmin(AUTH_USER_ID, {
          orgId: ORG_ID,
          completedSince: '2020-01-01',
          completedUntil: '2020-02-01',
        }),
      ).toEqual([]);
      expect(completions.select).not.toHaveBeenCalled();
    });

    it.each([
      { completedSince: 'invalid' },
      { completedUntil: 'invalid' },
      { completedSince: '2026-05-01', completedUntil: '2026-04-01' },
    ])('rejects invalid dates: %j', async (range) => {
      setup([]);
      await expect(
        new SessionCompletionsService().listForAdmin(AUTH_USER_ID, {
          orgId: ORG_ID,
          ...range,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('reads beyond the first database page without splitting occurrence recipients', async () => {
      const confirmed = baseCompletionRow({
        role: 'educator',
        status: 'confirmed',
        updated_at: '2026-05-30T12:00:00Z',
      });
      const { completions } = setup([]);
      completions.returns
        .mockResolvedValueOnce({ data: Array.from({ length: 500 }, () => confirmed) })
        .mockResolvedValueOnce({
          data: [
            baseCompletionRow({
              profile_id: OTHER_PROFILE_ID,
              role: 'guardian',
              status: 'pending',
            }),
          ],
        });
      const rows = await new SessionCompletionsService().listForAdmin(AUTH_USER_ID, {
        orgId: ORG_ID,
      });
      expect(completions.range).toHaveBeenNthCalledWith(2, 500, 999);
      expect(rows).toHaveLength(1);
      expect(rows[0].participants).toContainEqual(
        expect.objectContaining({ profileId: OTHER_PROFILE_ID, status: 'pending' }),
      );
    });
  });

  describe('adminConfirm', () => {
    const OCCURRENCE_KEY = '2030-03-06T10:00:00.000Z';
    const OTHER_COMPLETION_ID = '00000000-0000-4000-8000-00000000000a';

    function setup(input: {
      rows: ReturnType<typeof baseCompletionRow>[];
      roleRow?: { role_key: string } | null;
      primaryRoleRow?: { id: string } | null;
      staffProfileRow?: { id: string } | null;
    }) {
      let accountCalls = 0;
      const accountChain = makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
      const primaryRoleChain = makeChain({
        data:
          input.primaryRoleRow === undefined ? { id: ACCOUNT_ID } : input.primaryRoleRow,
      });
      const roleChain = makeChain({
        data: input.roleRow === undefined ? { role_key: 'admin' } : input.roleRow,
      });
      const selectChain = makeChain({ data: input.rows });
      const updateChain: Record<string, jest.Mock> = {
        update: jest.fn(() => updateChain),
        in: jest.fn(() => updateChain),
        eq: jest.fn(() => updateChain),
        select: jest.fn(() => updateChain),
        returns: jest.fn(async () => ({
          data: input.rows
            .filter(
              (row) =>
                row.status === 'pending' ||
                row.status === 'auto_confirmed' ||
                row.status === 'disputed',
            )
            .map((row) => ({ id: row.id as string })),
          error: null,
        })),
      };
      const profileChain = makeChain({
        data:
          input.staffProfileRow === undefined
            ? { id: PROFILE_ID }
            : input.staffProfileRow,
      });
      const activityFeedSelectChain = makeChain({ data: [] });
      const activityFeedUpdateChain: Record<string, jest.Mock> = {
        update: jest.fn(() => activityFeedUpdateChain),
        eq: jest.fn(() => activityFeedUpdateChain),
        in: jest.fn(() => activityFeedUpdateChain),
      };

      const from = jest.fn((table: string) => {
        if (table === 'accounts') {
          accountCalls += 1;
          // 1st: resolveAccount. 2nd: assertAdminAccess primary_role check.
          return accountCalls === 1 ? accountChain : primaryRoleChain;
        }
        if (table === 'user_roles') return roleChain;
        if (table === 'class_session_completions') {
          return {
            select: jest.fn(() => selectChain),
            update: updateChain.update,
          };
        }
        if (table === 'profiles') return profileChain;
        if (table === 'activity_feed_items') {
          return {
            select: jest.fn(() => activityFeedSelectChain),
            update: activityFeedUpdateChain.update,
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      });
      createSupabaseServiceClientMock.mockReturnValue({ from } as never);
      return { from, selectChain, updateChain };
    }

    it('confirms every pending/auto_confirmed row and stamps the staff profile as updated_by', async () => {
      const rows = [
        baseCompletionRow({ id: COMPLETION_ID, role: 'educator', status: 'pending' }),
        baseCompletionRow({
          id: OTHER_COMPLETION_ID,
          role: 'guardian',
          status: 'auto_confirmed',
        }),
      ];
      const { updateChain } = setup({ rows });

      const result = await new SessionCompletionsService().adminConfirm(AUTH_USER_ID, {
        orgId: ORG_ID,
        scheduleId: SCHEDULE_ID,
        occurrenceKey: OCCURRENCE_KEY,
      });

      expect(result).toEqual({ success: true, confirmedCount: 2 });
      expect(updateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'confirmed', updated_by: PROFILE_ID }),
      );
      expect(updateChain.in).toHaveBeenCalledWith('id', [
        COMPLETION_ID,
        OTHER_COMPLETION_ID,
      ]);
    });

    it('is a no-op success once every row is already confirmed', async () => {
      const rows = [baseCompletionRow({ status: 'confirmed' })];
      setup({ rows });

      const result = await new SessionCompletionsService().adminConfirm(AUTH_USER_ID, {
        orgId: ORG_ID,
        scheduleId: SCHEDULE_ID,
        occurrenceKey: OCCURRENCE_KEY,
      });

      expect(result).toEqual({ success: true, alreadyResolved: true, confirmedCount: 0 });
    });

    it('defaults verifiedMinutes to the scheduled duration when omitted', async () => {
      const rows = [baseCompletionRow({ status: 'pending' })];
      const { updateChain } = setup({ rows });

      await new SessionCompletionsService().adminConfirm(AUTH_USER_ID, {
        orgId: ORG_ID,
        scheduleId: SCHEDULE_ID,
        occurrenceKey: OCCURRENCE_KEY,
      });

      expect(updateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({ verified_minutes: 60, verification_note: null }),
      );
    });

    it('rejects a verifiedMinutes override without a note', async () => {
      const rows = [baseCompletionRow({ status: 'pending' })];
      setup({ rows });

      await expect(
        new SessionCompletionsService().adminConfirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          scheduleId: SCHEDULE_ID,
          occurrenceKey: OCCURRENCE_KEY,
          verifiedMinutes: 30,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('accepts a verifiedMinutes override with a note', async () => {
      const rows = [baseCompletionRow({ status: 'pending' })];
      const { updateChain } = setup({ rows });

      const result = await new SessionCompletionsService().adminConfirm(AUTH_USER_ID, {
        orgId: ORG_ID,
        scheduleId: SCHEDULE_ID,
        occurrenceKey: OCCURRENCE_KEY,
        verifiedMinutes: 30,
        verificationNote: 'Teacher had an emergency partway through.',
      });

      expect(result).toEqual({ success: true, confirmedCount: 1 });
      expect(updateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({
          verified_minutes: 30,
          verification_note: 'Teacher had an emergency partway through.',
        }),
      );
    });

    it('resolves an open dispute by confirming it with a verified partial duration', async () => {
      const rows = [
        baseCompletionRow({
          status: 'disputed',
          dispute_category: 'other',
          dispute_reason: 'Not completed full 1h',
        }),
      ];
      const { updateChain } = setup({ rows });

      const result = await new SessionCompletionsService().adminConfirm(AUTH_USER_ID, {
        orgId: ORG_ID,
        scheduleId: SCHEDULE_ID,
        occurrenceKey: OCCURRENCE_KEY,
        verifiedMinutes: 30,
        verificationNote: 'Student had an emergency partway through.',
      });

      expect(result).toEqual({ success: true, confirmedCount: 1 });
      expect(updateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'confirmed', verified_minutes: 30 }),
      );
      expect(updateChain.in).toHaveBeenCalledWith('id', [COMPLETION_ID]);
    });

    it('rejects a caller without the attendance permission', async () => {
      jest.mocked(requireOrgPermissionOn).mockRejectedValueOnce(new ForbiddenException());
      setup({ rows: [], roleRow: null, primaryRoleRow: null });

      await expect(
        new SessionCompletionsService().adminConfirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          scheduleId: SCHEDULE_ID,
          occurrenceKey: OCCURRENCE_KEY,
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(requireOrgPermissionOn).toHaveBeenCalledWith(
        AUTH_USER_ID,
        ORG_ID,
        'classrooms.attendance',
        { scheduleId: SCHEDULE_ID },
      );
    });

    it('rejects when the occurrence has no completion rows', async () => {
      setup({ rows: [] });

      await expect(
        new SessionCompletionsService().adminConfirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          scheduleId: SCHEDULE_ID,
          occurrenceKey: OCCURRENCE_KEY,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects an invalid scheduleId before querying', async () => {
      const { from } = setup({ rows: [] });

      await expect(
        new SessionCompletionsService().adminConfirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          scheduleId: 'not-a-uuid',
          occurrenceKey: OCCURRENCE_KEY,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(from).not.toHaveBeenCalled();
    });
  });

  describe('adminUndoConfirm', () => {
    const OCCURRENCE_KEY = '2030-03-06T10:00:00.000Z';

    beforeEach(() =>
      jest.useFakeTimers().setSystemTime(new Date('2026-05-31T12:01:00.000Z')),
    );
    afterEach(() => jest.useRealTimers());

    function setup(input: {
      rows: ReturnType<typeof baseCompletionRow>[];
      roleRow?: { role_key: string } | null;
      primaryRoleRow?: { id: string } | null;
      staffProfileRow?: { id: string } | null;
    }) {
      let accountCalls = 0;
      const accountChain = makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
      const primaryRoleChain = makeChain({
        data:
          input.primaryRoleRow === undefined ? { id: ACCOUNT_ID } : input.primaryRoleRow,
      });
      const roleChain = makeChain({
        data: input.roleRow === undefined ? { role_key: 'admin' } : input.roleRow,
      });
      const selectChain = makeChain({ data: input.rows });
      // Mirrors the service's own undo-eligibility filter, simulating that only
      // matching rows are actually updated by the (mocked) database.
      const staffId =
        (input.staffProfileRow === undefined ? PROFILE_ID : input.staffProfileRow?.id) ??
        ACCOUNT_ID;
      const undoableRows = input.rows.filter((row) => {
        if (row.status !== 'confirmed') return false;
        if (row.updated_by !== staffId || row.profile_id === staffId) return false;
        if (row.rating !== null && row.rating !== undefined) return false;
        const resolvedAtMs = row.resolved_at
          ? new Date(row.resolved_at as string).getTime()
          : NaN;
        return Number.isFinite(resolvedAtMs) && Date.now() - resolvedAtMs <= 60_000;
      });
      const pendingUndoableIds = undoableRows
        .filter((row) => !row.dispute_category)
        .map((row) => row.id as string);
      const disputedUndoableIds = undoableRows
        .filter((row) => row.dispute_category)
        .map((row) => row.id as string);
      // adminUndoConfirm issues one bulk update for pending-restore rows and one
      // per-row update per disputed-restore row (see its own resolved_at). Each
      // disputed-branch call is distinguished from the pending one by its
      // `status: 'disputed'` payload, and consumes the next id from
      // disputedUndoableIds in call order (matching Promise.all's map order).
      let disputedReturnIndex = 0;
      const updateChain: Record<string, jest.Mock> = {
        update: jest.fn(() => updateChain),
        in: jest.fn(() => updateChain),
        eq: jest.fn(() => updateChain),
        select: jest.fn(() => updateChain),
        returns: jest.fn(async () => {
          const calls = updateChain.update.mock.calls;
          const payload = calls[calls.length - 1]?.[0] as { status?: string } | undefined;
          if (payload?.status === 'disputed') {
            const id = disputedUndoableIds[disputedReturnIndex];
            disputedReturnIndex += 1;
            return { data: id ? [{ id }] : [], error: null };
          }
          return { data: pendingUndoableIds.map((id) => ({ id })), error: null };
        }),
      };
      const profileChain = makeChain({
        data:
          input.staffProfileRow === undefined
            ? { id: PROFILE_ID }
            : input.staffProfileRow,
      });

      const from = jest.fn((table: string) => {
        if (table === 'accounts') {
          accountCalls += 1;
          return accountCalls === 1 ? accountChain : primaryRoleChain;
        }
        if (table === 'user_roles') return roleChain;
        if (table === 'profiles') return profileChain;
        if (table === 'class_session_completions') {
          return {
            select: jest.fn(() => selectChain),
            update: updateChain.update,
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      });
      createSupabaseServiceClientMock.mockReturnValue({ from } as never);
      return { from, selectChain, updateChain };
    }

    it('reverts a staff-confirmed row within the undo window back to pending', async () => {
      const rows = [
        baseCompletionRow({
          id: COMPLETION_ID,
          profile_id: OTHER_PROFILE_ID,
          role: 'educator',
          status: 'confirmed',
          updated_by: PROFILE_ID,
          resolved_at: '2026-05-31T12:00:30.000Z',
        }),
      ];
      const { updateChain } = setup({ rows });

      const result = await new SessionCompletionsService().adminUndoConfirm(
        AUTH_USER_ID,
        {
          orgId: ORG_ID,
          scheduleId: SCHEDULE_ID,
          occurrenceKey: OCCURRENCE_KEY,
        },
      );

      expect(result).toEqual({ success: true, undoneCount: 1 });
      expect(updateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'pending',
          updated_by: PROFILE_ID,
          verified_minutes: null,
          verification_note: null,
        }),
      );
      expect(updateChain.in).toHaveBeenCalledWith('id', [COMPLETION_ID]);
    });

    it('restores a dispute-resolution confirm back to disputed, not pending', async () => {
      const rows = [
        baseCompletionRow({
          id: COMPLETION_ID,
          profile_id: OTHER_PROFILE_ID,
          role: 'educator',
          status: 'confirmed',
          updated_by: PROFILE_ID,
          resolved_at: '2026-05-31T12:00:30.000Z',
          dispute_category: 'other',
          dispute_reason: 'Not completed full 1h',
          disputed_at: '2026-05-31T11:00:00.000Z',
        }),
      ];
      const { updateChain } = setup({ rows });

      const result = await new SessionCompletionsService().adminUndoConfirm(
        AUTH_USER_ID,
        {
          orgId: ORG_ID,
          scheduleId: SCHEDULE_ID,
          occurrenceKey: OCCURRENCE_KEY,
        },
      );

      expect(result).toEqual({ success: true, undoneCount: 1 });
      expect(updateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'disputed',
          resolved_at: '2026-05-31T11:00:00.000Z',
          verified_minutes: null,
          verification_note: null,
        }),
      );
    });

    it('rejects once the undo window has expired', async () => {
      const rows = [
        baseCompletionRow({
          profile_id: OTHER_PROFILE_ID,
          role: 'educator',
          status: 'confirmed',
          updated_by: PROFILE_ID,
          resolved_at: '2026-05-31T11:00:00.000Z',
        }),
      ];
      setup({ rows });

      await expect(
        new SessionCompletionsService().adminUndoConfirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          scheduleId: SCHEDULE_ID,
          occurrenceKey: OCCURRENCE_KEY,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('never undoes a participant’s own self-confirm or another staff member’s override', async () => {
      const rows = [
        baseCompletionRow({
          id: COMPLETION_ID,
          profile_id: OTHER_PROFILE_ID,
          role: 'educator',
          status: 'confirmed',
          updated_by: OTHER_PROFILE_ID,
          resolved_at: '2026-05-31T12:00:30.000Z',
        }),
      ];
      setup({ rows });

      await expect(
        new SessionCompletionsService().adminUndoConfirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          scheduleId: SCHEDULE_ID,
          occurrenceKey: OCCURRENCE_KEY,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a caller without the attendance permission', async () => {
      jest.mocked(requireOrgPermissionOn).mockRejectedValueOnce(new ForbiddenException());
      setup({ rows: [], roleRow: null, primaryRoleRow: null });

      await expect(
        new SessionCompletionsService().adminUndoConfirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          scheduleId: SCHEDULE_ID,
          occurrenceKey: OCCURRENCE_KEY,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects when the occurrence has no completion rows', async () => {
      setup({ rows: [] });

      await expect(
        new SessionCompletionsService().adminUndoConfirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          scheduleId: SCHEDULE_ID,
          occurrenceKey: OCCURRENCE_KEY,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects an invalid scheduleId before querying', async () => {
      const { from } = setup({ rows: [] });

      await expect(
        new SessionCompletionsService().adminUndoConfirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          scheduleId: 'not-a-uuid',
          occurrenceKey: OCCURRENCE_KEY,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(from).not.toHaveBeenCalled();
    });
  });

  describe('adminDeleteSubmission', () => {
    const occurrenceKey = new Date(Date.now() - 86_400_000).toISOString();
    function setup({ decided = true, billed = true, permissions = [] as string[] }) {
      jest.mocked(requireOrgPermissionOn).mockResolvedValueOnce({ permissions } as never);
      const completions = {
        ...makeChain({ data: [{ id: COMPLETION_ID }] }),
      } as Record<string, jest.Mock>;
      completions.update = jest.fn(() => completions);
      for (const key of ['eq', 'is', 'select'])
        completions[key] = jest.fn(() => completions);
      const tables: Record<string, unknown> = {
        accounts: makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } }),
        profiles: makeChain({ data: { id: PROFILE_ID } }),
        class_schedules: makeChain({ data: { source_learning_space_id: CHANNEL_ID } }),
        tutoring_enrollments: makeChain({ data: billed ? [{ id: 'enrollment' }] : [] }),
        lesson_billing_resolutions: makeChain({ data: decided ? { id: 'd' } : null }),
        class_session_completions: completions,
      };
      createSupabaseServiceClientMock.mockReturnValue({
        from: jest.fn((table: string) => tables[table]),
      } as never);
      const remove = (profileId?: string) =>
        new SessionCompletionsService().adminDeleteSubmission(AUTH_USER_ID, {
          orgId: ORG_ID,
          scheduleId: SCHEDULE_ID,
          occurrenceKey,
          profileId,
        });
      return { remove, completions, tables };
    }

    it.each([
      ['the whole session', undefined],
      ['one answer', PROFILE_ID],
    ])('keeps %s once decided, without Approve attendance', async (_, profileId) => {
      const { remove, completions, tables } = setup({
        permissions: ['classrooms.attendance'],
      });
      await expect(remove(profileId)).rejects.toThrow(ForbiddenException);
      expect(completions.update).not.toHaveBeenCalled();
      expect(
        (tables.lesson_billing_resolutions as Record<string, jest.Mock>).eq,
      ).toHaveBeenCalledWith('occurrence_key', occurrenceKey);
    });

    it.each([
      ['by an approver', { permissions: ['classrooms.approve_attendance'] }],
      ['before anyone decided', { decided: false }],
      ['when nobody is billed', { billed: false }],
    ])('deletes %s', async (_, state) => {
      const { remove, completions } = setup(state);
      await expect(remove()).resolves.toEqual({ success: true, deletedCount: 1 });
      expect(completions.update).toHaveBeenCalled();
    });
  });

  describe('listForProfile', () => {
    it('returns a bounded cursor page from the consolidated source', async () => {
      const first = { ...baseCompletionRow(), order_key: '2030-03-06T11:00:00.000Z' };
      const second = {
        ...baseCompletionRow({
          id: '00000000-0000-4000-8000-000000000008',
          session_end_at: '2030-03-05T11:00:00.000Z',
        }),
        order_key: '2030-03-05T11:00:00.000Z',
      };
      const { rpc } = makeSupabase({
        completionRow: null,
        rpcRows: [first, second],
      });
      const service = new SessionCompletionsService();

      const result = await service.listForProfile(AUTH_USER_ID, {
        orgId: ORG_ID,
        profileId: PROFILE_ID,
        limit: 1.9,
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        id: COMPLETION_ID,
        scheduleId: SCHEDULE_ID,
        status: 'pending',
      });
      expect(result.nextCursor).toEqual(expect.any(String));
      expect(rpc).toHaveBeenCalledWith('list_class_session_completions_for_profile', {
        p_org_id: ORG_ID,
        p_profile_id: PROFILE_ID,
        p_limit: 2,
        p_cursor_order_key: null,
        p_cursor_id: null,
      });
    });

    it('rejects a cursor with invalid timestamp and identifier values', async () => {
      const { rpc } = makeSupabase({ completionRow: null });
      const service = new SessionCompletionsService();
      const cursor = Buffer.from(
        JSON.stringify({ orderKey: 'not-a-date', id: 'not-a-uuid' }),
        'utf8',
      ).toString('base64url');

      await expect(
        service.listForProfile(AUTH_USER_ID, {
          orgId: ORG_ID,
          profileId: PROFILE_ID,
          cursor,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(rpc).not.toHaveBeenCalled();
    });
  });

  describe('getCompletionSummaryForProfile', () => {
    // A chainable, awaitable stand-in for a PostgREST head:count query.
    function makeCountChain(count: number) {
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'is', 'in', 'gte', 'lt']) {
        chain[method] = jest.fn(() => chain);
      }
      chain.then = (resolve: (value: { count: number; error: null }) => unknown) =>
        Promise.resolve({ count, error: null }).then(resolve);
      return chain;
    }

    function makeSummarySupabase(input: {
      completedCount: number;
      pendingCount: number;
      profileRow?: Record<string, unknown> | null;
      familyLinkRow?: Record<string, unknown> | null;
    }) {
      const accountChain = makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
      const profileChain = makeChain({
        data:
          input.profileRow === undefined
            ? { id: PROFILE_ID, account_id: ACCOUNT_ID, org_id: ORG_ID, kind: 'child' }
            : input.profileRow,
      });
      const familyLinkChain = makeChain({ data: input.familyLinkRow ?? null });

      let completionsSelectCalls = 0;
      const completionChains: Array<Record<string, unknown>> = [];
      const from = jest.fn((table: string) => {
        if (table === 'accounts') return accountChain;
        if (table === 'profiles') return profileChain;
        if (table === 'family_links') return familyLinkChain;
        if (table === 'class_session_completions') {
          return {
            // 1st select() builds the "completed" count query, 2nd the "pending" one.
            select: jest.fn(() => {
              completionsSelectCalls += 1;
              const chain = makeCountChain(
                completionsSelectCalls === 1 ? input.completedCount : input.pendingCount,
              );
              completionChains.push(chain);
              return chain;
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      });

      createSupabaseServiceClientMock.mockReturnValue({ from } as never);
      return { from, completionChains };
    }

    it('returns exact confirmed and pending counts, not a page slice', async () => {
      makeSummarySupabase({ completedCount: 137, pendingCount: 4 });
      const service = new SessionCompletionsService();

      const result = await service.getCompletionSummaryForProfile(AUTH_USER_ID, {
        orgId: ORG_ID,
        profileId: PROFILE_ID,
        completedSince: '2026-03-01T00:00:00.000Z',
        completedUntil: '2026-04-01T00:00:00.000Z',
      });

      expect(result).toEqual({ completed: 137, pending: 4 });
    });

    it('bounds the pending count to the same session_end_at window as completed', async () => {
      const { completionChains } = makeSummarySupabase({
        completedCount: 1,
        pendingCount: 1,
      });
      const service = new SessionCompletionsService();

      await service.getCompletionSummaryForProfile(AUTH_USER_ID, {
        orgId: ORG_ID,
        profileId: PROFILE_ID,
        completedSince: '2026-03-01T00:00:00.000Z',
        completedUntil: '2026-04-01T00:00:00.000Z',
      });

      const [completedChain, pendingChain] = completionChains;
      expect(completedChain.gte).toHaveBeenCalledWith(
        'session_end_at',
        '2026-03-01T00:00:00.000Z',
      );
      expect(completedChain.lt).toHaveBeenCalledWith(
        'session_end_at',
        '2026-04-01T00:00:00.000Z',
      );
      expect(pendingChain.gte).toHaveBeenCalledWith(
        'session_end_at',
        '2026-03-01T00:00:00.000Z',
      );
      expect(pendingChain.lt).toHaveBeenCalledWith(
        'session_end_at',
        '2026-04-01T00:00:00.000Z',
      );
    });

    it('rejects an invalid profileId before querying', async () => {
      const { from } = makeSummarySupabase({ completedCount: 0, pendingCount: 0 });
      const service = new SessionCompletionsService();

      await expect(
        service.getCompletionSummaryForProfile(AUTH_USER_ID, {
          orgId: ORG_ID,
          profileId: 'not-a-uuid',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(from).not.toHaveBeenCalled();
    });

    it('rejects a profile the requesting account may not act for', async () => {
      makeSummarySupabase({
        completedCount: 0,
        pendingCount: 0,
        profileRow: {
          id: OTHER_PROFILE_ID,
          account_id: OTHER_ACCOUNT_ID,
          org_id: ORG_ID,
          kind: 'child',
        },
        familyLinkRow: null,
      });
      const service = new SessionCompletionsService();

      await expect(
        service.getCompletionSummaryForProfile(AUTH_USER_ID, {
          orgId: ORG_ID,
          profileId: OTHER_PROFILE_ID,
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('listHistoryForProfile', () => {
    function historyRow(id: string, sessionEndAt: string, status = 'confirmed') {
      return {
        id,
        org_id: ORG_ID,
        schedule_id: SCHEDULE_ID,
        occurrence_key: sessionEndAt,
        profile_id: PROFILE_ID,
        role: 'student',
        status,
        reschedule_requested: false,
        session_title: 'Algebra',
        student_name: 'Sam',
        channel_id: CHANNEL_ID,
        session_end_at: sessionEndAt,
        expires_at: sessionEndAt,
      };
    }

    function makeHistorySupabase(input: {
      rows: Array<Record<string, unknown>>;
      profileRow?: Record<string, unknown> | null;
    }) {
      const accountChain = makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
      const profileChain = makeChain({
        data:
          input.profileRow === undefined
            ? { id: PROFILE_ID, account_id: ACCOUNT_ID, org_id: ORG_ID, kind: 'child' }
            : input.profileRow,
      });
      const familyLinkChain = makeChain({ data: null });
      const historyChain = makeChain({ data: input.rows, error: null }) as Record<
        string,
        jest.Mock
      >;
      historyChain.or = jest.fn(() => historyChain);
      const from = jest.fn((table: string) => {
        if (table === 'accounts') return accountChain;
        if (table === 'profiles') return profileChain;
        if (table === 'family_links') return familyLinkChain;
        if (table === 'class_session_completions') return historyChain;
        throw new Error(`Unexpected table: ${table}`);
      });
      createSupabaseServiceClientMock.mockReturnValue({ from } as never);
      return { from, historyChain };
    }

    const ROW_A = '00000000-0000-4000-8000-0000000000a1';
    const ROW_B = '00000000-0000-4000-8000-0000000000b2';
    const ROW_C = '00000000-0000-4000-8000-0000000000c3';

    it('filters completed rows to the requested session_end_at window, newest first', async () => {
      const { historyChain } = makeHistorySupabase({
        rows: [historyRow(ROW_A, '2026-03-20T10:00:00.000Z')],
      });
      const service = new SessionCompletionsService();

      const result = await service.listHistoryForProfile(AUTH_USER_ID, {
        orgId: ORG_ID,
        profileId: PROFILE_ID,
        status: 'completed',
        completedSince: '2026-03-01T00:00:00.000Z',
        completedUntil: '2026-04-01T00:00:00.000Z',
      });

      expect(historyChain.in).toHaveBeenCalledWith('status', [
        'confirmed',
        'auto_confirmed',
      ]);
      expect(historyChain.gte).toHaveBeenCalledWith(
        'session_end_at',
        '2026-03-01T00:00:00.000Z',
      );
      expect(historyChain.lt).toHaveBeenCalledWith(
        'session_end_at',
        '2026-04-01T00:00:00.000Z',
      );
      expect(historyChain.order).toHaveBeenNthCalledWith(1, 'session_end_at', {
        ascending: false,
      });
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        id: ROW_A,
        sessionTitle: 'Algebra',
        studentName: 'Sam',
      });
      expect(result.nextCursor).toBeNull();
    });

    it('reports who confirmed each row and any open report', async () => {
      makeHistorySupabase({
        rows: [
          {
            ...historyRow(ROW_A, '2026-03-20T10:00:00.000Z'),
            confirmed_by: '00000000-0000-4000-8000-0000000000f1',
            reported_at: '2026-03-21T10:00:00.000Z',
            report_category: 'did_not_happen',
            report_reason: 'Tutor never joined',
          },
          {
            ...historyRow(ROW_B, '2026-03-19T10:00:00.000Z'),
            confirmed_by: PROFILE_ID,
          },
          historyRow(ROW_C, '2026-03-18T10:00:00.000Z', 'auto_confirmed'),
        ],
      });

      const result = await new SessionCompletionsService().listHistoryForProfile(
        AUTH_USER_ID,
        { orgId: ORG_ID, profileId: PROFILE_ID, status: 'completed' },
      );

      expect(result.items.map((item) => item.confirmedBy)).toEqual([
        'staff',
        'self',
        'system',
      ]);
      expect(result.items[0].report).toEqual({
        category: 'did_not_happen',
        reason: 'Tutor never joined',
        reportedAt: '2026-03-21T10:00:00.000Z',
      });
      expect(result.items[1].report).toBeNull();
    });

    it('filters pending rows by status', async () => {
      const { historyChain } = makeHistorySupabase({ rows: [] });
      const service = new SessionCompletionsService();

      await service.listHistoryForProfile(AUTH_USER_ID, {
        orgId: ORG_ID,
        profileId: PROFILE_ID,
        status: 'pending',
      });

      expect(historyChain.eq).toHaveBeenCalledWith('status', 'pending');
      expect(historyChain.in).not.toHaveBeenCalledWith('status', expect.anything());
    });

    it('returns a cursor when more rows exist and resumes from it', async () => {
      const { historyChain } = makeHistorySupabase({
        rows: [
          historyRow(ROW_A, '2026-03-20T10:00:00.000Z'),
          historyRow(ROW_B, '2026-03-19T10:00:00.000Z'),
          historyRow(ROW_C, '2026-03-18T10:00:00.000Z'),
        ],
      });
      const service = new SessionCompletionsService();

      const first = await service.listHistoryForProfile(AUTH_USER_ID, {
        orgId: ORG_ID,
        profileId: PROFILE_ID,
        status: 'completed',
        limit: 2,
      });

      expect(historyChain.limit).toHaveBeenCalledWith(3);
      expect(first.items.map((item) => item.id)).toEqual([ROW_A, ROW_B]);
      expect(first.nextCursor).toEqual(expect.any(String));

      await service.listHistoryForProfile(AUTH_USER_ID, {
        orgId: ORG_ID,
        profileId: PROFILE_ID,
        status: 'completed',
        cursor: first.nextCursor,
        limit: 2,
      });

      expect(historyChain.or).toHaveBeenCalledWith(
        `session_end_at.lt."2026-03-19T10:00:00.000Z",and(session_end_at.eq."2026-03-19T10:00:00.000Z",id.lt.${ROW_B})`,
      );
    });

    it('rejects an unknown status before querying', async () => {
      const { from } = makeHistorySupabase({ rows: [] });
      const service = new SessionCompletionsService();

      await expect(
        service.listHistoryForProfile(AUTH_USER_ID, {
          orgId: ORG_ID,
          profileId: PROFILE_ID,
          status: 'disputed' as never,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(from).not.toHaveBeenCalled();
    });

    it('rejects a profile the requesting account may not act for', async () => {
      makeHistorySupabase({
        rows: [],
        profileRow: {
          id: OTHER_PROFILE_ID,
          account_id: OTHER_ACCOUNT_ID,
          org_id: ORG_ID,
          kind: 'child',
        },
      });
      const service = new SessionCompletionsService();

      await expect(
        service.listHistoryForProfile(AUTH_USER_ID, {
          orgId: ORG_ID,
          profileId: OTHER_PROFILE_ID,
          status: 'completed',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('getOrgCompletionSummary', () => {
    function makeOrgSummarySupabase(input: {
      summaryRows?: Array<{ completed: number; pending: number }>;
      roleRow?: { role_key: string } | null;
      primaryRoleRow?: { id: string } | null;
    }) {
      const accountChain = makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
      const roleChain = makeChain({
        data: input.roleRow === undefined ? { role_key: 'staff' } : input.roleRow,
      });
      const primaryRoleChain = makeChain({
        data: input.primaryRoleRow === undefined ? null : input.primaryRoleRow,
      });

      let accountCalls = 0;
      const from = jest.fn((table: string) => {
        if (table === 'accounts') {
          accountCalls += 1;
          // 1st: resolveAccount. 2nd: assertAdminAccess primary_role check.
          return accountCalls === 1 ? accountChain : primaryRoleChain;
        }
        if (table === 'user_roles') return roleChain;
        throw new Error(`Unexpected table: ${table}`);
      });

      const rpc = jest.fn(async () => ({
        data: input.summaryRows ?? [],
        error: null,
      }));

      createSupabaseServiceClientMock.mockReturnValue({ from, rpc } as never);
      return { from, rpc };
    }

    it('delegates to the org summary function and returns its counts', async () => {
      const { rpc } = makeOrgSummarySupabase({
        summaryRows: [{ completed: 2, pending: 1 }],
      });
      const service = new SessionCompletionsService();

      const result = await service.getOrgCompletionSummary(AUTH_USER_ID, {
        orgId: ORG_ID,
      });

      expect(rpc).toHaveBeenCalledWith('get_org_session_completion_summary', {
        p_org_id: ORG_ID,
        p_since: null,
        p_until: null,
      });
      expect(result).toEqual({ completed: 2, pending: 1 });
    });

    it('passes the completed-window bounds through to the function', async () => {
      const { rpc } = makeOrgSummarySupabase({
        summaryRows: [{ completed: 1, pending: 4 }],
      });
      const service = new SessionCompletionsService();

      const result = await service.getOrgCompletionSummary(AUTH_USER_ID, {
        orgId: ORG_ID,
        completedSince: '2030-03-01T00:00:00.000Z',
        completedUntil: '2030-04-01T00:00:00.000Z',
      });

      expect(rpc).toHaveBeenCalledWith('get_org_session_completion_summary', {
        p_org_id: ORG_ID,
        p_since: '2030-03-01T00:00:00.000Z',
        p_until: '2030-04-01T00:00:00.000Z',
      });
      expect(result).toEqual({ completed: 1, pending: 4 });
    });

    it('defaults to zero counts when the function returns no row', async () => {
      makeOrgSummarySupabase({ summaryRows: [] });
      const service = new SessionCompletionsService();

      const result = await service.getOrgCompletionSummary(AUTH_USER_ID, {
        orgId: ORG_ID,
      });

      expect(result).toEqual({ completed: 0, pending: 0 });
    });

    it('rejects a non-admin caller', async () => {
      makeOrgSummarySupabase({ roleRow: null, primaryRoleRow: null });
      const service = new SessionCompletionsService();

      await expect(
        service.getOrgCompletionSummary(AUTH_USER_ID, { orgId: ORG_ID }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects an invalid orgId before querying', async () => {
      const { from, rpc } = makeOrgSummarySupabase({});
      const service = new SessionCompletionsService();

      await expect(
        service.getOrgCompletionSummary(AUTH_USER_ID, { orgId: 'not-a-uuid' }),
      ).rejects.toThrow(BadRequestException);
      expect(from).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    });
  });

  describe('confirm', () => {
    it('records the participant as the confirmer', async () => {
      const { updateChain } = makeSupabase({
        completionRow: baseCompletionRow({ status: 'pending' }),
      });

      await new SessionCompletionsService().confirm(AUTH_USER_ID, {
        orgId: ORG_ID,
        sessionCompletionId: COMPLETION_ID,
      });

      expect(updateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'confirmed', confirmed_by: PROFILE_ID }),
      );
    });

    it('marks the originating notification(s) as read, single and batched alike', async () => {
      const { activityFeedItemsUpdateChain } = makeSupabase({
        completionRow: baseCompletionRow({ status: 'pending' }),
        activityFeedItems: [
          { id: 'item-single', metadata: { sessionCompletionId: COMPLETION_ID } },
          {
            id: 'item-batch',
            metadata: { sessions: [{ sessionCompletionId: COMPLETION_ID }] },
          },
          { id: 'item-unrelated', metadata: { sessionCompletionId: 'some-other-id' } },
        ],
      });
      const service = new SessionCompletionsService();

      await service.confirm(AUTH_USER_ID, {
        orgId: ORG_ID,
        sessionCompletionId: COMPLETION_ID,
      });

      expect(activityFeedItemsUpdateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({ is_read: true, read_at: expect.any(String) }),
      );
      expect(activityFeedItemsUpdateChain.in).toHaveBeenCalledWith('id', [
        'item-single',
        'item-batch',
      ]);
    });

    it('does not fail the confirm itself if marking notifications read errors', async () => {
      const { from } = makeSupabase({
        completionRow: baseCompletionRow({ status: 'pending' }),
      });
      const originalFrom = from.getMockImplementation()!;
      const erroringSelectChain: Record<string, jest.Mock> = {
        eq: jest.fn(() => erroringSelectChain),
        is: jest.fn(() => erroringSelectChain),
        in: jest.fn(() => erroringSelectChain),
        returns: jest.fn(async () => ({ data: null, error: { message: 'boom' } })),
      };
      from.mockImplementation((table: string) => {
        if (table === 'activity_feed_items') {
          return { select: jest.fn(() => erroringSelectChain) };
        }
        return originalFrom(table);
      });
      const service = new SessionCompletionsService();

      const result = await service.confirm(AUTH_USER_ID, {
        orgId: ORG_ID,
        sessionCompletionId: COMPLETION_ID,
      });

      expect(result).toEqual({ success: true, feedbackEnabled: true });
    });

    it('confirms a pending row', async () => {
      makeSupabase({ completionRow: baseCompletionRow({ status: 'pending' }) });
      const service = new SessionCompletionsService();

      const result = await service.confirm(AUTH_USER_ID, {
        orgId: ORG_ID,
        sessionCompletionId: COMPLETION_ID,
      });

      expect(result).toEqual({ success: true, feedbackEnabled: true });
    });

    it.each(['confirmed', 'auto_confirmed'] as const)(
      'treats confirming an already-%s row as an idempotent success',
      async (status) => {
        makeSupabase({ completionRow: baseCompletionRow({ status }) });
        const service = new SessionCompletionsService();

        const result = await service.confirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
        });

        expect(result).toEqual({
          success: true,
          alreadyResolved: true,
          status,
          feedbackEnabled: true,
        });
      },
    );

    it('rejects confirming an already-disputed row', async () => {
      makeSupabase({ completionRow: baseCompletionRow({ status: 'disputed' }) });
      const service = new SessionCompletionsService();

      await expect(
        service.confirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it.each(['confirmed', 'auto_confirmed'] as const)(
      'treats a lost confirm race as an idempotent success when the winner %s',
      async (status) => {
        makeSupabase({
          completionRow: baseCompletionRow({ status: 'pending' }),
          updatedRow: null,
          rereadRow: baseCompletionRow({ status }),
        });
        const service = new SessionCompletionsService();

        const result = await service.confirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
        });

        expect(result).toEqual({
          success: true,
          alreadyResolved: true,
          status,
          feedbackEnabled: true,
        });
      },
    );

    it('rejects a lost confirm race when the winner disputed', async () => {
      makeSupabase({
        completionRow: baseCompletionRow({ status: 'pending' }),
        updatedRow: null,
        rereadRow: baseCompletionRow({ status: 'disputed' }),
      });
      const service = new SessionCompletionsService();

      await expect(
        service.confirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('reports a plain conflict when a lost confirm race re-reads as still pending', async () => {
      makeSupabase({
        completionRow: baseCompletionRow({ status: 'pending' }),
        updatedRow: null,
        rereadRow: baseCompletionRow({ status: 'pending' }),
      });
      const service = new SessionCompletionsService();

      await expect(
        service.confirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects when the requesting account does not own the profile and has no family link', async () => {
      makeSupabase({
        completionRow: baseCompletionRow({
          status: 'pending',
          profile_id: OTHER_PROFILE_ID,
        }),
        profileRow: {
          id: OTHER_PROFILE_ID,
          account_id: OTHER_ACCOUNT_ID,
          org_id: ORG_ID,
          kind: 'child',
        },
        familyLinkRow: null,
      });
      const service = new SessionCompletionsService();

      await expect(
        service.confirm(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('dispute', () => {
    it('rejects an invalid disputeCategory', async () => {
      makeSupabase({ completionRow: baseCompletionRow({ status: 'pending' }) });
      const service = new SessionCompletionsService();

      await expect(
        service.dispute(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
          disputeCategory: 'not_a_real_category' as never,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it.each(['confirmed', 'auto_confirmed', 'disputed'] as const)(
      'rejects disputing an already-%s row with a Conflict',
      async (status) => {
        makeSupabase({ completionRow: baseCompletionRow({ status }) });
        const service = new SessionCompletionsService();

        await expect(
          service.dispute(AUTH_USER_ID, {
            orgId: ORG_ID,
            sessionCompletionId: COMPLETION_ID,
            disputeCategory: 'technical_issue',
          }),
        ).rejects.toThrow(ConflictException);
      },
    );

    it('publishes a dispute-reported notification to staff on success', async () => {
      const { from } = makeSupabase({
        completionRow: baseCompletionRow({ status: 'pending' }),
      });
      // publishDisputeNotifications reads profiles/class_schedule_participants — extend
      // the mock to answer those too.
      let profilesCallCount = 0;
      from.mockImplementation((table: string) => {
        if (table === 'accounts')
          return {
            select: jest.fn(() =>
              makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } }),
            ),
          };
        if (table === 'class_session_completions') {
          return {
            select: jest.fn(() =>
              makeChain({ data: baseCompletionRow({ status: 'pending' }) }),
            ),
            update: jest.fn(() => makeUpdateChain().update()),
          };
        }
        if (table === 'profiles') {
          profilesCallCount += 1;
          // Call 1: resolvePermittedProfile's targetProfile fetch (.maybeSingle()).
          // Call 2: reporterProfile fetch (.maybeSingle()).
          // Call 3: staffProfiles fetch (.returns(), expects an array).
          if (profilesCallCount <= 2) {
            return makeChain({
              data: {
                id: PROFILE_ID,
                account_id: ACCOUNT_ID,
                org_id: ORG_ID,
                kind: 'child',
                display_name: 'Alex Student',
              },
            });
          }
          return makeChain({ data: [{ id: 'staff-1' }] });
        }
        if (table === 'class_schedule_participants') return makeChain({ data: [] });
        throw new Error(`Unexpected table: ${table}`);
      });
      const service = new SessionCompletionsService();

      await service.dispute(AUTH_USER_ID, {
        orgId: ORG_ID,
        sessionCompletionId: COMPLETION_ID,
        disputeCategory: 'teacher_absent',
        disputeReason: 'No one joined',
      });

      expect(publishActivityEventMock).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'session.completion.dispute_reported' }),
      );
    });
  });

  describe('report', () => {
    const STAFF_PROFILE_ID = '00000000-0000-4000-8000-0000000000f1';

    // report() also runs publishDisputeNotifications, which reads the reporter,
    // the schedule's educators and the org's staff.
    function makeReportSupabase(row: Record<string, unknown>) {
      const updateChain = makeUpdateChain();
      let profilesCallCount = 0;
      const from = jest.fn((table: string) => {
        if (table === 'accounts') {
          return makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
        }
        if (table === 'class_session_completions') {
          return {
            select: jest.fn(() => makeChain({ data: row })),
            update: updateChain.update,
          };
        }
        if (table === 'profiles') {
          profilesCallCount += 1;
          if (profilesCallCount <= 2) {
            return makeChain({
              data: {
                id: PROFILE_ID,
                account_id: ACCOUNT_ID,
                org_id: ORG_ID,
                kind: 'child',
                display_name: 'Alex Student',
              },
            });
          }
          return makeChain({ data: [{ id: 'staff-1' }] });
        }
        if (table === 'class_schedule_participants') return makeChain({ data: [] });
        throw new Error(`Unexpected table: ${table}`);
      });
      createSupabaseServiceClientMock.mockReturnValue({ from } as never);
      return { updateChain };
    }

    it('flags a staff-confirmed session for review without changing its status', async () => {
      const { updateChain } = makeReportSupabase(
        baseCompletionRow({ status: 'confirmed', confirmed_by: STAFF_PROFILE_ID }),
      );

      await new SessionCompletionsService().report(AUTH_USER_ID, {
        orgId: ORG_ID,
        sessionCompletionId: COMPLETION_ID,
        reportCategory: 'did_not_happen',
        reportReason: '  We never met  ',
      });

      const patch = updateChain.update.mock.calls[0][0] as Record<string, unknown>;
      expect(patch).toMatchObject({
        report_category: 'did_not_happen',
        report_reason: 'We never met',
        reported_at: expect.any(String),
      });
      expect(patch).not.toHaveProperty('status');
      expect(updateChain.is).toHaveBeenCalledWith('reported_at', null);
      expect(publishActivityEventMock).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'session.completion.dispute_reported',
          payload: expect.objectContaining({ reportKind: 'wrongly_completed' }),
          dedupeKey: expect.stringMatching(/^completion-report:/),
        }),
      );
    });

    it('accepts an auto-confirmed session', async () => {
      const { updateChain } = makeReportSupabase(
        baseCompletionRow({ status: 'auto_confirmed' }),
      );

      await expect(
        new SessionCompletionsService().report(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
          reportCategory: 'teacher_absent',
        }),
      ).resolves.toEqual({ success: true });
      expect(updateChain.update).toHaveBeenCalled();
    });

    it.each([
      ['self-confirmed', { status: 'confirmed', confirmed_by: PROFILE_ID }],
      ['legacy self-confirmed', { status: 'confirmed', confirmed_by: null }],
      ['pending', { status: 'pending' }],
      ['disputed', { status: 'disputed' }],
      [
        'already reported',
        {
          status: 'auto_confirmed',
          reported_at: '2030-03-07T10:00:00.000Z',
          report_category: 'other',
        },
      ],
    ])('rejects a %s session with a Conflict', async (_label, overrides) => {
      const { updateChain } = makeReportSupabase(baseCompletionRow(overrides));

      await expect(
        new SessionCompletionsService().report(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
          reportCategory: 'other',
        }),
      ).rejects.toThrow(ConflictException);
      expect(updateChain.update).not.toHaveBeenCalled();
      expect(publishActivityEventMock).not.toHaveBeenCalled();
    });

    it('rejects an invalid reportCategory', async () => {
      makeReportSupabase(baseCompletionRow({ status: 'auto_confirmed' }));

      await expect(
        new SessionCompletionsService().report(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
          reportCategory: 'nope' as never,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('listChannelCompletionStates', () => {
    function makeChannelSupabase(input: {
      profileRows?: Array<{ id: string }> | null;
      membershipRow?: { id: string } | null;
      completionRows?: Array<{
        schedule_id: string;
        occurrence_key: string;
        status: string;
      }>;
    }) {
      const accountChain = makeChain({ data: { id: ACCOUNT_ID, org_id: ORG_ID } });
      const profilesChain = makeChain({
        data: input.profileRows === undefined ? [{ id: PROFILE_ID }] : input.profileRows,
      });
      const membershipChain = makeChain({
        data:
          input.membershipRow === undefined ? { id: 'member-1' } : input.membershipRow,
      });
      const completionsChain = makeChain({ data: input.completionRows ?? [] });

      const from = jest.fn((table: string) => {
        if (table === 'accounts') return accountChain;
        if (table === 'profiles') return profilesChain;
        if (table === 'channel_members') return membershipChain;
        if (table === 'class_session_completions') return completionsChain;
        throw new Error(`Unexpected table: ${table}`);
      });

      createSupabaseServiceClientMock.mockReturnValue({ from } as never);
      return { from, completionsChain, membershipChain };
    }

    it('splits confirmed and disputed occurrences and de-duplicates each', async () => {
      const { completionsChain } = makeChannelSupabase({
        completionRows: [
          {
            schedule_id: SCHEDULE_ID,
            occurrence_key: '2030-03-06T10:00:00+00:00',
            status: 'confirmed',
          },
          {
            schedule_id: SCHEDULE_ID,
            occurrence_key: '2030-03-06T10:00:00+00:00',
            status: 'auto_confirmed',
          },
          {
            schedule_id: SCHEDULE_ID,
            occurrence_key: '2030-03-13T10:00:00+00:00',
            status: 'disputed',
          },
          {
            schedule_id: SCHEDULE_ID,
            occurrence_key: '2030-03-13T10:00:00+00:00',
            status: 'disputed',
          },
        ],
      });
      const service = new SessionCompletionsService();

      const result = await service.listChannelCompletionStates(AUTH_USER_ID, {
        orgId: ORG_ID,
        channelId: CHANNEL_ID,
      });

      expect(completionsChain.in).toHaveBeenCalledWith('status', [
        'confirmed',
        'auto_confirmed',
        'disputed',
      ]);
      expect(result.completions).toEqual([
        { scheduleId: SCHEDULE_ID, occurrenceKey: '2030-03-06T10:00:00+00:00' },
      ]);
      expect(result.disputed).toEqual([
        { scheduleId: SCHEDULE_ID, occurrenceKey: '2030-03-13T10:00:00+00:00' },
      ]);
    });

    it('rejects a caller who is not a member of the channel', async () => {
      makeChannelSupabase({ membershipRow: null });
      const service = new SessionCompletionsService();

      await expect(
        service.listChannelCompletionStates(AUTH_USER_ID, {
          orgId: ORG_ID,
          channelId: CHANNEL_ID,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects an invalid channelId before touching the database', async () => {
      const { from } = makeChannelSupabase({});
      const service = new SessionCompletionsService();

      await expect(
        service.listChannelCompletionStates(AUTH_USER_ID, {
          orgId: ORG_ID,
          channelId: 'not-a-uuid',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(from).not.toHaveBeenCalled();
    });
  });

  describe('rate', () => {
    it('rejects rating a still-pending row', async () => {
      makeSupabase({ completionRow: baseCompletionRow({ status: 'pending' }) });
      const service = new SessionCompletionsService();

      await expect(
        service.rate(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
          rating: 5,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects an out-of-range rating', async () => {
      makeSupabase({ completionRow: baseCompletionRow({ status: 'confirmed' }) });
      const service = new SessionCompletionsService();

      await expect(
        service.rate(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
          rating: 6,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('accepts rating a confirmed row', async () => {
      makeSupabase({
        completionRow: baseCompletionRow({
          status: 'confirmed',
          learning_space_id: null,
        }),
      });
      const service = new SessionCompletionsService();

      const result = await service.rate(AUTH_USER_ID, {
        orgId: ORG_ID,
        sessionCompletionId: COMPLETION_ID,
        rating: 5,
        comment: 'Great session',
      });

      expect(result).toEqual({ success: true });
    });

    it('accepts rating an auto_confirmed row', async () => {
      makeSupabase({
        completionRow: baseCompletionRow({
          status: 'auto_confirmed',
          learning_space_id: null,
        }),
      });
      const service = new SessionCompletionsService();

      const result = await service.rate(AUTH_USER_ID, {
        orgId: ORG_ID,
        sessionCompletionId: COMPLETION_ID,
        rating: 4,
      });

      expect(result).toEqual({ success: true });
    });
  });

  describe('skipRating', () => {
    it('rejects skipping a still-pending row', async () => {
      makeSupabase({ completionRow: baseCompletionRow({ status: 'pending' }) });
      const service = new SessionCompletionsService();

      await expect(
        service.skipRating(AUTH_USER_ID, {
          orgId: ORG_ID,
          sessionCompletionId: COMPLETION_ID,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('stamps rated_at with no rating on a confirmed row', async () => {
      const { updateChain } = makeSupabase({
        completionRow: baseCompletionRow({
          status: 'confirmed',
          rating: null,
          rated_at: null,
          learning_space_id: null,
        }),
      });
      const service = new SessionCompletionsService();

      const result = await service.skipRating(AUTH_USER_ID, {
        orgId: ORG_ID,
        sessionCompletionId: COMPLETION_ID,
      });

      expect(result).toEqual({ success: true });
      const patch = updateChain.update.mock.calls[0][0] as Record<string, unknown>;
      expect(patch.rated_at).toEqual(expect.any(String));
      expect(patch).not.toHaveProperty('rating');
    });

    it('is a no-op success when the row was already rated', async () => {
      const { updateChain } = makeSupabase({
        completionRow: baseCompletionRow({
          status: 'confirmed',
          rating: 5,
          rated_at: '2030-03-06T12:00:00.000Z',
        }),
      });
      const service = new SessionCompletionsService();

      const result = await service.skipRating(AUTH_USER_ID, {
        orgId: ORG_ID,
        sessionCompletionId: COMPLETION_ID,
      });

      expect(result).toEqual({ success: true, alreadyResolved: true });
      expect(updateChain.update).not.toHaveBeenCalled();
    });

    it('is a no-op success when a rating landed first (lost race)', async () => {
      makeSupabase({
        completionRow: baseCompletionRow({
          status: 'confirmed',
          rating: null,
          rated_at: null,
          learning_space_id: null,
        }),
        updatedRow: null,
      });
      const service = new SessionCompletionsService();

      const result = await service.skipRating(AUTH_USER_ID, {
        orgId: ORG_ID,
        sessionCompletionId: COMPLETION_ID,
      });

      expect(result).toEqual({ success: true, alreadyResolved: true });
    });
  });
});
