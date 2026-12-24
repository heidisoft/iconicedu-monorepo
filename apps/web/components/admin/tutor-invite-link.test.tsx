import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { TUTOR_INVITE_COPY } from '@iconicedu/shared-types';

import { TutorInviteLink } from './tutor-invite-link';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const link = { codeId: 'code-1', code: 'ABCDEFGHJKMN', issuedAt: '2026-12-20T10:00:00Z' };

it('shows the tutor’s link and lets staff turn it off', async () => {
  const api = {
    read: vi.fn().mockResolvedValue({ link, familiesBooked: 3, canRevoke: true }),
    revoke: vi.fn().mockResolvedValue({ link: null, familiesBooked: 3, canRevoke: true }),
  };
  render(<TutorInviteLink orgId="org-1" tutorProfileId="tutor-1" api={api} />);
  expect(await screen.findByText(/\/t\/ABCDEFGHJKMN$/)).toBeInTheDocument();
  expect(
    screen.getByText('Families who booked through their links: 3'),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Turn off link' }));
  expect(await screen.findByText(TUTOR_INVITE_COPY.revoked)).toBeInTheDocument();
  expect(screen.getByText(/This tutor has no link/)).toBeInTheDocument();
});

it('hides turning off from staff who can only look', async () => {
  const api = {
    read: vi.fn().mockResolvedValue({ link, familiesBooked: 0, canRevoke: false }),
    revoke: vi.fn(),
  };
  render(<TutorInviteLink orgId="org-1" tutorProfileId="tutor-1" api={api} />);
  await screen.findByText(/\/t\/ABCDEFGHJKMN$/);
  expect(screen.queryByRole('button', { name: 'Turn off link' })).toBeNull();
});
