import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';

import Page from '@iconicedu/web/app/(app)/[orgSlug]/c/[channelId]/page';

const messagesShellMock = vi.fn(() => null);
const enableSupportQueueRunMock = vi.fn(async () => false);
const enableThreadReplyFocusRunMock = vi.fn(async () => false);
const buildChannelByIdMock = vi.fn();
const getOrgAccessMock = vi.fn(
  async (): Promise<{ permissions: string[] } | null> => null,
);
const enableMessageTypeComposerRunMock = vi.fn(async () => true);
const enableAiRefineRunMock = vi.fn(async () => true);
const enableAiSuggestedRepliesRunMock = vi.fn(async () => true);
const enableMessageMarkUnreadRunMock = vi.fn(async () => false);
const enableMessageReplyReferenceRunMock = vi.fn(async () => true);
const enableNotificationConversationControlsRunMock = vi.fn(async () => false);
const enableMessageSendReliabilityRunMock = vi.fn(async () => false);

vi.mock('@iconicedu/ui-web', () => ({
  DashboardHeader: () => null,
}));

vi.mock('@iconicedu/web/app/(app)/[orgSlug]/messages/messages-shell-client', () => ({
  MessagesShellClient: (props: unknown) => messagesShellMock(props),
}));

const accessMock = vi.fn(
  async (): Promise<Record<string, unknown> | null> => ({ mode: 'member' }),
);
vi.mock('@iconicedu/web/lib/channels/conversation-access', () => ({
  getConversationAccess: () => accessMock(),
}));

vi.mock('@iconicedu/web/app/actions/messages', () => ({
  editTextMessageAction: vi.fn(),
  sendFileMessageAction: vi.fn(),
  sendFilesMessageAction: vi.fn(),
  sendTextMessageAction: vi.fn(),
  toggleMessageReactionAction: vi.fn(),
  toggleSavedMessageAction: vi.fn(),
  deleteMessageAction: vi.fn(),
  toggleHiddenMessageAction: vi.fn(),
  joinChannelAction: vi.fn(),
  setMessageAcknowledgementAction: vi.fn(),
  listMessageAcknowledgementsAction: vi.fn(),
}));

vi.mock('@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth', () => ({
  getDashboardAccountContext: vi.fn(async () => ({
    supabase: {},
    account: { id: 'account-1', org_id: 'org-1' },
  })),
  getDashboardProfileContext: vi.fn(async () => ({
    profileResponse: { data: { id: 'profile-1' } },
    currentUserProfile: { ids: { id: 'profile-1', orgId: 'org-1' } },
  })),
}));

vi.mock('@iconicedu/web/lib/channels/builders/channel.builder', () => ({
  buildChannelById: (...args: unknown[]) => buildChannelByIdMock(...args),
}));

vi.mock('@iconicedu/web/lib/admin/org-access.server', () => ({
  getOrgAccess: () => getOrgAccessMock(),
}));

vi.mock('@iconicedu/web/flags', () => ({
  enableThreadReplyFocus: {
    run: (...args: unknown[]) => enableThreadReplyFocusRunMock(...args),
  },
  enableMessageTypeComposer: {
    run: (...args: unknown[]) => enableMessageTypeComposerRunMock(...args),
  },
  enableAiRefine: {
    run: (...args: unknown[]) => enableAiRefineRunMock(...args),
  },
  enableAiSuggestedReplies: {
    run: (...args: unknown[]) => enableAiSuggestedRepliesRunMock(...args),
  },
  enableMessagePinning: { run: async () => false },
  enableMessageSearch: { run: async () => false },
  enableScheduledSend: { run: async () => false },
  enableMessageMarkUnread: {
    run: (...args: unknown[]) => enableMessageMarkUnreadRunMock(...args),
  },
  enableMessageReplyReference: {
    run: (...args: unknown[]) => enableMessageReplyReferenceRunMock(...args),
  },
  enableNotificationConversationControls: {
    run: (...args: unknown[]) => enableNotificationConversationControlsRunMock(...args),
  },
  enableMessageSendReliability: {
    run: (...args: unknown[]) => enableMessageSendReliabilityRunMock(...args),
  },
  enableChannelCommunications: { run: async () => false },
  enableAnnouncementTools: { run: async () => false },
  enableSupportQueue: { run: () => enableSupportQueueRunMock() },
}));

