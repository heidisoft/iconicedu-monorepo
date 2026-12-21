import { describe, expect, it } from 'vitest';

import { channelMenuLinks } from './channel-menu-links';

describe('channelMenuLinks', () => {
  it('shows nothing without channels.update', () => {
    expect(
      channelMenuLinks('i', { id: 'c1', kind: 'channel' }, ['channels.view']),
    ).toEqual([]);
  });

  it('links staff to the admin editor for the conversation', () => {
    expect(
      channelMenuLinks('i', { id: 'c1', kind: 'channel' }, ['channels.update']),
    ).toEqual([
      {
        key: 'edit-channel',
        label: 'Edit channel',
        href: '/i/admin/channels/c1',
        icon: 'edit',
      },
    ]);
  });

  it('names direct and group messages by their kind', () => {
    const label = (kind: string | null) =>
      channelMenuLinks('i', { id: 'c1', kind }, ['channels.update'])[0]?.label;
    expect(label('dm')).toBe('Edit direct message');
    expect(label('group_dm')).toBe('Edit group message');
    expect(label(null)).toBe('Edit conversation');
  });
});
