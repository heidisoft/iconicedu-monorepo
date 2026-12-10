import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ChannelForm } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-form';

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/iconic-academy/admin/channels/new',
  useRouter: () => ({ push, refresh: vi.fn() }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  push.mockReset();
});

function stubParticipants() {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({ data: [] }),
  } as Response);
}

it('splits the editor into tabs and keeps every tab mounted', () => {
  stubParticipants();
  render(<ChannelForm orgSlug="iconic-academy" mode="create" />);

  for (const name of [
    'Basics',
    'Participants',
    'Messaging',
    'Live sessions',
    'Appearance',
  ]) {
    expect(screen.getByRole('tab', { name })).toBeInTheDocument();
  }
  expect(screen.getByRole('tab', { name: 'Basics' })).toHaveAttribute(
    'data-state',
    'active',
  );
  // Fields on a hidden tab are still in the form, so one Save sends them all.
  expect(screen.getByLabelText(/Name/)).toBeInTheDocument();
});

it('returns to Basics and flags it when saving without a name', () => {
  stubParticipants();
  render(
    <ChannelForm
      orgSlug="iconic-academy"
      mode="create"
      backHref="/iconic-academy/admin/channels?view=dms"
    />,
  );

  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Messaging' }));
  expect(screen.getByRole('tab', { name: 'Messaging' })).toHaveAttribute(
    'data-state',
    'active',
  );

  fireEvent.click(screen.getByRole('button', { name: 'Create channel' }));

  const basics = screen.getByRole('tab', { name: /Basics/ });
  expect(basics).toHaveAttribute('data-state', 'active');
  expect(basics).toHaveTextContent('(needs attention)');
  expect(screen.getByText('Channel name is required.')).toBeInTheDocument();
  expect(push).not.toHaveBeenCalled();
});

it('cancels back to the list it was opened from', () => {
  stubParticipants();
  render(
    <ChannelForm
      orgSlug="iconic-academy"
      mode="create"
      backHref="/iconic-academy/admin/channels?view=dms"
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  expect(push).toHaveBeenCalledWith('/iconic-academy/admin/channels?view=dms');
});
