import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { channelCreateDefaults } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';
import { ChannelForm } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-form';

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/iconic-academy/admin/channels/new',
  useRouter: () => ({ push, refresh: vi.fn() }),
}));

if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => undefined;
}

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

it('creates a channel of the list’s type and returns to that list', async () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (url) =>
      ({
        ok: true,
        json: async () =>
          String(url).endsWith('/create') ? { success: true } : { data: [] },
      }) as Response,
  );
  render(
    <ChannelForm
      orgSlug="iconic-academy"
      mode="create"
      backHref="/iconic-academy/admin/channels/support"
      createDefaults={channelCreateDefaults('support')}
    />,
  );
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/Name/), 'Parent Lounge');
  await user.click(screen.getByLabelText('Icon'));
  await user.click(await screen.findByRole('option', { name: 'Support' }));
  await user.click(screen.getByRole('button', { name: 'Create channel' }));

  await waitFor(() =>
    expect(push).toHaveBeenCalledWith('/iconic-academy/admin/channels/support'),
  );
  const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/create'));
  expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
    basics: {
      topic: 'Parent Lounge',
      iconKey: 'life-buoy',
      kind: 'channel',
      purpose: 'support',
    },
  });
}, 15000);

it('starts a new channel as what its list shows', () => {
  expect(channelCreateDefaults('all')).toEqual({ kind: 'channel', purpose: 'general' });
  expect(channelCreateDefaults('dms')).toEqual({ kind: 'dm', purpose: 'general' });
  // A classroom's own channel is made with the classroom.
  expect(channelCreateDefaults('classrooms').purpose).toBe('general');
});

it('uses the participants loaded with the page instead of fetching them', () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch');
  render(<ChannelForm orgSlug="iconic-academy" mode="create" participantOptions={[]} />);
  expect(fetchMock).not.toHaveBeenCalled();
});
