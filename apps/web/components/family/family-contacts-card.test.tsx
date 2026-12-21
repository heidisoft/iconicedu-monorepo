import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { FamilyContactVM } from '@iconicedu/shared-types';
import { FamilyContactsCard } from './family-contacts-card';

const { push, ensure } = vi.hoisted(() => ({ push: vi.fn(), ensure: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@iconicedu/web/lib/channels/ensure-direct-message', () => ({
  ensureDirectMessage: (_client: unknown, input: unknown) => ensure(input),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const lee: FamilyContactVM = {
  profileId: 'lee',
  displayName: 'Lee',
  avatarUrl: null,
  forFamily: true,
  classrooms: ['Algebra'],
  messaging: 'support',
  awayUntil: null,
  coverName: null,
};
const show = (...contacts: FamilyContactVM[]) =>
  render(
    <FamilyContactsCard
      contacts={contacts}
      orgId="org"
      orgSlug="academy"
      profileId="mum"
    />,
  );

beforeEach(() => vi.clearAllMocks());

it('shows nothing without a contact', () => {
  expect(show().container).toBeEmptyDOMElement();
});

it('says who they are, and sends messages through support', async () => {
  show(lee);
  expect(screen.getByRole('region', { name: 'Your contact' })).toHaveTextContent(
    'Looks after your family, Algebra',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Message support' }));
  expect(push).toHaveBeenCalledWith('/academy/support');
  expect(ensure).not.toHaveBeenCalled();
});

it('opens a direct message where the academy allows it', async () => {
  ensure.mockResolvedValue({ channelId: 'dm-1' });
  show({ ...lee, messaging: 'direct' });
  await userEvent.click(screen.getByRole('button', { name: 'Message Lee' }));
  expect(ensure).toHaveBeenCalledWith({
    orgId: 'org',
    profileId: 'mum',
    otherProfileId: 'lee',
  });
  await waitFor(() => expect(push).toHaveBeenCalledWith('/academy/dm/dm-1'));
});

it('falls back to support when that has just changed', async () => {
  ensure.mockResolvedValue(null);
  show({ ...lee, messaging: 'direct' });
  await userEvent.click(screen.getByRole('button', { name: 'Message Lee' }));
  await waitFor(() => expect(push).toHaveBeenCalledWith('/academy/support'));
});

it('says when they are away and who covers', () => {
  show({ ...lee, awayUntil: '2027-01-02', coverName: 'Sam' });
  expect(
    screen.getByText('Away until Jan 2, 2027. Sam is covering.'),
  ).toBeInTheDocument();
});
