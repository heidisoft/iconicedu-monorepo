/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildMessageById,
  buildMessagesByChannelId,
  buildMessagesByThreadId,
  buildMessagesPageByChannelId,
} from '@iconicedu/web/lib/messages/builders/message.builder';

const getMessageRows = vi.fn();
const buildUserProfileById = vi.fn();
const mapMessageRowToVM = vi.fn();
const buildThreadById = vi.fn();
const listSessionCompletions = vi.fn();

vi.mock('@iconicedu/web/lib/api/message-rows', () => ({
  getMessageRows: (...args: unknown[]) => getMessageRows(...args),
}));

vi.mock('@iconicedu/web/lib/api/session-completions', () => ({
  listSessionCompletions: (...args: unknown[]) => listSessionCompletions(...args),
}));

vi.mock('@iconicedu/web/lib/profile/builders/user-profile.builder', () => ({
  buildUserProfileById: (...args: unknown[]) => buildUserProfileById(...args),
}));

vi.mock('@iconicedu/web/lib/messages/mappers/message.mapper', () => ({
  mapMessageRowToVM: (...args: unknown[]) => mapMessageRowToVM(...args),
}));

vi.mock('@iconicedu/web/lib/messages/builders/thread.builder', () => ({
  buildThreadById: (...args: unknown[]) => buildThreadById(...args),
}));

/** apps/api's answer, with nothing but what a test gives. */
function rowsOf(input: Record<string, unknown> = {}) {
  return {
    messages: [],
    hasMore: false,
    nextCursor: null,
    payloads: [],
    reactionCounts: [],
    reactions: [],
    reactionProfiles: [],
    savedMessageIds: [],
    ...input,
  };
}

const messageRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  org_id: 'org-1',
  sender_profile_id: 'profile-1',
  type: 'text',
  created_at: new Date().toISOString(),
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  getMessageRows.mockReset();
  buildUserProfileById.mockReset();
  mapMessageRowToVM.mockReset();
  buildThreadById.mockReset();
  buildUserProfileById.mockImplementation(async (_s: unknown, id: string) => ({
    ids: { id, orgId: 'org-1' },
  }));
  mapMessageRowToVM.mockImplementation((row: any) => ({ ids: { id: row.id } }));
  listSessionCompletions.mockResolvedValue({ items: [], nextCursor: null, total: null });
});

