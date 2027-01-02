import { describe, expect, it } from 'vitest';
import type { ChannelVM, SidebarLeftDataVM } from '@iconicedu/shared-types';

import { listSidebarChannels, markSidebarChannelRead } from './sidebar-channels';

function channel(
  id: string,
  basics: Partial<ChannelVM['basics']> = {},
  {
    members = [],
    status = 'active',
    unreadCount = 0,
  }: { members?: string[]; status?: string; unreadCount?: number } = {},
) {
  return {
    ids: { id, orgId: 'org-1' },
    basics: {
      kind: 'channel',
      purpose: 'general',
      visibility: 'private',
      topic: id,
      ...basics,
    },
    lifecycle: { status },
    collections: {
      participants: members.map((accountId) => ({ ids: { accountId } })),
      readState: { channelId: id, unreadCount, threadUnreadCount: 1 },
    },
  } as unknown as ChannelVM;
}

describe('listSidebarChannels', () => {
  it('puts support first, then the channels the person can open by name', () => {
    const ids = listSidebarChannels(
      [
        channel('staff-room', {}, { members: ['me'] }),
        channel('announcements', { visibility: 'public', purpose: 'announcements' }),
        channel('support', { visibility: 'public', purpose: 'support' }),
      ],
      'me',
    ).map(({ ids }) => ids.id);
    expect(ids).toEqual(['support', 'announcements', 'staff-room']);
  });

  it('leaves out private channels of others, archived ones and other sidebar sections', () => {
    expect(
      listSidebarChannels(
        [
          channel('staff-room', {}, { members: ['someone-else'] }),
          channel('old', { visibility: 'public' }, { status: 'archived' }),
          channel('dm', { kind: 'dm' }, { members: ['me'] }),
          channel('class', { purpose: 'learning-space' }, { members: ['me'] }),
          channel('requests', { purpose: 'chass-requests' }, { members: ['me'] }),
        ],
        'me',
      ),
    ).toEqual([]);
  });
});

describe('markSidebarChannelRead', () => {
  const data = {
    collections: { channels: [channel('a', {}, { unreadCount: 3 }), channel('b')] },
  } as unknown as SidebarLeftDataVM;

  it('clears the unread counts of that channel only', () => {
    const next = markSidebarChannelRead(data, 'a');
    expect(next.collections.channels?.[0].collections.readState).toMatchObject({
      unreadCount: 0,
      threadUnreadCount: 0,
    });
    expect(next.collections.channels?.[1]).toBe(data.collections.channels?.[1]);
  });

  it('returns the same data for a channel it does not list', () => {
    expect(markSidebarChannelRead(data, 'other')).toBe(data);
  });
});
