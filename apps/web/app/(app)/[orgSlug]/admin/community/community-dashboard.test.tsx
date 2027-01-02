import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type {
  CommunityOverviewResponse,
  PublicationDraftVM,
} from '@iconicedu/shared-types';
import { CommunityDashboard, durationWords } from './community-dashboard';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, post }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const overview: CommunityOverviewResponse = {
  heldPosts: [
    {
      id: 'h1',
      channelId: 'c1',
      channelTopic: 'Grade 6 maths',
      authorProfileId: 'pat',
      authorName: 'Pat Parent',
      authorKind: 'guardian',
      isReply: true,
      replyingTo: 'How much practice?',
      content: 'Call me on 0171 234 5678',
      reasons: ['contact_details'],
      createdAt: '2026-12-20T10:00:00Z',
    },
  ],
  publications: [
    {
      id: 'p1',
      title: 'How much practice is enough?',
      slug: 'how-much-1a2b3c4d',
      channelTopic: 'Grade 6 maths',
      createdAt: '2026-12-20T10:00:00Z',
      status: 'published',
      isLive: false,
      items: [
        { authorName: 'Pat', isQuestion: true, consent: 'agreed' },
        { authorName: 'Tam', isQuestion: false, consent: 'pending' },
      ],
    },
  ],
  measures: [
    {
      channelId: 'c1',
      topic: 'Grade 6 maths',
      members: 12,
      questions: 9,
      dueQuestions: 8,
      answeredInADay: 6,
      held: 4,
      waiting: 1,
      medianMinutesToDecide: 200,
      reports: 1,
      childSafetyReports: null,
    },
  ],
  moderators: ['Mo Moderator'],
};
const draft: PublicationDraftVM = {
  rootMessageId: 'm1',
  channelTopic: 'Grade 6 maths',
  items: [
    {
      messageId: 'm1',
      authorName: 'Pat',
      authorKind: 'guardian',
      body: 'How much?',
      problems: [],
    },
    {
      messageId: 'm2',
      authorName: 'Tam',
      authorKind: 'educator',
      body: 'See www.example.com',
      problems: ['link'],
    },
    {
      messageId: 'm3',
      authorName: 'Ana',
      authorKind: 'guardian',
      body: 'Daily',
      problems: [],
    },
  ],
};

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  get.mockImplementation(async (path: string) =>
    path.includes('/threads/') ? draft : overview,
  );
  post.mockResolvedValue({ ...overview, heldPosts: [] });
});

it('approves a waiting post, or sends it back with a reason', async () => {
  const user = userEvent.setup();
  render(<CommunityDashboard orgId="org" />);
  const waiting = await screen.findByRole('listitem', { name: 'Post by Pat Parent' });
  expect(
    within(waiting).getByText('Replying to: How much practice?'),
  ).toBeInTheDocument();
  await user.click(within(waiting).getByRole('button', { name: 'Send back' }));
  expect(within(waiting).getByRole('button', { name: 'Send back' })).toBeDisabled();
  await user.type(within(waiting).getByLabelText('Tell Pat Parent why'), 'No numbers');
  await user.click(within(waiting).getByRole('button', { name: 'Send back' }));
  expect(post).toHaveBeenCalledWith('/community/admin/held-posts/h1', {
    orgId: 'org',
    decision: 'return',
    response: 'No numbers',
  });
  expect(await screen.findByText('Nothing is waiting')).toBeInTheDocument();
});

it('reads again when someone else decided first', async () => {
  const user = userEvent.setup();
  post.mockRejectedValue(new Error('Someone has already decided this post'));
  render(<CommunityDashboard orgId="org" />);
  await user.click(await screen.findByRole('button', { name: 'Approve' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('already decided');
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
});

it('asks the authors only once links and contact details are out', async () => {
  const user = userEvent.setup();
  render(<CommunityDashboard orgId="org" initialPublishId="m1" />);
  const editor = await screen.findByRole('region', { name: 'Publish as a page' });
  const ask = within(editor).getByRole('button', { name: 'Ask the authors' });
  await user.type(within(editor).getByLabelText('Title'), 'How much practice?');
  expect(ask).toBeDisabled();
  const reply = within(editor).getByLabelText('Tam’s reply');
  await user.clear(reply);
  await user.type(reply, 'Twenty minutes');
  await user.click(within(editor).getByRole('checkbox', { name: 'Include Ana’s reply' }));
  await user.click(ask);
  expect(post).toHaveBeenCalledWith('/community/admin/publications', {
    orgId: 'org',
    rootMessageId: 'm1',
    title: 'How much practice?',
    items: [
      { messageId: 'm1', body: 'How much?' },
      { messageId: 'm2', body: 'Twenty minutes' },
    ],
  });
  await waitFor(() =>
    expect(screen.queryByRole('region', { name: 'Publish as a page' })).toBeNull(),
  );
});

it('shows who has agreed, and takes a page down', async () => {
  const user = userEvent.setup();
  render(<CommunityDashboard orgId="org" />);
  await user.click(await screen.findByRole('tab', { name: 'Public pages' }));
  expect(
    await screen.findByText('Pat: agreed · Tam: not answered yet'),
  ).toBeInTheDocument();
  expect(screen.getByText('Not public')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /^Take down/ }));
  expect(post).toHaveBeenCalledWith('/community/admin/publications/p1/withdraw', {
    orgId: 'org',
  });
});

it('shows how a topic is going, without child-safety counts for those who may not know', async () => {
  const user = userEvent.setup();
  render(<CommunityDashboard orgId="org" />);
  await user.click(await screen.findByRole('tab', { name: 'How it’s going' }));
  const table = await screen.findByRole('table', { name: 'Community measures' });
  expect(within(table).getByText('6 of 8')).toBeInTheDocument();
  expect(within(table).getByText('3 h 20 min')).toBeInTheDocument();
  expect(within(table).queryByText('Child-safety reports')).toBeNull();
  expect(screen.getByText(/Moderators: Mo Moderator/)).toBeInTheDocument();
});

it('puts waits in words', () => {
  expect(durationWords(null)).toBe('No posts yet');
  expect(durationWords(12.4)).toBe('12 min');
  expect(durationWords(120)).toBe('2 h');
});
