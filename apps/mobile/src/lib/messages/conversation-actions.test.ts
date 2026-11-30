import {
  conversationHasUnread,
  conversationNotificationScope,
  getConversationActions,
} from './conversation-actions';
import type { ChannelListItem } from '@/lib/api/types';

const item = (changes: Partial<ChannelListItem> = {}): ChannelListItem => ({
  id: 'channel-1',
  org_id: 'org',
  kind: 'dm',
  topic: null,
  description: null,
  updated_at: '2026-11-29',
  unread_count: 0,
  thread_unread_count: 0,
  last_message_text: null,
  last_message_at: null,
  last_message_sender: null,
  ...changes,
});

const base = { isHidden: false, canArchive: false, notificationControlsEnabled: true };

describe('conversationHasUnread', () => {
  it.each([
    [{}, false],
    [{ unread_count: 2 }, true],
    [{ thread_unread_count: 1 }, true],
    [{ is_manually_unread: true }, true],
  ])('%j → %s', (changes, expected) => {
    expect(conversationHasUnread(item(changes))).toBe(expected);
  });
});

describe('getConversationActions', () => {
  it('offers mark unread on a read conversation and mark read on an unread one', () => {
    expect(getConversationActions({ ...base, item: item() })).toEqual([
      'mark-unread',
      'notifications',
      'hide',
    ]);
    expect(getConversationActions({ ...base, item: item({ unread_count: 3 }) })[0]).toBe(
      'mark-read',
    );
  });

  it('offers show for a hidden conversation', () => {
    expect(getConversationActions({ ...base, isHidden: true, item: item() })).toContain(
      'show',
    );
  });

  it('adds archive for staff and drops notifications when the flag is off', () => {
    expect(
      getConversationActions({
        ...base,
        canArchive: true,
        notificationControlsEnabled: false,
        item: item(),
      }),
    ).toEqual(['mark-unread', 'hide', 'archive']);
  });

  it('only lets a guardian hide a supervised inbox', () => {
    expect(
      getConversationActions({
        ...base,
        canArchive: true,
        item: item({ is_supervised: true, unread_count: 1 }),
      }),
    ).toEqual(['hide']);
  });
});

describe('conversationNotificationScope', () => {
  it('uses the learning space scope for classrooms and channel otherwise', () => {
    expect(conversationNotificationScope(item({ is_learning_space: true }))).toEqual({
      scopeKind: 'learning_space',
      scopeId: 'channel-1',
    });
    expect(conversationNotificationScope(item())).toEqual({
      scopeKind: 'channel',
      scopeId: 'channel-1',
    });
  });
});
