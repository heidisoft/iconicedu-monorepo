/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';

import {
  buildChannelByDmKey,
  buildChannelById,
  buildDirectMessageChannelsWithMessages,
} from '@iconicedu/web/lib/channels/builders/channel.builder';

const getChannelRows = vi.fn();
const getProfilesByIds = vi.fn();

vi.mock('@iconicedu/web/lib/api/channel-rows', () => ({
  getChannelRows: (...args: unknown[]) => getChannelRows(...args),
}));

vi.mock('@iconicedu/web/lib/messages/builders/channel-messages.builder', () => ({
  buildChannelMessages: vi.fn(async () => []),
  buildChannelAttachments: vi.fn(async () => ({ files: [], media: [] })),
}));

vi.mock('@iconicedu/web/lib/messages/builders/thread.builder', () => ({
  buildThreadsByChannelId: vi.fn(async () => []),
}));

const toProfileVM = (row: any) => {
  const resolvedAccountId =
    row.account_id ??
    row.accountId ??
    (row.id === 'profile-1' ? 'account-1' : 'account-2');
  return {
    ids: {
      id: row.id,
      orgId: row.org_id,
      accountId: resolvedAccountId,
    },
    profile: {
      displayName: row.display_name ?? row.id,
      avatar: { url: null, source: 'seed' },
    },
    prefs: {},
    meta: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    kind: row.kind ?? 'guardian',
  };
};

vi.mock('@iconicedu/web/lib/profile/builders/user-profile.builder', () => ({
  buildUserProfilesByIds: vi.fn(async (supabase: any, orgId: string, ids: string[]) => {
    const { data } = await getProfilesByIds(supabase, orgId, ids);
    return new Map((data ?? []).map((row: any) => [row.id, toProfileVM(row)]));
  }),
}));

describe('buildDirectMessageChannelsWithMessages', () => {
  it('returns only channels that match the accountId', async () => {
    getChannelRows.mockResolvedValue({
      channels: [
        { id: 'dm-1', org_id: 'org-1', kind: 'dm', topic: 'DM', purpose: 'general' },
        { id: 'dm-2', org_id: 'org-1', kind: 'dm', topic: 'DM', purpose: 'general' },
      ],
      members: [
        { channel_id: 'dm-1', profile_id: 'profile-1' },
        { channel_id: 'dm-2', profile_id: 'profile-2' },
      ],
      capabilities: [],
      readStates: [],
      threadReadStates: [],
    });
    getProfilesByIds.mockResolvedValue({
      data: [
        {
          id: 'profile-1',
          org_id: 'org-1',
          account_id: 'account-1',
          display_name: 'User 1',
        },
      ],
    });

    const results = await buildDirectMessageChannelsWithMessages({} as any, 'org-1', {
      accountId: 'account-1',
    });

    // One apps/api call brings the channels with their members.
    expect(getChannelRows).toHaveBeenCalledWith({}, 'org-1', { accountId: 'account-1' });
    expect(getProfilesByIds).toHaveBeenCalled();
    const { buildUserProfilesByIds } =
      await import('@iconicedu/web/lib/profile/builders/user-profile.builder');
    expect(buildUserProfilesByIds).toHaveBeenCalled();

    expect(results).toHaveLength(1);
    expect(results[0]?.ids.id).toBe('dm-1');
  });

  it('provides a default channel read state when no persisted row exists', async () => {
    getChannelRows.mockResolvedValue({
      channels: [
        { id: 'dm-1', org_id: 'org-1', kind: 'dm', topic: 'DM', purpose: 'general' },
      ],
      members: [{ channel_id: 'dm-1', profile_id: 'profile-1' }],
      capabilities: [],
      readStates: [],
      threadReadStates: [],
    });
    getProfilesByIds.mockResolvedValue({
      data: [
        {
          id: 'profile-1',
          org_id: 'org-1',
          account_id: 'account-1',
          display_name: 'User 1',
        },
      ],
    });

    const [result] = await buildDirectMessageChannelsWithMessages({} as any, 'org-1', {
      accountId: 'account-1',
    });

    expect(result?.collections.readState).toEqual(
      expect.objectContaining({ channelId: 'dm-1', unreadCount: 0 }),
    );
  });
});

describe('buildChannelById', () => {
  const rows = {
    channels: [
      {
        id: 'channel-1',
        org_id: 'org-1',
        kind: 'channel',
        topic: 'Class',
        purpose: 'general',
      },
    ],
    members: [{ channel_id: 'channel-1', profile_id: 'profile-1' }],
    capabilities: [{ channel_id: 'channel-1', capability: 'has_homework' }],
    readStates: [
      { channel_id: 'channel-1', account_id: 'account-1', unread_count: 4 },
      { channel_id: 'channel-9', account_id: 'account-1', unread_count: 7 },
    ],
    threadReadStates: [],
  };

  it('builds the channel from one apps/api call for it', async () => {
    getChannelRows.mockResolvedValue(rows);
    getProfilesByIds.mockResolvedValue({
      data: [{ id: 'profile-1', org_id: 'org-1', account_id: 'account-1' }],
    });

    const channel = await buildChannelById({} as any, 'org-1', 'channel-1', {
      accountId: 'account-1',
    });

    expect(getChannelRows).toHaveBeenCalledWith({}, 'org-1', {
      channelId: 'channel-1',
      accountId: 'account-1',
    });
    expect(channel?.ids.id).toBe('channel-1');
    expect(channel?.collections.participants.map((p) => p.ids.id)).toEqual(['profile-1']);
    expect(channel?.collections.readState).toEqual(
      expect.objectContaining({ channelId: 'channel-1', unreadCount: 4 }),
    );
  });

  it('is null when the person cannot see the channel', async () => {
    getChannelRows.mockResolvedValue({ ...rows, channels: [] });
    await expect(buildChannelById({} as any, 'org-1', 'channel-1')).resolves.toBeNull();
  });

  it('finds a direct message by its key', async () => {
    getChannelRows.mockResolvedValue({ ...rows, channels: [] });
    await expect(buildChannelByDmKey({} as any, 'org-1', 'key-1')).resolves.toBeNull();
    expect(getChannelRows).toHaveBeenCalledWith({}, 'org-1', {
      dmKey: 'key-1',
      accountId: undefined,
    });
  });
});
