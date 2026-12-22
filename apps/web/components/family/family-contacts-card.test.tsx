import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { FamilyContactVM } from '@iconicedu/shared-types';
import { FamilyContactsCard } from './family-contacts-card';

const { push, ensure, ask } = vi.hoisted(() => ({
  push: vi.fn(),
  ensure: vi.fn(),
  ask: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@iconicedu/web/lib/channels/ensure-direct-message', () => ({
  ensureDirectMessage: (_client: unknown, input: unknown) => ensure(input),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({ createApiClient: () => ({}) }));
vi.mock('@iconicedu/web/lib/api/staff-assignments', () => ({
  staffAssignmentsApi: { ask: (_api: unknown, input: unknown) => ask(input) },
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

it('says who they are, and asks them a question right there', async () => {
  ask.mockResolvedValue({ channelId: 'support-1', messageId: 'm-1' });
  show(lee);
  expect(screen.getByRole('region', { name: 'Your contact' })).toHaveTextContent(
    'Looks after your family, Algebra',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Ask Lee a question' }));
  const dialog = await screen.findByRole('dialog', { name: 'Ask a question' });
  expect(dialog).toHaveTextContent('Goes to Lee, who looks after your family.');
  await userEvent.type(screen.getByLabelText('Your question'), '  When is pickup?  ');
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(ask).toHaveBeenCalledWith({
    orgId: 'org',
    content: 'When is pickup?',
    clientMessageId: expect.any(String),
  });
  expect(await screen.findByRole('dialog', { name: 'Question sent' })).toHaveTextContent(
    'Lee will reply in Support.',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Open the conversation' }));
  expect(push).toHaveBeenCalledWith('/academy/c/support-1');
  expect(ensure).not.toHaveBeenCalled();
});

it('keeps the question and says why when it isn’t sent', async () => {
  ask.mockRejectedValue(new Error('Your academy hasn’t set up support yet.'));
  show(lee);
  await userEvent.click(screen.getByRole('button', { name: 'Ask Lee a question' }));
  await userEvent.type(await screen.findByLabelText('Your question'), 'Hello');
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Your academy hasn’t set up support yet.',
  );
  expect(screen.getByLabelText('Your question')).toHaveValue('Hello');
});

it('names who covers while the contact is away', async () => {
  show({ ...lee, awayUntil: '2027-01-02', coverName: 'Sam' });
  await userEvent.click(screen.getByRole('button', { name: 'Ask Lee a question' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent(
    'Sam will answer while Lee is away.',
  );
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
