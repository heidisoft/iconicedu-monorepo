import type { MessageVM } from '@iconicedu/shared-types';
import {
  areMessagesInSameVisualGroup,
  computeMessageGroupPositions,
} from './message-grouping';

function makeMsg(
  id: string,
  senderId: string,
  createdAt: string,
  extra?: { replyTo?: unknown; visibility?: unknown },
): MessageVM {
  return {
    ids: { id, orgId: 'org-1' },
    core: {
      type: 'text',
      sender: { ids: { id: senderId } },
      createdAt,
      visibility: extra?.visibility ?? { type: 'all' },
    },
    social: { reactions: [], replyTo: extra?.replyTo },
    state: {},
    content: { text: id },
  } as unknown as MessageVM;
}

describe('areMessagesInSameVisualGroup', () => {
  it('groups the same sender within the five minute gap', () => {
    const a = makeMsg('a', 'u1', '2025-12-17T10:00:00');
    const b = makeMsg('b', 'u1', '2025-12-17T10:05:00');
    expect(areMessagesInSameVisualGroup(a, b)).toBe(true);
  });

  it('breaks on a different sender, a long gap, or a new visibility audience', () => {
    const a = makeMsg('a', 'u1', '2025-12-17T10:00:00');
    expect(
      areMessagesInSameVisualGroup(a, makeMsg('b', 'u2', '2025-12-17T10:01:00')),
    ).toBe(false);
    expect(
      areMessagesInSameVisualGroup(a, makeMsg('c', 'u1', '2025-12-17T10:06:00')),
    ).toBe(false);
    expect(
      areMessagesInSameVisualGroup(
        a,
        makeMsg('d', 'u1', '2025-12-17T10:01:00', { visibility: { type: 'staff-only' } }),
      ),
    ).toBe(false);
  });

  it('breaks across a local day boundary even within the gap', () => {
    const late = makeMsg('a', 'u1', '2025-12-17T23:58:00');
    const early = makeMsg('b', 'u1', '2025-12-18T00:01:00');
    expect(areMessagesInSameVisualGroup(late, early)).toBe(false);
  });

  it('breaks when the newer message quotes another message', () => {
    const a = makeMsg('a', 'u1', '2025-12-17T10:00:00');
    const quote = makeMsg('b', 'u1', '2025-12-17T10:01:00', {
      replyTo: { messageId: 'x' },
    });
    expect(areMessagesInSameVisualGroup(a, quote)).toBe(false);
  });

  it('breaks once the group spans more than ten minutes from its first message', () => {
    const start = makeMsg('a', 'u1', '2025-12-17T10:00:00');
    const previous = makeMsg('b', 'u1', '2025-12-17T10:08:00');
    expect(
      areMessagesInSameVisualGroup(
        previous,
        makeMsg('c', 'u1', '2025-12-17T10:10:00'),
        start,
      ),
    ).toBe(true);
    expect(
      areMessagesInSameVisualGroup(
        previous,
        makeMsg('d', 'u1', '2025-12-17T10:11:00'),
        start,
      ),
    ).toBe(false);
  });
});

describe('computeMessageGroupPositions', () => {
  it('marks group starts and ends for each message', () => {
    const positions = computeMessageGroupPositions([
      makeMsg('a', 'u1', '2025-12-17T10:00:00'),
      makeMsg('b', 'u1', '2025-12-17T10:02:00'),
      makeMsg('c', 'u2', '2025-12-17T10:03:00'),
    ]);
    expect(positions.get('a')).toEqual({ isGroupStart: true, isGroupEnd: false });
    expect(positions.get('b')).toEqual({ isGroupStart: false, isGroupEnd: true });
    expect(positions.get('c')).toEqual({ isGroupStart: true, isGroupEnd: true });
  });

  it('caps a steady poster so one run cannot grow forever', () => {
    const positions = computeMessageGroupPositions(
      ['10:00', '10:04', '10:08', '10:12', '10:16'].map((time, index) =>
        makeMsg(`m${index}`, 'u1', `2025-12-17T${time}:00`),
      ),
    );
    expect(
      ['m0', 'm1', 'm2', 'm3', 'm4'].map((id) => positions.get(id)?.isGroupStart),
    ).toEqual([true, false, false, true, false]);
  });

  it('starts a new group at the unread divider', () => {
    const positions = computeMessageGroupPositions(
      [
        makeMsg('a', 'u1', '2025-12-17T10:00:00'),
        makeMsg('b', 'u1', '2025-12-17T10:01:00'),
      ],
      { breakBeforeMessageId: 'b' },
    );
    expect(positions.get('a')).toEqual({ isGroupStart: true, isGroupEnd: true });
    expect(positions.get('b')).toEqual({ isGroupStart: true, isGroupEnd: true });
  });
});

describe('computeMessageGroupPositions with breakAfterThreadParents', () => {
  it('starts a new group after a message that has thread replies', () => {
    const parent = {
      ...makeMsg('a', 'u1', '2025-12-17T10:00:00'),
      social: { reactions: [], thread: { stats: { messageCount: 2 } } },
    } as unknown as MessageVM;
    const next = makeMsg('b', 'u1', '2025-12-17T10:01:00');

    expect(computeMessageGroupPositions([parent, next]).get('b')?.isGroupStart).toBe(
      false,
    );
    expect(
      computeMessageGroupPositions([parent, next], { breakAfterThreadParents: true }).get(
        'b',
      ),
    ).toEqual({ isGroupStart: true, isGroupEnd: true });
  });
});
