import { describe, expect, it } from 'vitest';
import {
  ageOf,
  conversationHref,
  describeEvent,
  firstResponseOf,
} from './support-queue-format';

const person = (name: string) => ({
  profileId: name,
  displayName: name,
  avatarUrl: null,
});
const event = (over: Record<string, unknown>) =>
  ({
    id: 'e',
    kind: 'status',
    actor: person('Sam'),
    fromValue: null,
    toValue: null,
    createdAt: '2026-12-20T10:00:00Z',
    ...over,
  }) as never;

describe('support queue format', () => {
  it('says how long ago, compactly', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    expect(ageOf('2026-12-20T11:45:00Z', now)).toBe('15m');
    expect(ageOf('2026-12-19T12:00:00Z', now)).toBe('24h');
    expect(ageOf('2026-12-15T12:00:00Z', now)).toBe('5d');
  });

  it('measures the first reply', () => {
    expect(
      firstResponseOf({
        createdAt: '2026-12-20T10:00:00Z',
        firstResponseAt: '2026-12-20T12:30:00Z',
      }),
    ).toBe('2h');
    expect(
      firstResponseOf({ createdAt: '2026-12-20T10:00:00Z', firstResponseAt: null }),
    ).toBeNull();
  });

  it('tells the history in words', () => {
    expect(describeEvent(event({ kind: 'created' }))).toBe('Sam asked');
    expect(describeEvent(event({ kind: 'assigned', toValue: 'Ana' }))).toBe(
      'Sam assigned it to Ana',
    );
    // Given to a family's lead when it was asked.
    expect(describeEvent(event({ kind: 'assigned', toValue: 'Ana', actor: null }))).toBe(
      'Automatically assigned it to Ana',
    );
    expect(describeEvent(event({ kind: 'assigned', toValue: null }))).toBe(
      'Sam unassigned it',
    );
    expect(
      describeEvent(event({ kind: 'status', toValue: 'resolved', actor: null })),
    ).toBe('Automatically marked it Resolved');
    expect(describeEvent(event({ kind: 'category', toValue: 'billing' }))).toBe(
      'Sam filed it under Payments and invoices',
    );
    expect(describeEvent(event({ kind: 'priority', toValue: 'urgent' }))).toBe(
      'Sam set the priority to Urgent',
    );
  });

  it('opens the conversation at the request thread', () => {
    expect(conversationHref('acme', { channelId: 'c1', threadId: 't1' })).toBe(
      '/acme/c/c1?thread=t1',
    );
    expect(conversationHref('acme', { channelId: 'c1', threadId: null })).toBe(
      '/acme/c/c1',
    );
  });
});
