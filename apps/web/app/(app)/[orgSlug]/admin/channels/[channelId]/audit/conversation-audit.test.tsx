import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AuditableConversation, AuditedMessage } from '@iconicedu/shared-types';
import { ConversationAudit } from './conversation-audit';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ post }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const conversation = {
  channelId: 'dm-1',
  kind: 'dm' as const,
  title: null,
  memberCount: 2,
  isSupport: false,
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
  replyCount: 0,
  lastReplyAt: null,
  sender: { ...conversation.participants[0]!, avatarUrl: null, themeKey: null },
  type: 'text',
  createdAt: '2026-12-12T10:00:00.000Z',
  text: `Words ${id}`,
  details: [],
  replyTo: null,
  visibleTo: null,
  attachments: [],
  reactions: [],
  earlierVersions: [],
  isHidden: false,
  deletedAt: null,
  deletedByName: null,
  isErased: false,
  isFlaggedByMe: false,
  ...change,
});

beforeEach(() => vi.resetAllMocks());

function open(change: Partial<AuditableConversation> = {}) {
  render(
    <ConversationAudit orgId="org-1" conversation={{ ...conversation, ...change }} />,
  );
  return userEvent.setup();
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
  const user = open();
  const submit = screen.getByRole('button', { name: 'Record and open' });
  await user.type(screen.getByLabelText(/Why do you need/), 'short');
  expect(submit).toBeDisabled();
  expect(post).not.toHaveBeenCalled();

  await user.type(screen.getByLabelText(/Why do you need/), ' but now long enough');
  await user.click(submit);
  expect(await screen.findByRole('note')).toHaveTextContent(
    'Read-only audit. It has been recorded.',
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
  // The erased message has nothing left to review.
  expect(
    screen
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent),
  ).toEqual([
    'Show older messages',
    expect.stringMatching(/^Flag the message from Mia Mum/),
    expect.stringMatching(/^Flag the message from Mia Mum/),
  ]);

  await user.click(screen.getByRole('button', { name: 'Show older messages' }));
  await screen.findByText('Words 1');
  expect(
    within(screen.getByRole('list', { name: 'Messages' })).getAllByText(/^Words/),
  ).toHaveLength(3);
});

it('says why an audit could not be opened', async () => {
  post.mockRejectedValue(new Error('Audit messages permission required'));
  const user = open();
  await user.type(screen.getByLabelText(/Why do you need/), 'A long enough reason');
  await user.click(screen.getByRole('button', { name: 'Record and open' }));
  expect(
    await screen.findByText('Audit messages permission required'),
  ).toBeInTheDocument();
});

it('flags a message for review, and says so on it', async () => {
  post
    .mockResolvedValueOnce({
      conversation,
      messages: [message('1'), message('2', { isFlaggedByMe: true })],
      nextCursor: null,
    })
    .mockRejectedValueOnce(new Error('Message not found'))
    .mockResolvedValueOnce({ reported: true });
  const user = open();
  await user.type(screen.getByLabelText(/Why do you need/), 'A long enough reason');
  await user.click(screen.getByRole('button', { name: 'Record and open' }));
  expect(await screen.findAllByText('Flagged for review')).toHaveLength(1);

  await user.click(screen.getByRole('button', { name: /^Flag the message from Mia/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Flag for review' });
  await user.click(within(dialog).getByRole('radio', { name: /Bullying/ }));
  await user.type(within(dialog).getByRole('textbox'), 'Second time');
  await user.click(within(dialog).getByRole('button', { name: 'Send report' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Message not found');

  await user.click(within(dialog).getByRole('button', { name: 'Send report' }));
  expect(post).toHaveBeenLastCalledWith(
    '/conversation-audit/org-1/dm-1/messages/1/flag',
    { reason: 'bullying', note: 'Second time' },
  );
  await user.click(await screen.findByRole('button', { name: 'Done' }));
  expect(screen.getAllByText('Flagged for review')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: /^Flag the message/ })).toBeNull();
});

it('opens a thread under its message, and flags a reply in it', async () => {
  const reply = message('r2', { threadParentId: '1', text: 'A reply' });
  post
    .mockResolvedValueOnce({
      conversation,
      messages: [
        message('1', { replyCount: 2, lastReplyAt: '2026-12-12T11:00:00.000Z' }),
      ],
      nextCursor: null,
    })
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ conversation, messages: [reply], nextCursor: 'more' })
    .mockResolvedValueOnce({
      conversation,
      messages: [message('r1', { threadParentId: '1', text: 'An earlier reply' })],
      nextCursor: null,
    })
    .mockResolvedValueOnce({ reported: true });
  const user = open({ kind: 'channel', title: 'Grade 4 maths', participants: [] });
  await user.type(screen.getByLabelText(/Why do you need/), 'A long enough reason');
  await user.click(screen.getByRole('button', { name: 'Record and open' }));
  expect(await screen.findByText('Grade 4 maths')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Show 2 replies' }));
  expect(await screen.findByText('Offline')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  const replies = await screen.findByRole('list', { name: 'Replies to Mia Mum' });
  expect(post).toHaveBeenLastCalledWith('/conversation-audit/org-1/dm-1/messages', {
    reason: 'A long enough reason',
    before: null,
    threadParentId: '1',
  });
  await user.click(screen.getByRole('button', { name: 'Show earlier replies' }));
  await within(replies).findByText('An earlier reply');
  expect(post).toHaveBeenLastCalledWith(
    '/conversation-audit/org-1/dm-1/messages',
    expect.objectContaining({ before: 'more', threadParentId: '1' }),
  );

  await user.click(within(replies).getAllByRole('button', { name: /^Flag/ })[1]!);
  const dialog = await screen.findByRole('dialog', { name: 'Flag for review' });
  await user.click(within(dialog).getByRole('radio', { name: /Bullying/ }));
  await user.click(within(dialog).getByRole('button', { name: 'Send report' }));
  await user.click(await screen.findByRole('button', { name: 'Done' }));
  expect(within(replies).getByText('Flagged for review')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Hide 2 replies' }));
  expect(screen.queryByText('A reply')).toBeNull();
});

it('shows cards, files and who a private message was for', async () => {
  post.mockResolvedValueOnce({
    conversation,
    messages: [
      message('1', {
        type: 'lesson-assignment',
        text: 'For Monday',
        details: ['Homework 3', 'Pages 4 to 6'],
      }),
      message('2', {
        text: null,
        type: 'image',
        attachments: [
          { name: 'desk.png', url: 'https://files.test/desk.png', kind: 'image' },
          { name: 'notes.pdf', url: null, kind: 'file' },
        ],
      }),
      message('3', { visibleTo: ['Tina Tutor'] }),
      message('4', { visibleTo: [] }),
      message('5', { replyTo: { senderName: 'Tina Tutor', snippet: 'See you' } }),
    ],
    nextCursor: null,
  });
  const user = open({ isSupport: true });
  await user.type(screen.getByLabelText(/Why do you need/), 'A long enough reason');
  await user.click(screen.getByRole('button', { name: 'Record and open' }));
  expect(await screen.findByText('Assignment')).toBeInTheDocument();
  expect(screen.getByText('Pages 4 to 6')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'desk.png' })).toBeInTheDocument();
  expect(screen.getByText('notes.pdf (file no longer available)')).toBeInTheDocument();
  expect(screen.getByText('Only shown to Tina Tutor')).toBeInTheDocument();
  expect(screen.getByText('Only shown to the sender')).toBeInTheDocument();
  expect(screen.getByText(/See you/)).toBeInTheDocument();
  expect(screen.getByRole('note')).toHaveTextContent('Confidential questions');
});
