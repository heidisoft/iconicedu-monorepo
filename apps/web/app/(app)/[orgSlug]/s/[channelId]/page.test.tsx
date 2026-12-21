import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';

import Page from '@iconicedu/web/app/(app)/[orgSlug]/s/[channelId]/page';

const learningSpaceShellMock = vi.fn(() => null);
const enableThreadReplyFocusRunMock = vi.fn(async () => false);
const buildChannelByIdMock = vi.fn();
const enableMessageTypeComposerRunMock = vi.fn(async () => true);
const enableAiRefineRunMock = vi.fn(async () => true);
const enableAiSuggestedRepliesRunMock = vi.fn(async () => true);
const enableP1MessagingFlagRunMock = vi.fn(async () => false);
const enableMessageSendReliabilityRunMock = vi.fn(async () => false);

vi.mock('@iconicedu/ui-web', () => ({
  DashboardHeader: () => null,
}));

vi.mock('@iconicedu/web/app/(app)/[orgSlug]/s/[channelId]/learning-space-shell', () => ({
  LearningSpaceShell: (props: unknown) => learningSpaceShellMock(props),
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

vi.mock('@iconicedu/web/lib/spaces/builders/learning-space.builder', () => ({
  buildLearningSpaceByChannelId: vi.fn(async () => null),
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
    run: (...args: unknown[]) => enableP1MessagingFlagRunMock(...args),
  },
  enableMessageReplyReference: {
    run: (...args: unknown[]) => enableP1MessagingFlagRunMock(...args),
  },
  enableNotificationConversationControls: {
    run: (...args: unknown[]) => enableP1MessagingFlagRunMock(...args),
  },
  enableMessageSendReliability: {
    run: (...args: unknown[]) => enableMessageSendReliabilityRunMock(...args),
  },
  enableChannelCommunications: { run: async () => false },
}));

describe('d/s/[channelId] page', () => {
  it('passes currentUserId to LearningSpaceShell', async () => {
    buildChannelByIdMock.mockResolvedValueOnce({
      ids: { id: 'channel-1', orgId: 'org-1' },
      collections: { participants: [{ ids: { accountId: 'account-1' } }] },
    });
    const element = await Page({
      params: Promise.resolve({ orgSlug: 'iconic-academy', channelId: 'channel-1' }),
    });
    render(element as React.ReactElement);
    await waitFor(() => {
      expect(learningSpaceShellMock).toHaveBeenCalledWith(
        expect.objectContaining({
          currentUserId: 'profile-1',
          currentUserProfile: { ids: { id: 'profile-1', orgId: 'org-1' } },
          readOnly: false,
          showCreateMessageTypeButton: true,
          enableMessageAudience: false,
          enableStaffMessageReview: false,
          showAiRefine: true,
          showAiSuggestedReplies: true,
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
      basics: { kind: 'channel', purpose: 'learning-space' },
      collections: { participants: [] },
    });
    const element = await Page({
      params: Promise.resolve({ orgSlug: 'iconic-academy', channelId: 'channel-1' }),
    });
    render(element as React.ReactElement);
    expect(learningSpaceShellMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ access, readOnly }),
    );
  });
});
