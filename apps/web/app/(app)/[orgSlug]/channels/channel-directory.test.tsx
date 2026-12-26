import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChannelDirectoryEntryVM } from '@iconicedu/shared-types';
import { ChannelDirectory } from './channel-directory';

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));

afterEach(() => vi.clearAllMocks());

const entry = (over: Partial<ChannelDirectoryEntryVM>): ChannelDirectoryEntryVM => ({
  channelId: 'lounge',
  topic: 'Parents lounge',
  description: 'For families',
  iconKey: null,
  themeKey: null,
  audienceKinds: ['guardian', 'staff'],
  memberCount: 3,
  isMember: false,
  ...over,
});

function setup(entries: ChannelDirectoryEntryVM[], join = vi.fn(async () => {})) {
  const leave = vi.fn(async () => {});
  render(
    <ChannelDirectory
      orgSlug="academy"
      orgId="org"
      entries={entries}
      joinChannel={join}
      leaveChannel={leave}
    />,
  );
  return { join, leave };
}

it('says who a channel is for, and joins it', async () => {
  const { join } = setup([entry({})]);
  expect(screen.getByText('3 members · For parents and staff')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Join Parents lounge' }));
  await waitFor(() =>
    expect(join).toHaveBeenCalledWith({ orgId: 'org', channelId: 'lounge' }),
  );
  expect(push).toHaveBeenCalledWith('/academy/c/lounge');
});

it('shows a community’s rules when joining asks for them', async () => {
  const join = vi.fn(async (input: { agreedToRules?: boolean }) =>
    input.agreedToRules ? null : { reason: 'agree_first', message: 'Agree first' },
  );
  setup([entry({})], join as never);
  fireEvent.click(screen.getByRole('button', { name: 'Join Parents lounge' }));
  fireEvent.click(await screen.findByRole('button', { name: 'I agree' }));
  await waitFor(() => expect(push).toHaveBeenCalledWith('/academy/c/lounge'));
  expect(join).toHaveBeenLastCalledWith({
    orgId: 'org',
    channelId: 'lounge',
    agreedToRules: true,
  });
});

it('opens or leaves a channel they are in', async () => {
  const { leave } = setup([entry({ isMember: true })]);
  expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute(
    'href',
    '/academy/c/lounge',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Leave Parents lounge' }));
  await waitFor(() => expect(leave).toHaveBeenCalled());
  expect(refresh).toHaveBeenCalled();
});

it('explains a refused join', async () => {
  setup(
    [entry({})],
    vi.fn(async () => Promise.reject(new Error('no'))),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Join Parents lounge' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not join');
});

it('says when there is nothing to join', () => {
  setup([]);
  expect(screen.getByText('There are no channels to join yet.')).toBeInTheDocument();
});
