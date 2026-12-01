import type { MessageVM } from '@iconicedu/shared-types';
import {
  applyOptimisticReaction,
  countEarlierReplies,
  formatCommentTime,
  mergeLatestThreadPage,
  prependOlderReplies,
  selectVisibleThreadReplies,
} from './thread-comment-utils';

const reply = (id: string) => ({ ids: { id } }) as unknown as MessageVM;

describe('formatCommentTime', () => {
  const now = new Date('2025-01-15T12:00:00Z').getTime();
  it.each([
    ['2025-01-15T11:59:40Z', 'now'],
    ['2025-01-15T11:55:00Z', '5m'],
    ['2025-01-15T10:00:00Z', '2h'],
    ['2025-01-12T12:00:00Z', '3d'],
    ['2024-12-31T12:00:00Z', '2w'],
  ])('formats %s as %s', (iso, expected) => {
    expect(formatCommentTime(iso, now)).toBe(expected);
  });
});

describe('applyOptimisticReaction', () => {
  it('adds, increments and removes the viewer reaction', () => {
    const added = applyOptimisticReaction([], '👍', 'acc-1');
    expect(added).toEqual([
      { emoji: '👍', count: 1, reactedByMe: true, sampleUserIds: ['acc-1'] },
    ]);
    expect(
      applyOptimisticReaction([{ emoji: '👍', count: 2, reactedByMe: false }], '👍'),
    ).toEqual([{ emoji: '👍', count: 3, reactedByMe: true }]);
    expect(applyOptimisticReaction(added, '👍')).toEqual([]);
  });
});

describe('selectVisibleThreadReplies', () => {
  const replies = ['a', 'b', 'c', 'd', 'e'].map(reply);

  it('shows the latest three when collapsed', () => {
    const { visible, hiddenCount } = selectVisibleThreadReplies({
      replies,
      expanded: false,
    });
    expect(visible.map((r) => r.ids.id)).toEqual(['c', 'd', 'e']);
    expect(hiddenCount).toBe(2);
  });

  it('shows everything when expanded or short', () => {
    expect(selectVisibleThreadReplies({ replies, expanded: true }).hiddenCount).toBe(0);
    expect(
      selectVisibleThreadReplies({ replies: replies.slice(0, 3), expanded: false })
        .hiddenCount,
    ).toBe(0);
  });

  it('never hides a reply the reader must see', () => {
    const { visible, hiddenCount } = selectVisibleThreadReplies({
      replies,
      expanded: false,
      mustShowReplyIds: [null, 'b'],
    });
    expect(visible[0]!.ids.id).toBe('b');
    expect(hiddenCount).toBe(1);
  });
});

describe('thread paging helpers', () => {
  const at = (id: string, minute: number) =>
    ({
      ids: { id },
      core: { createdAt: new Date(Date.UTC(2025, 0, 1, 0, minute)).toISOString() },
    }) as unknown as MessageVM;

  it('keeps older pages when the newest page is refetched', () => {
    const loaded = [at('a', 1), at('b', 2), at('c', 3), at('d', 4)];
    const latest = [at('c', 3), at('d', 4), at('e', 5)];
    expect(mergeLatestThreadPage(loaded, latest).map((r) => r.ids.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
    ]);
    expect(mergeLatestThreadPage(loaded, [])).toBe(loaded);
  });

  it('prepends an older page without duplicates', () => {
    const loaded = [at('c', 3), at('d', 4)];
    expect(
      prependOlderReplies(loaded, [at('a', 1), at('b', 2), at('c', 3)]).map(
        (r) => r.ids.id,
      ),
    ).toEqual(['a', 'b', 'c', 'd']);
  });

  it('counts collapsed plus server-side earlier replies', () => {
    expect(
      countEarlierReplies({
        hiddenLoaded: 7,
        loaded: 10,
        total: 12,
        hasOlderOnServer: true,
      }),
    ).toBe(9);
    expect(
      countEarlierReplies({
        hiddenLoaded: 7,
        loaded: 10,
        total: 12,
        hasOlderOnServer: false,
      }),
    ).toBe(7);
    expect(
      countEarlierReplies({
        hiddenLoaded: 0,
        loaded: 10,
        total: 10,
        hasOlderOnServer: true,
      }),
    ).toBe(0);
  });
});
