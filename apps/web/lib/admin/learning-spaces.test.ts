import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminClassroomListItemVM } from '@iconicedu/shared-types';

import {
  buildAdminScheduleSummary,
  getAdminLearningSpaceRows,
} from '@iconicedu/web/lib/admin/learning-spaces';

const get = vi.fn();

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ id: 'supabase' }),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get: (...args: unknown[]) => get(...args) }),
}));

const item = (
  over: Partial<AdminClassroomListItemVM> = {},
): AdminClassroomListItemVM => ({
  classroom: {
    id: 'space-1',
    org_id: 'org-1',
    kind: 'small_group',
    status: 'active',
    title: 'Maths',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-02T00:00:00Z',
    updated_by: 'staff-1',
  },
  participantProfileIds: ['kid-1'],
  participants: [
    { id: 'kid-1', displayName: 'Ava', kind: 'child', avatarUrl: null, uiThemeKey: null },
  ],
  updatedByName: 'Sam L.',
  primaryChannelId: 'channel-1',
  channelThemeKey: null,
  schedules: [
    {
      id: 'later',
      startAt: '2026-12-10T15:00:00Z',
      endAt: '2026-12-10T16:00:00Z',
      timezone: 'UTC',
      recurrence: null,
    },
    {
      id: 'first',
      startAt: '2026-12-03T15:00:00Z',
      endAt: '2026-12-03T16:00:00Z',
      timezone: 'UTC',
      recurrence: { frequency: 'weekly', byDay: ['WE'], timezone: 'UTC' },
    },
  ],
  ...over,
});

describe('getAdminLearningSpaceRows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads the classrooms from apps/api, which limits them to what the person may see', async () => {
    get.mockResolvedValue([item()]);
    const [row] = await getAdminLearningSpaceRows('org-1');
    expect(get).toHaveBeenCalledWith(
      '/admin/learning-spaces',
      { orgId: 'org-1' },
      { cache: 'no-store' },
    );
    expect(row).toMatchObject({
      id: 'space-1',
      title: 'Maths',
      primaryChannelId: 'channel-1',
      participantNames: ['Ava'],
      updatedByDisplayName: 'Sam L.',
      // The earliest schedule leads.
      scheduleSummary: 'Weekly',
    });
    expect(row!.scheduleItems?.map((entry) => entry.kind)).toEqual(['weekly', 'none']);
  });

  it('takes the names from apps/api, reading no profiles itself', async () => {
    get.mockResolvedValue([item()]);
    const [row] = await getAdminLearningSpaceRows('org-1');
    expect(get).toHaveBeenCalledTimes(1);
    expect(row!.participantDetails).toEqual([
      { id: 'kid-1', displayName: 'Ava', kind: 'child', avatarUrl: null, themeKey: null },
    ]);
  });

  it('returns nothing when there are no classrooms', async () => {
    get.mockResolvedValue([]);
    expect(await getAdminLearningSpaceRows('org-1')).toEqual([]);
  });
});

describe('buildAdminScheduleSummary', () => {
  it('formats weekly summaries with weekday names and AM/PM time', () => {
    const summary = buildAdminScheduleSummary(
      {
        startAt: new Date('2026-03-12T17:00:00.000Z'),
        endAt: new Date('2026-03-12T18:00:00.000Z'),
      },
      {
        frequency: 'weekly',
        byday: ['TH'],
        timezone: 'UTC',
      },
    );

    expect(summary).toEqual({
      kind: 'weekly',
      summary: 'Weekly · Every Thursday · 5:00 PM - 6:00 PM',
    });
  });

  it('formats no-repeat summaries', () => {
    const summary = buildAdminScheduleSummary(
      {
        startAt: new Date('2026-03-12T09:30:00.000Z'),
        endAt: new Date('2026-03-12T10:30:00.000Z'),
      },
      {
        timezone: 'UTC',
      },
    );

    expect(summary).toEqual({
      kind: 'none',
      summary: 'No repeat · 9:30 AM - 10:30 AM',
    });
  });
});
