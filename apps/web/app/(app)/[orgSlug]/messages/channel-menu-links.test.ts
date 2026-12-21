import { describe, expect, it } from 'vitest';

import { channelMenuLinks, supportMenuLinks } from './channel-menu-links';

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

describe('supportMenuLinks', () => {
  it('links staff who answer to the queue, and everyone else to their requests', () => {
    expect(
      supportMenuLinks('acme', { purpose: 'support' }, ['support.answer'], true),
    ).toEqual([
      expect.objectContaining({ label: 'Support queue', href: '/acme/admin/support' }),
    ]);
    expect(supportMenuLinks('acme', { purpose: 'support' }, [], true)).toEqual([
      expect.objectContaining({ label: 'My requests', href: '/acme/support/requests' }),
    ]);
  });

  it('adds nothing elsewhere, or while the queue is off', () => {
    expect(supportMenuLinks('acme', { purpose: 'general' }, [], true)).toEqual([]);
    expect(supportMenuLinks('acme', { purpose: 'support' }, [], false)).toEqual([]);
  });
});
