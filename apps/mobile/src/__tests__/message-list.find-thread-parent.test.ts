import type { MessageVM } from '@iconicedu/shared-types';
import { findThreadParentMessageId } from '@/components/messages/message-list';

function message(id: string, thread?: { id: string; parentId?: string }): MessageVM {
  return {
    ids: { id, orgId: 'org-1' },
    social: thread
      ? { thread: { ids: { id: thread.id }, parent: { messageId: thread.parentId } } }
      : {},
  } as unknown as MessageVM;
}

describe('findThreadParentMessageId', () => {
  it('finds the top-level message that owns the thread, not a reply in it', () => {
    const messages = [
      message('reply-1', { id: 'thread-1', parentId: 'parent-1' }),
      message('parent-1', { id: 'thread-1', parentId: 'parent-1' }),
      message('other'),
    ];
    expect(findThreadParentMessageId(messages, 'thread-1')).toBe('parent-1');
  });

  it('returns null when the thread is not loaded or no thread is given', () => {
    expect(findThreadParentMessageId([message('a')], 'thread-1')).toBeNull();
    expect(findThreadParentMessageId([message('a')], null)).toBeNull();
  });
});
