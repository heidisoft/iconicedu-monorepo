import { describe, expect, it } from 'vitest';
import { resolveThreadReplyFocusParams } from './thread-reply-focus';

describe('resolveThreadReplyFocusParams', () => {
  it('reads the thread and reply from a notification link', () => {
    expect(
      resolveThreadReplyFocusParams(
        { thread: '0193-thread', message: '0193-reply' },
        true,
      ),
    ).toEqual({ focusThreadId: '0193-thread', focusReplyId: '0193-reply' });
  });

  it('ignores everything when the flag is off', () => {
    expect(
      resolveThreadReplyFocusParams({ thread: 'thread-1', message: 'reply-1' }, false),
    ).toEqual({ focusThreadId: null, focusReplyId: null });
  });

  it('ignores values that are not IDs, and a reply without its thread', () => {
    expect(
      resolveThreadReplyFocusParams({ thread: '<script>', message: 'reply-1' }, true),
    ).toEqual({ focusThreadId: null, focusReplyId: null });
    expect(resolveThreadReplyFocusParams({ message: 'reply-1' }, true)).toEqual({
      focusThreadId: null,
      focusReplyId: null,
    });
    expect(
      resolveThreadReplyFocusParams({ thread: ['thread-1', 'thread-2'] }, true),
    ).toEqual({ focusThreadId: 'thread-1', focusReplyId: null });
  });
});
