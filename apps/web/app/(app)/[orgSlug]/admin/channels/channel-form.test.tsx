import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { channelCreateDefaults } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';
import type { ChannelCreatePayload } from '@iconicedu/shared-types';
import type { ChannelDetail } from '@iconicedu/web/lib/admin/channel-detail';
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

function person(id: string, displayName: string) {
  return { ids: { id }, kind: 'guardian', profile: { displayName } } as never;
}

const DETAIL: ChannelDetail = {
  id: 'chan-1',
  orgId: 'org-1',
  basics: {
    kind: 'channel',
    purpose: 'general',
    topic: 'Tutors',
    iconKey: null,
    description: null,
    visibility: 'private',
  },
  ui: { themeKey: 'teal' },
  postingPolicy: { kind: 'staff-only', allowThreads: true, allowReactions: true },
  membership: { joinMode: 'invite', audienceKinds: null },
  liveSession: { enabled: false, provider: 'daily', mode: 'video', joinUrl: null },
  status: 'active',
  participants: [person('tutor', 'Tina Tutor'), person('mum', 'Mia Mum')],
  managerIds: ['tutor'],
  unlistedMembers: [{ profileId: 'gone', roleInChannel: null }],
  capabilities: ['has_homework'],
};

function renderEdit(detail: Partial<ChannelDetail> = {}) {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({ success: true }),
  } as Response);
  render(
    <ChannelForm
      orgSlug="iconic-academy"
      mode="edit"
      channelId="chan-1"
      initialData={{ ...DETAIL, ...detail }}
      participantOptions={DETAIL.participants}
    />,
  );
  return () =>
    JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
      .payload as ChannelCreatePayload;
}

it('starts from the type and offers only what it allows', async () => {
  stubParticipants();
  render(<ChannelForm orgSlug="iconic-academy" mode="create" />);
  const user = userEvent.setup();
  const access = () => screen.getByLabelText('Who can use this conversation');
  expect(access()).toHaveTextContent('Who can postMembers.');

  await user.click(screen.getByLabelText('Type'));
  // Direct messages and classroom channels have their own places.
  expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual([
    'Announcements',
    'General',
    'Support',
  ]);
  await user.click(screen.getByRole('option', { name: 'Announcements' }));
  expect(access()).toHaveTextContent('Post announcements');
  expect(screen.getByLabelText('Allow threads')).not.toBeChecked();
  expect(screen.queryByRole('tab', { name: 'Live sessions' })).not.toBeInTheDocument();

  await user.click(screen.getByLabelText('Type'));
  await user.click(await screen.findByRole('option', { name: 'Support' }));
  expect(access()).toHaveTextContent('Each person sees their own questions');
  expect(screen.queryByRole('tab', { name: 'Messaging' })).not.toBeInTheDocument();
}, 15000);

it('keeps managers, inactive members and hidden features when saving', async () => {
  const saved = renderEdit();
  const user = userEvent.setup();
  expect(screen.getByLabelText('Tina Tutor')).toBeChecked();
  expect(screen.getByText(/1 member’s account isn’t active/)).toBeInTheDocument();
  expect(screen.getByLabelText('Type')).toBeDisabled();
  await user.click(screen.getByLabelText('Mia Mum'));
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(push).toHaveBeenCalled());
  expect(saved()).toMatchObject({
    participants: [
      { profileId: 'tutor', roleInChannel: 'manager' },
      { profileId: 'mum', roleInChannel: 'manager' },
      { profileId: 'gone', roleInChannel: null },
    ],
    capabilities: ['has_homework'],
  });
}, 15000);

it('still offers a saved setting its type no longer has', async () => {
  renderEdit({
    basics: { ...DETAIL.basics, purpose: 'announcements' },
    postingPolicy: { kind: 'everyone', allowThreads: true, allowReactions: true },
  });
  expect(screen.getByLabelText('Who can post')).toHaveTextContent('Anyone who can join');
});

it('sends announcements to families, tutors and staff, and lets staff add students', async () => {
  stubParticipants();
  render(<ChannelForm orgSlug="iconic-academy" mode="create" />);
  const user = userEvent.setup();
  await user.click(screen.getByLabelText('Type'));
  await user.click(await screen.findByRole('option', { name: 'Announcements' }));
  // Only one way in, so there is no choice to show.
  expect(screen.queryByLabelText('Who’s in it')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Who can use this conversation')).toHaveTextContent(
    'Parents, tutors and staff: everyone, added as they sign up.',
  );
  expect(screen.getByLabelText('Students')).not.toBeChecked();
  await user.click(screen.getByLabelText('Students'));
  expect(screen.getByLabelText('Who can use this conversation')).toHaveTextContent(
    'Anyone in the organization: everyone',
  );
  await user.click(screen.getByLabelText('Staff'));
  await user.click(screen.getByLabelText('Students'));
  await user.click(screen.getByLabelText('Parents'));
  await user.click(screen.getByLabelText('Tutors'));
  expect(screen.getByRole('alert')).toHaveTextContent('Choose who the channel is for.');
}, 15000);