describe('buildMessageById', () => {
  it('returns null when message does not exist', async () => {
    getMessageRows.mockResolvedValueOnce(rowsOf());

    const result = await buildMessageById({} as any, 'org-1', 'message-1');

    expect(result).toBeNull();
    expect(getMessageRows).toHaveBeenCalledWith({}, 'org-1', {
      messageIds: ['message-1'],
      profileId: undefined,
    });
  });

  it('maps and returns a message', async () => {
    getMessageRows.mockResolvedValueOnce(rowsOf({ messages: [messageRow('message-1')] }));

    const result = await buildMessageById({} as any, 'org-1', 'message-1');

    expect(mapMessageRowToVM).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'message-1', is_saved: false }),
      expect.objectContaining({ payload: null, reactions: [] }),
    );
    expect(result).toEqual({ ids: { id: 'message-1' } });
  });

  it('maps saved state from per-profile message saves', async () => {
    getMessageRows.mockResolvedValueOnce(
      rowsOf({
        messages: [messageRow('message-saved')],
        savedMessageIds: ['message-saved'],
      }),
    );

    await buildMessageById({} as any, 'org-1', 'message-saved', {
      profileId: 'profile-1',
    });

    expect(getMessageRows).toHaveBeenCalledWith({}, 'org-1', {
      messageIds: ['message-saved'],
      profileId: 'profile-1',
    });
    expect(mapMessageRowToVM).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'message-saved', is_saved: true }),
      expect.anything(),
    );
  });

  it('includes reactedByMe and sampleUserIds when building a single message', async () => {
    getMessageRows.mockResolvedValueOnce(
      rowsOf({
        messages: [messageRow('message-reacted', { sender_profile_id: 'profile-2' })],
        reactionCounts: [{ message_id: 'message-reacted', emoji: '👍', count: 2 }],
        reactions: [
          { message_id: 'message-reacted', emoji: '👍', account_id: 'account-1' },
          { message_id: 'message-reacted', emoji: '👍', account_id: 'account-2' },
        ],
        reactionProfiles: [
          { account_id: 'account-1', id: 'profile-1' },
          { account_id: 'account-2', id: 'profile-2' },
        ],
      }),
    );

    await buildMessageById({} as any, 'org-1', 'message-reacted', {
      accountId: 'account-1',
      profileId: 'profile-1',
    });

    expect(mapMessageRowToVM).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        reactions: [
          {
            emoji: '👍',
            count: 2,
            reactedByMe: true,
            sampleUserIds: ['profile-1', 'profile-2'],
          },
        ],
      }),
    );
  });

  it('loads thread read state with account context when thread exists', async () => {
    getMessageRows.mockResolvedValueOnce(
      rowsOf({ messages: [messageRow('message-2', { thread_id: 'thread-1' })] }),
    );
    buildThreadById.mockResolvedValueOnce({ ids: { id: 'thread-1', orgId: 'org-1' } });

    await buildMessageById({} as any, 'org-1', 'message-2', { accountId: 'account-1' });

    expect(buildThreadById).toHaveBeenCalledWith({} as any, 'org-1', 'thread-1', {
      accountId: 'account-1',
    });
  });

  it('keeps private image and audio payload urls stable while adding storage paths', async () => {
    getMessageRows.mockResolvedValueOnce(
      rowsOf({
        messages: [messageRow('message-image', { type: 'image' })],
        payloads: [
          {
            message_id: 'message-image',
            payload: { url: 'org-1/channel-1/profile-1/image.png', name: 'image.png' },
          },
        ],
      }),
    );
    await buildMessageById({} as any, 'org-1', 'message-image');
    expect(mapMessageRowToVM).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'message-image', is_saved: false }),
      expect.objectContaining({
        payload: expect.objectContaining({
          url: 'org-1/channel-1/profile-1/image.png',
          storagePath: 'org-1/channel-1/profile-1/image.png',
        }),
      }),
    );

    getMessageRows.mockResolvedValueOnce(
      rowsOf({
        messages: [messageRow('message-audio', { type: 'audio-recording' })],
        payloads: [
          {
            message_id: 'message-audio',
            payload: { url: 'org-1/channel-1/profile-1/audio.m4a', durationSeconds: 10 },
          },
        ],
      }),
    );
    await buildMessageById({} as any, 'org-1', 'message-audio');
    expect(mapMessageRowToVM).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'message-audio', is_saved: false }),
      expect.objectContaining({
        payload: expect.objectContaining({
          url: 'org-1/channel-1/profile-1/audio.m4a',
          storagePath: 'org-1/channel-1/profile-1/audio.m4a',
        }),
      }),
    );
  });

  it('normalizes grouped image attachment storage paths before mapping', async () => {
    getMessageRows.mockResolvedValueOnce(
      rowsOf({
        messages: [messageRow('message-gallery', { type: 'image' })],
        payloads: [
          {
            message_id: 'message-gallery',
            payload: {
              url: 'org-1/channel-1/profile-1/image-1.png',
              name: 'image-1.png',
              attachments: [
                { url: 'org-1/channel-1/profile-1/image-1.png', name: 'image-1.png' },
                {
                  url: 'org-1/channel-1/profile-1/image-2.png',
                  storagePath: 'org-1/channel-1/profile-1/image-2.png',
                  name: 'image-2.png',
                },
              ],
            },
          },
        ],
      }),
    );

    await buildMessageById({} as any, 'org-1', 'message-gallery');

    expect(mapMessageRowToVM).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'message-gallery', is_saved: false }),
      expect.objectContaining({
        payload: expect.objectContaining({
          attachments: [
            expect.objectContaining({
              url: 'org-1/channel-1/profile-1/image-1.png',
              storagePath: 'org-1/channel-1/profile-1/image-1.png',
            }),
            expect.objectContaining({
              url: 'org-1/channel-1/profile-1/image-2.png',
              storagePath: 'org-1/channel-1/profile-1/image-2.png',
            }),
          ],
        }),
      }),
    );
  });
});

