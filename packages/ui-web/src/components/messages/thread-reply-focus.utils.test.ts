import { describe, expect, it } from 'vitest';
import type { MessageVM } from '@iconicedu/shared-types';
import { isNewInlineReply, resolveThreadAutoOpenKey } from './thread-reply-focus.utils';

function message(
  id: string,
  thread?: { parentId?: string; unreadCount?: number; messageCount?: number },
): MessageVM {
  return {
    ids: { id },
    social: thread
      ? {
          thread: {
            ids: { id: 'thread-1' },
            parent: { messageId: thread.parentId ?? id },
            stats: { messageCount: thread.messageCount ?? 2, lastReplyAt: 't2' },
            readState: { unreadCount: thread.unreadCount ?? 0 },
          },
        }
      : {},
  } as unknown as MessageVM;
}

describe('resolveThreadAutoOpenKey', () => {
  it('opens parents with unread replies, keyed by the latest reply', () => {
    expect(
      resolveThreadAutoOpenKey({
        enabled: true,
        message: message('p', { unreadCount: 1 }),
      }),
    ).toBe('unread:t2');
  });

  it('opens the linked thread even when it is read', () => {
    expect(
      resolveThreadAutoOpenKey({
        enabled: true,
        message: message('p', {}),
        focusThreadId: 'thread-1',
        focusReplyId: 'r',
      }),
    ).toBe('focus:r');
  });

  it('ignores replies, empty threads, read threads and the flag being off', () => {
    const unread = { unreadCount: 1 };
    expect(
      resolveThreadAutoOpenKey({
        enabled: true,
        message: message('r', { ...unread, parentId: 'p' }),
      }),
    ).toBeNull();
    expect(
      resolveThreadAutoOpenKey({
        enabled: true,
        message: message('p', { ...unread, messageCount: 0 }),
      }),
    ).toBeNull();
    expect(resolveThreadAutoOpenKey({ enabled: true, message: message('p') })).toBeNull();
    expect(
      resolveThreadAutoOpenKey({ enabled: false, message: message('p', unread) }),
    ).toBeNull();
  });
});

describe('isNewInlineReply', () => {
  it('tags replies from the unread position onwards, never the reader’s own', () => {
    const base = { enabled: true, unreadStartIndex: 1, isOwnReply: false };
    expect(isNewInlineReply({ ...base, replyIndex: 0 })).toBe(false);
    expect(isNewInlineReply({ ...base, replyIndex: 1 })).toBe(true);
    expect(isNewInlineReply({ ...base, replyIndex: 2, isOwnReply: true })).toBe(false);
    expect(isNewInlineReply({ ...base, replyIndex: 1, enabled: false })).toBe(false);
    expect(isNewInlineReply({ ...base, replyIndex: 1, unreadStartIndex: -1 })).toBe(
      false,
    );
  });
});