it('starts a staff room or tutors’ lounge that keeps itself up to date', async () => {
  stubParticipants();
  render(<ChannelForm orgSlug="iconic-academy" mode="create" />);
  const user = userEvent.setup();
  await user.click(screen.getByLabelText('Start from'));
  await user.click(await screen.findByRole('option', { name: 'Tutors’ lounge' }));
  expect(screen.getByLabelText(/Name/)).toHaveValue('Tutors’ lounge');
  expect(screen.getByLabelText('Who’s in it')).toHaveTextContent(
    'Everyone in the audience',
  );
  expect(screen.getByLabelText('Tutors')).toBeChecked();
  expect(screen.getByLabelText('Staff')).toBeChecked();
  expect(screen.getByLabelText('Parents')).not.toBeChecked();

  await user.click(screen.getByLabelText('Start from'));
  await user.click(await screen.findByRole('option', { name: 'Staff room' }));
  expect(screen.getByLabelText(/Name/)).toHaveValue('Staff room');
  expect(screen.getByLabelText('Tutors')).not.toBeChecked();
}, 15000);

it('opens a general channel to an audience', async () => {
  const saved = renderEdit();
  const user = userEvent.setup();
  expect(screen.queryByLabelText('Visibility')).not.toBeInTheDocument();
  await user.click(screen.getByLabelText('Who’s in it'));
  await user.click(await screen.findByRole('option', { name: 'Open to join' }));
  // Students are left out until someone includes them.
  expect(screen.getByLabelText('Students')).not.toBeChecked();
  expect(screen.getByLabelText('Who can use this conversation')).toHaveTextContent(
    'Parents, tutors and staff can find and join it.',
  );
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(push).toHaveBeenCalled());
  expect(saved()).toMatchObject({
    basics: { visibility: 'public' },
    membership: { joinMode: 'open', audienceKinds: ['guardian', 'educator', 'staff'] },
  });
}, 15000);

it('leaves the members of an automatic channel to its audience', () => {
  renderEdit({
    basics: { ...DETAIL.basics, purpose: 'announcements' },
    membership: { joinMode: 'automatic', audienceKinds: ['guardian'] },
  });
  expect(screen.getByText(/nobody is added or removed here/)).toBeInTheDocument();
  expect(screen.getByText('2 members')).toBeInTheDocument();
  expect(screen.queryByPlaceholderText('Add participant')).not.toBeInTheDocument();
  // Managers can still be marked.
  expect(screen.getByLabelText('Tina Tutor')).toBeChecked();
});

it('leaves a direct message to the people in it', () => {
  renderEdit({ basics: { ...DETAIL.basics, kind: 'dm' } });
  expect(screen.getByLabelText(/^Name/)).toBeDisabled();
  expect(screen.getByText('Tina Tutor')).toBeInTheDocument();
  expect(screen.queryByText('Managers')).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'Messaging' })).not.toBeInTheDocument();
});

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

it('makes a community for adults, with its settings and nobody put in it', async () => {
  const user = userEvent.setup();
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({ success: true, data: [] }),
  } as Response);
  render(<ChannelForm orgSlug="iconic-academy" mode="create" communityEnabled />);
  await user.type(screen.getByLabelText(/Name/), 'Grade 6 maths');
  await user.click(screen.getByRole('combobox', { name: 'Type' }));
  await user.click(await screen.findByRole('option', { name: 'Community' }));

  expect(screen.queryByRole('tab', { name: 'Participants' })).toBeNull();
  expect(screen.queryByRole('checkbox', { name: /Students/ })).toBeNull();
  expect(screen.getByRole('checkbox', { name: /Parents/ })).toBeChecked();
  await user.click(screen.getByRole('button', { name: /Create|Save/ }));

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/channels/create',
      expect.anything(),
    ),
  );
  const call = fetchMock.mock.calls.find(([url]) => url === '/api/admin/channels/create');
  expect(JSON.parse(String(call![1]!.body))).toMatchObject({
    basics: { purpose: 'community', visibility: 'public' },
    membership: { joinMode: 'open', audienceKinds: ['guardian', 'educator', 'staff'] },
    community: { slowModeSeconds: 0, approvalPosts: 3 },
    participants: [],
  });
});

it('offers Community only where it is switched on', async () => {
  const user = userEvent.setup();
  stubParticipants();
  render(<ChannelForm orgSlug="iconic-academy" mode="create" />);
  await user.click(screen.getByRole('combobox', { name: 'Type' }));
  expect(await screen.findByRole('option', { name: 'Support' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'Community' })).toBeNull();
});