describe('d/c/[channelId] page', () => {
  it('passes currentUserId to MessagesShell', async () => {
    buildChannelByIdMock.mockResolvedValueOnce({
      ids: { id: 'channel-1', orgId: 'org-1' },
      basics: { kind: 'channel' },
      collections: {
        participants: [{ ids: { accountId: 'account-1' } }],
      },
    });
    const element = await Page({
      params: Promise.resolve({ orgSlug: 'iconic-academy', channelId: 'channel-1' }),
    });
    render(element as React.ReactElement);
    await waitFor(() => {
      expect(messagesShellMock).toHaveBeenCalledWith(
        expect.objectContaining({
          currentUserId: 'profile-1',
          currentUserProfile: { ids: { id: 'profile-1', orgId: 'org-1' } },
          readOnly: false,
          showCreateMessageTypeButton: true,
          showAiRefine: true,
          showAiSuggestedReplies: true,
        }),
      );
    });
  });

  it.each([
    { permissions: ['channels.view'], hrefs: [] },
    { permissions: ['channels.update'], hrefs: ['/i/admin/channels/channel-1'] },
  ])('offers the edit link for $permissions', async ({ permissions, hrefs }) => {
    messagesShellMock.mockClear();
    getOrgAccessMock.mockResolvedValueOnce({ permissions });
    buildChannelByIdMock.mockResolvedValueOnce({
      ids: { id: 'channel-1', orgId: 'org-1' },
      basics: { kind: 'channel' },
      collections: { participants: [] },
    });

    const element = await Page({
      params: Promise.resolve({ orgSlug: 'i', channelId: 'channel-1' }),
    });
    render(element as React.ReactElement);

    expect(messagesShellMock).toHaveBeenCalledWith(
      expect.objectContaining({
        headerMenuLinks: hrefs.map((href) => expect.objectContaining({ href })),
      }),
    );
  });

  it('threads the P1 messaging flags down to MessagesShellClient', async () => {
    buildChannelByIdMock.mockResolvedValueOnce({
      ids: { id: 'channel-1', orgId: 'org-1' },
      basics: { kind: 'channel' },
      collections: {
        participants: [{ ids: { accountId: 'account-1' } }],
      },
    });

    const element = await Page({
      params: Promise.resolve({ orgSlug: 'iconic-academy', channelId: 'channel-1' }),
    });
    render(element as React.ReactElement);

    await waitFor(() => {
      expect(messagesShellMock).toHaveBeenCalledWith(
        expect.objectContaining({
          enableMessageMarkUnread: false,
          enableMessageReplyReference: true,
          enableNotificationConversationControls: false,
          enableMessageAudience: false,
          enableStaffMessageReview: false,
        }),
      );
    });

    expect(enableMessageMarkUnreadRunMock).toHaveBeenCalledWith({
      identify: { profileId: 'profile-1' },
    });
  });

  it('passes the thread and reply from a notification link when thread focus is on', async () => {
    enableThreadReplyFocusRunMock.mockResolvedValueOnce(true);
    buildChannelByIdMock.mockResolvedValueOnce({
      ids: { id: 'channel-1', orgId: 'org-1' },
      basics: { kind: 'channel' },
      collections: {
        participants: [{ ids: { accountId: 'account-1' } }],
      },
    });

    const element = await Page({
      params: Promise.resolve({ orgSlug: 'iconic-academy', channelId: 'channel-1' }),
      searchParams: Promise.resolve({ thread: 'thread-1', message: 'reply-1' }),
    });
    render(element as React.ReactElement);

    await waitFor(() => {
      expect(messagesShellMock).toHaveBeenCalledWith(
        expect.objectContaining({
          enableThreadReplyFocus: true,
          focusThreadId: 'thread-1',
          focusReplyId: 'reply-1',
        }),
      );
    });
  });

  it.each([
    ['a parent in support', 'support', true, [], true],
    ['staff who answer support', 'support', true, ['support.answer'], false],
    ['another channel', 'general', true, [], false],
    ['the flag being off', 'support', false, [], false],
  ])(
    'offers asking in confidence for %s: %s',
    async (_case, purpose, flag, permissions, offerConfidential) => {
      messagesShellMock.mockClear();
      enableSupportQueueRunMock.mockResolvedValueOnce(flag);
      getOrgAccessMock.mockResolvedValueOnce({ permissions });
      buildChannelByIdMock.mockResolvedValueOnce({
        ids: { id: 'channel-1', orgId: 'org-1' },
        basics: { kind: 'channel', purpose },
        collections: { participants: [] },
      });
      const element = await Page({
        params: Promise.resolve({ orgSlug: 'i', channelId: 'channel-1' }),
      });
      render(element as React.ReactElement);
      expect(messagesShellMock).toHaveBeenCalledWith(
        expect.objectContaining({ offerConfidential }),
      );
    },
  );

  it('ignores thread links while thread focus is off', async () => {
    buildChannelByIdMock.mockResolvedValueOnce({
      ids: { id: 'channel-1', orgId: 'org-1' },
      basics: { kind: 'channel' },
      collections: {
        participants: [{ ids: { accountId: 'account-1' } }],
      },
    });

    const element = await Page({
      params: Promise.resolve({ orgSlug: 'iconic-academy', channelId: 'channel-1' }),
      searchParams: Promise.resolve({ thread: 'thread-1', message: 'reply-1' }),
    });
    render(element as React.ReactElement);

    await waitFor(() => {
      expect(messagesShellMock).toHaveBeenCalledWith(
        expect.objectContaining({
          enableThreadReplyFocus: false,
          focusThreadId: null,
          focusReplyId: null,
        }),
      );
    });
  });

  it.each([
    ['the access apps/api returns', { mode: 'observer', canPost: false }, false],
    ['read only when it cannot be asked', null, true],
  ])('passes %s', async (_case, access, readOnly) => {
    accessMock.mockResolvedValueOnce(access);
    buildChannelByIdMock.mockResolvedValueOnce({
      ids: { id: 'channel-1', orgId: 'org-1' },
      basics: { kind: 'channel' },
      collections: { participants: [] },
    });
    const element = await Page({
      params: Promise.resolve({ orgSlug: 'iconic-academy', channelId: 'channel-1' }),
    });
    render(element as React.ReactElement);
    expect(messagesShellMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ access, readOnly }),
    );
  });
});
