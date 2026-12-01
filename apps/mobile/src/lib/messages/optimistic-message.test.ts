import type { MessageVM } from '@iconicedu/shared-types';
import {
  buildOptimisticTextMessage,
  buildReplyReference,
  mergeOptimisticMessages,
  resolveOptimisticSender,
} from './optimistic-message';

function message(id: string, senderId: string, text = 'hi'): MessageVM {
  return {
    ids: { id, orgId: 'org-1' },
    core: {
      type: 'text',
      sender: {
        ids: { id: senderId, orgId: 'org-1' },
        kind: 'educator',
        profile: { displayName: `Sender ${senderId}` },
      },
      createdAt: '2026-01-01T00:00:00Z',
      visibility: { type: 'all' },
    },
    social: { reactions: [] },
    content: { text },
  } as unknown as MessageVM;
}

describe('resolveOptimisticSender', () => {
  const fallback = { profileId: 'me', orgId: 'org-1', displayName: 'Me Myself' };

  it("reuses the viewer's latest sender object so the copy renders identically", () => {
    const mine = message('m1', 'me');
    const sender = resolveOptimisticSender([mine, message('m2', 'other')], fallback);
    expect(sender).toBe(mine.core.sender);
  });

  it('builds a minimal sender when the viewer has no messages yet', () => {
    const sender = resolveOptimisticSender([message('m2', 'other')], {
      ...fallback,
      kind: 'child',
    });
    expect(sender.ids.id).toBe('me');
    expect(sender.kind).toBe('child');
    expect(sender.profile.displayName).toBe('Me Myself');
  });
});

describe('buildOptimisticTextMessage', () => {
  const sender = resolveOptimisticSender(undefined, {
    profileId: 'me',
    orgId: 'org-1',
    displayName: 'Me',
  });

  it('uses the client message id as the message id', () => {
    const vm = buildOptimisticTextMessage({
      id: 'client-1',
      orgId: 'org-1',
      text: '  hello  ',
      sender,
      createdAt: '2026-01-02T00:00:00Z',
    });
    expect(vm.ids.id).toBe('client-1');
    expect(vm.content.text).toBe('hello');
    expect(vm.core.visibility).toEqual({ type: 'all' });
    expect(vm.core.createdAt).toBe('2026-01-02T00:00:00Z');
  });

  it('keeps private audiences, including the sender', () => {
    const vm = buildOptimisticTextMessage({
      id: 'client-2',
      orgId: 'org-1',
      text: 'psst',
      sender,
      audienceProfileIds: ['tutor-1', 'me'],
    });
    expect(vm.core.visibility).toEqual({
      type: 'specific-users',
      userIds: ['me', 'tutor-1'],
    });
  });

  it('carries the quoted message so the reply renders inline immediately', () => {
    const quoted = message('q1', 'other', 'original question');
    const vm = buildOptimisticTextMessage({
      id: 'client-3',
      orgId: 'org-1',
      text: 'answer',
      sender,
      replyTo: buildReplyReference(quoted),
    });
    expect(vm.social.replyTo).toEqual({
      messageId: 'q1',
      senderId: 'other',
      senderName: 'Sender other',
      snippet: 'original question',
      type: 'text',
    });
  });
});

describe('mergeOptimisticMessages', () => {
  it('returns the server list untouched when nothing is in flight', () => {
    const server = [message('a', 'x')];
    expect(mergeOptimisticMessages(server, [])).toBe(server);
  });

  it('appends in-flight messages after the server list', () => {
    const merged = mergeOptimisticMessages([message('a', 'x')], [message('c1', 'me')]);
    expect(merged?.map((m) => m.ids.id)).toEqual(['a', 'c1']);
  });

  it('drops an in-flight copy once the server returns the same id', () => {
    const server = [message('a', 'x'), message('c1', 'me')];
    expect(mergeOptimisticMessages(server, [message('c1', 'me')])).toBe(server);
  });

  it('shows in-flight messages before the first page has loaded', () => {
    expect(mergeOptimisticMessages(undefined, [message('c1', 'me')])?.length).toBe(1);
  });
});
