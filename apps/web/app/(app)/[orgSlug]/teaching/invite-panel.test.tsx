import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { TUTOR_INVITE_COPY, type MyTutorInviteVM } from '@iconicedu/shared-types';

import { InvitePanel, tutorLinkUrl } from './invite-panel';

const link = { codeId: 'code-1', code: 'ABCDEFGHJKMN', issuedAt: '2026-12-20T10:00:00Z' };
const state = (over: Partial<MyTutorInviteVM> = {}): MyTutorInviteVM => ({
  allowed: true,
  link: null,
  familiesBooked: 0,
  ...over,
});

beforeEach(() => vi.clearAllMocks());

it('tells a tutor the academy has not turned invitations on', async () => {
  const api = {
    mine: vi.fn().mockResolvedValue(state({ allowed: false })),
    issue: vi.fn(),
    revoke: vi.fn(),
  };
  render(<InvitePanel api={api} />);
  expect(await screen.findByText(TUTOR_INVITE_COPY.notAllowed)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Create link' })).toBeNull();
});

it('creates, copies and turns off a link', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  const api = {
    mine: vi.fn().mockResolvedValue(state()),
    issue: vi.fn().mockResolvedValue(state({ link, familiesBooked: 2 })),
    revoke: vi.fn().mockResolvedValue(state({ familiesBooked: 2 })),
  };
  render(<InvitePanel api={api} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Create link' }));
  const url = tutorLinkUrl(link.code);
  expect(await screen.findByLabelText('Your invitation link')).toHaveValue(url);
  expect(screen.getByText('2 families booked through your link.')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Copy link' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(url));
  expect(await screen.findByText('Link copied.')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Turn off link' }));
  expect(await screen.findByText(TUTOR_INVITE_COPY.revoked)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Create link' })).toBeInTheDocument();
});

it('lets a tutor turn off a link after the academy stops invitations', async () => {
  const api = {
    mine: vi.fn().mockResolvedValue(state({ allowed: false, link })),
    issue: vi.fn(),
    revoke: vi.fn().mockResolvedValue(state({ allowed: false })),
  };
  render(<InvitePanel api={api} />);
  expect(await screen.findByText(TUTOR_INVITE_COPY.notAllowed)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'New link' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Turn off link' }));
  expect(api.revoke).toHaveBeenCalled();
});