describe('buildMessagesByChannelId', () => {
  it('builds channel messages with viewer-specific reaction state', async () => {
    getMessageRows.mockResolvedValueOnce(
      rowsOf({
        messages: [messageRow('message-channel-1', { sender_profile_id: 'profile-2' })],
        reactionCounts: [{ message_id: 'message-channel-1', emoji: '🔥', count: 1 }],
        reactions: [
          { message_id: 'message-channel-1', emoji: '🔥', account_id: 'account-2' },
        ],
        reactionProfiles: [{ account_id: 'account-2', id: 'profile-2' }],
      }),
    );

    await buildMessagesByChannelId({} as any, 'org-1', 'channel-1', {
      accountId: 'account-1',
      profileId: 'profile-1',
    });

    expect(getMessageRows).toHaveBeenCalledWith({}, 'org-1', {
      channelId: 'channel-1',
      limit: undefined,
      before: undefined,
      profileId: 'profile-1',
    });
    expect(mapMessageRowToVM).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        reactions: [
          { emoji: '🔥', count: 1, reactedByMe: false, sampleUserIds: ['profile-2'] },
        ],
      }),
    );
  });

  it('adds the profile’s session feedback to a session-complete payload', async () => {
    getMessageRows.mockResolvedValueOnce(
      rowsOf({
        messages: [messageRow('message-done', { type: 'session-complete' })],
        payloads: [{ message_id: 'message-done', payload: { scheduleId: 'schedule-1' } }],
      }),
    );
    listSessionCompletions.mockResolvedValueOnce({
      items: [
        {
          id: 'completion-1',
          scheduleId: 'schedule-1',
          occurrenceKey: '2026-12-20T10:00:00Z',
          rating: 5,
          ratedAt: '2026-12-20T12:00:00Z',
        },
      ],
      nextCursor: null,
      total: null,
    });

    await buildMessagesByChannelId({} as any, 'org-1', 'channel-1', {
      profileId: 'profile-1',
    });

    expect(mapMessageRowToVM).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        payload: expect.objectContaining({
          sessionCompletionId: 'completion-1',
          rating: 5,
        }),
      }),
    );
  });
});

describe('buildMessagesPageByChannelId', () => {
  it('passes the page and returns apps/api’s cursor', async () => {
    getMessageRows.mockResolvedValueOnce(
      rowsOf({
        messages: [messageRow('message-1')],
        hasMore: true,
        nextCursor: '2026-12-20T10:00:00Z',
      }),
    );

    const page = await buildMessagesPageByChannelId({} as any, 'org-1', 'channel-1', {
      limit: 30,
      beforeCreatedAt: '2026-12-21T00:00:00Z',
    });

    expect(getMessageRows).toHaveBeenCalledWith({}, 'org-1', {
      channelId: 'channel-1',
      limit: 30,
      before: '2026-12-21T00:00:00Z',
      profileId: undefined,
    });
    expect(page).toEqual({
      messages: [{ ids: { id: 'message-1' } }],
      hasMore: true,
      nextCursor: '2026-12-20T10:00:00Z',
    });
  });
});

describe('buildMessagesByThreadId', () => {
  it('reads the thread with its parent message, and attaches the thread to replies', async () => {
    getMessageRows.mockResolvedValueOnce(
      rowsOf({
        messages: [
          messageRow('parent'),
          messageRow('reply', { thread_parent_id: 'parent' }),
        ],
      }),
    );
    const thread = { ids: { id: 'thread-1' } };
    buildThreadById.mockResolvedValueOnce(thread);
    mapMessageRowToVM.mockImplementation((row: any) => ({
      ids: { id: row.id },
      social: {},
    }));

    const messages = await buildMessagesByThreadId({} as any, 'org-1', 'thread-1', {
      parentMessageId: 'parent',
      accountId: 'account-1',
    });

    expect(getMessageRows).toHaveBeenCalledWith({}, 'org-1', {
      threadId: 'thread-1',
      parentMessageId: 'parent',
      profileId: undefined,
    });
    expect(messages.map((message) => message.ids.id)).toEqual(['parent', 'reply']);
    expect(messages[1]?.social.thread).toBe(thread);
  });
});
