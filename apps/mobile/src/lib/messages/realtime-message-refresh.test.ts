import type { MessageVM } from '@iconicedu/shared-types';
import {
  applyRefreshedMessages,
  createRefreshBatcher,
  messageIdsWithReactions,
  removeMessagesById,
  resolveMessageRowChange,
  resolveRelatedMessageId,
} from './realtime-message-refresh';

function message(
  id: string,
  createdAt: string,
  thread?: { id: string; previewReplyIds?: string[] },
): MessageVM {
  return {
    ids: { id, orgId: 'org-1' },
    core: { createdAt },
    social: thread
      ? {
          thread: {
            ids: { id: thread.id, orgId: 'org-1' },
            previewReplies: (thread.previewReplyIds ?? []).map((replyId) => ({
              ids: { id: replyId, orgId: 'org-1' },
              core: { createdAt },
            })),
          },
        }
      : undefined,
  } as unknown as MessageVM;
}

const list = [
  message('p1', '2026-12-01T10:00:00Z', { id: 't1', previewReplyIds: ['r1'] }),
  message('p2', '2026-12-01T11:00:00Z'),
];

describe('resolveMessageRowChange', () => {
  it('refreshes a new top-level message', () => {
    expect(resolveMessageRowChange('INSERT', { id: 'p3' }, list)).toEqual({
      kind: 'refresh',
      messageId: 'p3',
    });
  });

  it('refreshes the parent when a reply arrives, by thread_parent_id or thread_id', () => {
    expect(
      resolveMessageRowChange('INSERT', { id: 'r9', thread_parent_id: 'p1' }, list),
    ).toEqual({ kind: 'refresh', messageId: 'p1' });
    expect(
      resolveMessageRowChange('INSERT', { id: 'r9', thread_id: 't1' }, list),
    ).toEqual({ kind: 'refresh', messageId: 'p1' });
  });

  it('ignores replies to parents the list has not loaded', () => {
    expect(
      resolveMessageRowChange('INSERT', { id: 'r9', thread_parent_id: 'old' }, list),
    ).toEqual({ kind: 'ignore' });
    expect(
      resolveMessageRowChange('INSERT', { id: 'r9', thread_id: 'unknown-thread' }, list),
    ).toEqual({ kind: 'ignore' });
  });

  it('refreshes a parent edit even though the parent carries its own thread_id', () => {
    expect(
      resolveMessageRowChange('UPDATE', { id: 'p1', thread_id: 't1' }, list),
    ).toEqual({ kind: 'refresh', messageId: 'p1' });
  });

  it('removes a deleted or soft-deleted top-level message', () => {
    expect(resolveMessageRowChange('DELETE', { id: 'p2' }, list)).toEqual({
      kind: 'remove',
      messageId: 'p2',
    });
    expect(
      resolveMessageRowChange('UPDATE', { id: 'p2', deleted_at: '2026-12-02' }, list),
    ).toEqual({ kind: 'remove', messageId: 'p2' });
  });

  it('refreshes the parent when a previewed reply is deleted (DELETE carries only the id)', () => {
    expect(resolveMessageRowChange('DELETE', { id: 'r1' }, list)).toEqual({
      kind: 'refresh',
      messageId: 'p1',
    });
  });

  it('ignores deletes of messages it does not show and rows without an id', () => {
    expect(resolveMessageRowChange('DELETE', { id: 'nope' }, list)).toEqual({
      kind: 'ignore',
    });
    expect(resolveMessageRowChange('INSERT', null, list)).toEqual({ kind: 'ignore' });
  });
});

describe('resolveRelatedMessageId', () => {
  it('maps a reaction to the message it is on, or to the parent of a previewed reply', () => {
    expect(resolveRelatedMessageId('p2', list)).toBe('p2');
    expect(resolveRelatedMessageId('r1', list)).toBe('p1');
  });

  it('ignores messages from other conversations', () => {
    expect(resolveRelatedMessageId('elsewhere', list)).toBeNull();
    expect(resolveRelatedMessageId(undefined, list)).toBeNull();
  });
});

describe('applyRefreshedMessages', () => {
  it('replaces refreshed messages in place and adds new ones in time order', () => {
    const edited = message('p1', '2026-12-01T10:00:00Z', { id: 't1' });
    const added = message('p3', '2026-12-01T10:30:00Z');

    const next = applyRefreshedMessages(list, [edited, added], ['p1', 'p3']);

    expect(next.map((item) => item.ids.id)).toEqual(['p1', 'p3', 'p2']);
    expect(next[0]).toBe(edited);
  });

  it('drops requested messages the server no longer returns', () => {
    const next = applyRefreshedMessages(list, [], ['p2']);
    expect(next.map((item) => item.ids.id)).toEqual(['p1']);
  });

  it('keeps messages that were not part of the request', () => {
    const next = applyRefreshedMessages(list, [], []);
    expect(next.map((item) => item.ids.id)).toEqual(['p1', 'p2']);
  });
});

describe('messageIdsWithReactions', () => {
  it('lists the newest messages showing reactions, including through previewed replies', () => {
    const reacted = (id: string, createdAt: string) =>
      ({
        ...message(id, createdAt),
        social: { reactions: [{ emoji: '👍', count: 1, reactedByMe: false }] },
      }) as unknown as MessageVM;
    const parentWithReactedReply = {
      ...message('p3', '2026-12-01T12:00:00Z'),
      social: {
        thread: {
          ids: { id: 't3', orgId: 'org-1' },
          previewReplies: [reacted('r3', '2026-12-01T12:01:00Z')],
        },
      },
    } as unknown as MessageVM;
    const messages = [
      reacted('p0', '2026-12-01T09:00:00Z'),
      ...list,
      reacted('p4', '2026-12-01T13:00:00Z'),
      parentWithReactedReply,
    ];

    expect(messageIdsWithReactions(messages, 10)).toEqual(['p3', 'p4', 'p0']);
    expect(messageIdsWithReactions(messages, 2)).toEqual(['p3', 'p4']);
  });
});

describe('removeMessagesById', () => {
  it('filters out the given ids', () => {
    expect(removeMessagesById(list, new Set(['p1']))?.map((m) => m.ids.id)).toEqual([
      'p2',
    ]);
    expect(removeMessagesById(undefined, new Set(['p1']))).toBeUndefined();
  });
});

describe('createRefreshBatcher', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('flushes a burst of requests once, without duplicates', () => {
    const onFlush = jest.fn();
    const batcher = createRefreshBatcher({ delayMs: 100, onFlush });

    batcher.request('p1');
    batcher.request('p2');
    batcher.request('p1');
    jest.advanceTimersByTime(99);
    expect(onFlush).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);

    expect(onFlush).toHaveBeenCalledTimes(1);
    expect(onFlush).toHaveBeenCalledWith(['p1', 'p2']);
  });

  it('drops pending requests when disposed', () => {
    const onFlush = jest.fn();
    const batcher = createRefreshBatcher({ delayMs: 100, onFlush });

    batcher.request('p1');
    batcher.dispose();
    jest.advanceTimersByTime(200);

    expect(onFlush).not.toHaveBeenCalled();
  });
});
