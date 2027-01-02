import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { MyCommunityResponse } from '@iconicedu/shared-types';
import { MyCommunity } from './my-community';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, post }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const mine: MyCommunityResponse = {
  hasAgreed: true,
  heldPosts: [
    {
      id: 'h1',
      channelId: 'c1',
      channelTopic: 'Grade 6 maths',
      content: 'My first question',
      createdAt: '2026-12-20T10:00:00Z',
    },
  ],
  publicationRequests: [
    {
      publicationId: 'p1',
      title: 'How much practice?',
      slug: 'how-much-1a2b3c4d',
      isLive: false,
      consent: 'pending',
      bodies: ['Twenty minutes a day'],
      authorName: 'Pat',
    },
    {
      publicationId: 'p2',
      title: 'Reading at home',
      slug: 'reading-1a2b3c4d',
      isLive: true,
      consent: 'agreed',
      bodies: ['We read together'],
      authorName: 'Pat',
    },
  ],
  blocked: [{ profileId: 'x', displayName: 'Rude Person', blockedAt: '2026-12-20' }],
};
const me = { orgId: 'org', profileId: 'pat' };

beforeEach(() => {
  get.mockReset().mockResolvedValue(mine);
  post.mockReset().mockResolvedValue({});
});

it('shows exactly what would be public before asking for a yes', async () => {
  const user = userEvent.setup();
  render(<MyCommunity {...me} />);
  const asked = await screen.findByRole('listitem', { name: 'How much practice?' });
  expect(within(asked).getByText('Twenty minutes a day')).toBeInTheDocument();
  expect(within(asked).getByText(/as “Pat”/)).toBeInTheDocument();
  await user.click(within(asked).getByRole('button', { name: 'Yes, publish it' }));
  expect(post).toHaveBeenCalledWith('/community/publications/p1/answer', {
    ...me,
    agree: true,
  });
});

it('lets someone take back their words, a waiting post and a block', async () => {
  const user = userEvent.setup();
  render(<MyCommunity {...me} />);
  const live = await screen.findByRole('listitem', { name: 'Reading at home' });
  expect(within(live).getByRole('link', { name: 'See the page' })).toHaveAttribute(
    'href',
    '/community/reading-1a2b3c4d',
  );
  await user.click(
    within(live).getByRole('button', { name: 'Stop publishing my words' }),
  );
  expect(post).toHaveBeenLastCalledWith('/community/publications/p2/answer', {
    ...me,
    agree: false,
  });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Take back' })).toBeEnabled(),
  );
  await user.click(screen.getByRole('button', { name: 'Take back' }));
  expect(post).toHaveBeenLastCalledWith('/community/held-posts/h1/withdraw', me);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Unblock Rude Person' })).toBeEnabled(),
  );
  await user.click(screen.getByRole('button', { name: 'Unblock Rude Person' }));
  expect(post).toHaveBeenLastCalledWith('/community/blocks/remove', {
    ...me,
    blockedProfileId: 'x',
  });
});

it('says when it was too late, and shows how things are now', async () => {
  const user = userEvent.setup();
  post.mockRejectedValue(new Error('A moderator has already decided this post.'));
  render(<MyCommunity {...me} />);
  await user.click(await screen.findByRole('button', { name: 'Take back' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('already decided');
  expect(get).toHaveBeenCalledTimes(2);
});

it('offers only taking things back while the community is off (ADR-040 §8)', async () => {
  const user = userEvent.setup();
  render(<MyCommunity {...me} communityOn={false} />);
  const asked = await screen.findByRole('listitem', { name: 'How much practice?' });
  expect(screen.getByRole('note')).toHaveTextContent('switched the community off');
  expect(within(asked).queryByRole('button', { name: 'Yes, publish it' })).toBeNull();
  await user.click(within(asked).getByRole('button', { name: 'No' }));
  expect(post).toHaveBeenCalledWith('/community/publications/p1/answer', {
    ...me,
    agree: false,
  });
  expect(screen.getByRole('button', { name: 'Unblock Rude Person' })).toBeInTheDocument();
});
