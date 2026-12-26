import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { FamilyContactVM } from '@iconicedu/shared-types';
import { FamilyContactChip } from './family-contact-chip';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const contact = (displayName: string): FamilyContactVM => ({
  profileId: displayName.toLowerCase(),
  displayName,
  avatarUrl: null,
  forFamily: true,
  classrooms: [],
  messaging: 'support',
  awayUntil: null,
  coverName: null,
});
const show = (...contacts: FamilyContactVM[]) =>
  render(
    <FamilyContactChip
      contacts={contacts}
      orgId="org"
      orgSlug="academy"
      profileId="mum"
    />,
  );

it('shows nothing without a contact', () => {
  expect(show().container).toBeEmptyDOMElement();
});

it('names the contact, and opens the question from the popover', async () => {
  show(contact('Lee'), contact('Sam'));
  await userEvent.click(
    screen.getByRole('button', { name: 'Your contact: Lee and 1 more' }),
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Ask Sam a question' }),
  );
  expect(await screen.findByRole('dialog', { name: 'Ask a question' })).toHaveTextContent(
    'Goes to Sam',
  );
});
