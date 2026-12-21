import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AuditedMessage } from '@iconicedu/shared-types';
import { ConversationAudit } from './conversation-audit';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, post }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const conversation = {
  channelId: 'dm-1',
  kind: 'dm' as const,
  status: 'active' as const,
  participants: [
    { id: 'mum', displayName: 'Mia Mum', kind: 'guardian' },
    { id: 'tutor', displayName: 'Tina Tutor', kind: 'educator' },
  ],
  lastMessageAt: '2026-12-12T10:00:00.000Z',
};
const message = (id: string, change: Partial<AuditedMessage> = {}): AuditedMessage => ({
  id,
  threadParentId: null,
  sender: conversation.participants[0]!,
  type: 'text',
  createdAt: '2026-12-12T10:00:00.000Z',
  text: `Words ${id}`,
  attachments: [],
  reactions: [],
  earlierVersions: [],
  isHidden: false,
  deletedAt: null,
  deletedByName: null,
  isErased: false,
  ...change,
});

beforeEach(() => {
  vi.resetAllMocks();
  get.mockResolvedValue({ conversations: [conversation], hasMore: false });
});

async function choose() {
  const user = userEvent.setup();
  render(<ConversationAudit orgId="org-1" />);
  await user.type(screen.getByLabelText('Person’s name'), 'Mia');
  await user.click(screen.getByRole('button', { name: 'Find conversations' }));
  await user.click(
    await screen.findByRole('button', { name: /^Audit the conversation/ }),
  );
  return user;
}

it('reads nothing until a reason is given, then shows edits and deletions', async () => {
  post
    .mockResolvedValueOnce({
      conversation,
      messages: [
        message('2', {
          earlierVersions: [{ text: 'First try', replacedAt: '2026-12-12T10:01:00Z' }],
        }),
        message('3', { deletedAt: '2026-12-12T11:00:00Z', deletedByName: 'Tina Tutor' }),
        message('4', { deletedAt: '2026-10-01T11:00:00Z', text: null, isErased: true }),
      ],
      nextCursor: 'older',
    })
    .mockResolvedValueOnce({ conversation, messages: [message('1')], nextCursor: null });
  const user = await choose();
  const open = screen.getByRole('button', { name: 'Record and open' });
  await user.type(screen.getByLabelText(/Why do you need/), 'short');
  expect(open).toBeDisabled();
  expect(post).not.toHaveBeenCalled();

  await user.type(screen.getByLabelText(/Why do you need/), ' but now long enough');
  await user.click(open);
  expect(await screen.findByRole('note')).toHaveTextContent(
    'Read-only audit of the conversation between Mia Mum, Tina Tutor',
  );
  expect(post).toHaveBeenCalledWith('/conversation-audit/org-1/dm-1/messages', {
    reason: 'short but now long enough',
    before: null,
  });
  expect(screen.getByText('First try')).toBeInTheDocument();
  expect(screen.getByText(/Deleted .* by Tina Tutor/)).toBeInTheDocument();
  expect(screen.getByText(/The content has been erased/)).toBeInTheDocument();
  // Nothing to write, react or act with.
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
    'Close',
    'Show older messages',
  ]);

  await user.click(screen.getByRole('button', { name: 'Show older messages' }));
  await screen.findByText('Words 1');
  expect(
    within(screen.getByRole('list', { name: 'Messages' })).getAllByText(/^Words/),
  ).toHaveLength(3);

  // The next conversation needs its own reason.
  await user.click(screen.getByRole('button', { name: 'Close' }));
  await user.click(screen.getByRole('button', { name: /^Audit the conversation/ }));
  expect(screen.getByLabelText(/Why do you need/)).toHaveValue('');
});

it('says why an audit could not be opened', async () => {
  post.mockRejectedValue(new Error('Audit direct messages permission required'));
  const user = await choose();
  await user.type(screen.getByLabelText(/Why do you need/), 'A long enough reason');
  await user.click(screen.getByRole('button', { name: 'Record and open' }));
  expect(
    await screen.findByText('Audit direct messages permission required'),
  ).toBeInTheDocument();
});
