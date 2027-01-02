/* @vitest-environment jsdom */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  NO_CONVERSATION_ACCESS,
  type ChannelVM,
  type ConversationAccessVM,
  type MessageVM,
} from '@iconicedu/shared-types';

import { MessagesStateProvider } from './context/messages-state-provider';
import { MessageBase } from './message-base';

const sender = {
  ids: { id: 'tutor', orgId: 'org-1', accountId: 'account-tutor' },
  kind: 'educator',
  profile: { displayName: 'Tutor', avatar: { url: null, source: 'seed' } },
  prefs: {},
  meta: {},
  ui: { themeKey: null },
};
const message = {
  ids: { id: 'message-1', orgId: 'org-1' },
  core: {
    type: 'text',
    sender,
    createdAt: '2026-12-01T10:00:00.000Z',
    visibility: { type: 'all' },
  },
  social: { reactions: [] },
  state: {},
  content: { text: 'Hello' },
} as unknown as MessageVM;

function show(access: Partial<ConversationAccessVM>) {
  render(
    <MessagesStateProvider
      channel={{ collections: { participants: [] } } as unknown as ChannelVM}
      access={{ ...NO_CONVERSATION_ACCESS, mode: 'member', isMember: true, ...access }}
    >
      <MessageBase
        message={message}
        onOpenThread={vi.fn()}
        onProfileClick={vi.fn()}
        currentUserId="parent"
      />
    </MessagesStateProvider>,
  );
}

describe('message controls follow the conversation access', () => {
  it('turns off reactions and replies separately', () => {
    show({ canReact: true, canReply: false });
    expect(screen.getByRole('button', { name: 'Add emoji' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Reply' })).toBeDisabled();
  });

  it('keeps replies when only reactions are off', () => {
    show({ canReact: false, canReply: true });
    expect(screen.getByRole('button', { name: 'Add emoji' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reply' })).toBeEnabled();
  });
});
